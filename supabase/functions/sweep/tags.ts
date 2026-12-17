// Sub-categories: oksjonikeskus files listings under keywords ("Korter",
// "Sõiduautod", "Osak"...) that only its search filter knows. Each run reads
// the result lists of the keywords checked longest ago, within a time budget,
// and stores them on the auctions as short codes.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.120.1";
import { OK_BASE } from "./parse.ts";

const TYPES = ["KI", "MS", "VS", "VO", "VV"];
const RELIST_KEYWORDS_MS = 24 * 3600_000; // refresh the keyword list daily

type Fetch = (url: string) => Promise<{ status: number; text: string }>;

/** "Elektrimasinad, -aparaadid ja -seadmed" -> "elektrimasinad-aparaadid-ja-seadmed" */
export function tagSlug(name: string): string {
  return name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
}

async function refreshKeywords(db: SupabaseClient, fetchText: Fetch) {
  const rows: { slug: string; varaliik: string; name: string; listed_at: string }[] = [];
  for (const v of TYPES) {
    const { status, text } = await fetchText(`${OK_BASE}/marksonad/getpeasonad?varaliik=${v}`);
    if (status !== 200) throw new Error(`keywords ${v}: HTTP ${status}`);
    // Keep the keyword exactly as sent (one has a trailing tab): the filter matches it verbatim.
    for (const name of (JSON.parse(text).all ?? []) as string[]) {
      if (name.trim()) rows.push({ slug: tagSlug(name), varaliik: v, name, listed_at: new Date().toISOString() });
    }
  }
  if (rows.length) {
    const { error } = await db.from("ok_tag_scan").upsert(rows, { onConflict: "slug" });
    if (error) throw new Error(`save keywords: ${JSON.stringify(error)}`);
  }
}

/** Every okid listed under one keyword, or null if time ran out first. */
async function listOkids(v: string, name: string, deadline: number, fetchText: Fetch): Promise<number[] | null> {
  const ids = new Set<number>();
  for (let page = 1; page < 80; page++) {
    if (Date.now() > deadline) return null;
    const q = new URLSearchParams({
      page: String(page), onpage: "100", offers: "", advsearch: "1", linn_vald: "%", otsi: "Otsi",
      varaliik: v, kategooria: name,
    });
    const { status, text } = await fetchText(`${OK_BASE}/?${q}`);
    if (status !== 200) throw new Error(`tag list ${name} p${page}: HTTP ${status}`);
    const found = [...text.matchAll(/<h2[^>]*>\s*<a href="[^"]*okid=(\d+)/g)].map((m) => Number(m[1]));
    const before = ids.size;
    found.forEach((id) => ids.add(id));
    if (found.length < 100 || ids.size === before) break;
  }
  return [...ids];
}

/** Returns how many keywords were brought up to date. */
export async function scanTags(db: SupabaseClient, deadline: number, fetchText: Fetch): Promise<number> {
  const { data: latest } = await db.from("ok_tag_scan").select("listed_at").order("listed_at", { ascending: false }).limit(1);
  if (!latest?.length || Date.now() - Date.parse(latest[0].listed_at) > RELIST_KEYWORDS_MS) {
    await refreshKeywords(db, fetchText);
  }
  const { data: due, error } = await db.from("ok_tag_scan").select("slug,varaliik,name")
    .order("scanned_at", { ascending: true, nullsFirst: true }).limit(10);
  if (error) throw new Error(`load keywords: ${JSON.stringify(error)}`);
  let done = 0;
  for (const k of due ?? []) {
    if (Date.now() > deadline) break;
    // A keyword's list must be read whole: a partial list would untag the rest.
    const okids = await listOkids(k.varaliik, k.name, deadline + 15_000, fetchText);
    if (!okids) break;
    const { error: e } = await db.rpc("ok_set_tag", { tag: k.slug, okids });
    if (e) throw new Error(`set tag ${k.slug}: ${JSON.stringify(e)}`);
    done++;
  }
  return done;
}
