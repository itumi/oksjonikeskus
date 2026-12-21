// Our own copies of the photos of followed listings. oksjonikeskus deletes a
// listing's photos once it leaves the site; ok_use_copies() then switches the
// listing to these files. Only listings someone follows are copied.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.120.1";
import { isPng } from "./bars.ts";

const BUCKET = "photos";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) oksjonikeskus-tracker (private, polite)";

/** The site's large version of a photo; the app builds the same name (big() in app.js). */
const big = (url: string) => url.replace(/(\.[a-z0-9]+)$/i, "_1280x960$1");

async function download(url: string): Promise<Uint8Array | null> {
  const r = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(20000) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`photo ${url}: HTTP ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
}

/** Copy a listing's photos that have no copy yet. Returns false when some are left for a later run. */
export async function copyPhotos(db: SupabaseClient, okid: number, deadline: number): Promise<boolean> {
  const { data: a, error } = await db.from("ok_auctions").select("status,thumb,images,copies").eq("okid", okid).maybeSingle();
  if (error) throw new Error(`load copies: ${JSON.stringify(error)}`);
  if (!a || a.status === "gone") return true; // its photos are already deleted
  const bucket = db.storage.from(BUCKET);
  // A listing that came back to the site shows our copies until its photos are re-read.
  const ours = `/object/public/${BUCKET}/`;
  const wanted: string[] = [...new Set<string>([...(a.images ?? []), ...(a.thumb ? [a.thumb] : [])])]
    .filter((u) => !u.includes(ours));
  if (!wanted.length || (a.images ?? []).some((u: string) => u.includes(ours))) return true;
  // site address -> address of our copy, or null when the site no longer has the photo
  const copies: Record<string, string | null> = { ...(a.copies ?? {}) };
  const save = async () => {
    const { error } = await db.from("ok_auctions").update({ copies }).eq("okid", okid);
    if (error) throw new Error(`save copies: ${JSON.stringify(error)}`);
  };
  const put = async (path: string, buf: Uint8Array) => {
    const { error } = await bucket.upload(path, buf, {
      contentType: isPng(buf) ? "image/png" : "image/jpeg", upsert: true, cacheControl: "31536000",
    });
    if (error) throw new Error(`upload ${path}: ${error.message}`);
  };
  const copy = async (url: string) => {
    const [small, large] = await Promise.all([download(url), download(big(url))]);
    if (!small) return void (copies[url] = null);
    const path = `${okid}/${url.split("/").pop()}`;
    await put(path, small);
    if (large) await put(big(path), large);
    copies[url] = bucket.getPublicUrl(path).data.publicUrl;
  };

  const todo = wanted.filter((u) => !(u in copies));
  for (let i = 0; i < todo.length; i += 2) {
    if (Date.now() >= deadline) return false;
    await Promise.all(todo.slice(i, i + 2).map(copy));
    await save();
  }

  // The site moved the photos to new addresses: drop the copies of the old ones,
  // but only once every current photo has a copy.
  const old = Object.keys(copies).filter((u) => !wanted.includes(u));
  if (old.length && wanted.every((u) => copies[u])) {
    const file = (u: string) => `${okid}/${u.split("/").pop()}`;
    const used = new Set(wanted.map(file));
    const paths = old.filter((u) => copies[u]).map(file).filter((p) => !used.has(p));
    old.forEach((u) => delete copies[u]);
    await save();
    if (paths.length) await bucket.remove(paths.flatMap((p) => [p, big(p)]));
  }
  return true;
}
