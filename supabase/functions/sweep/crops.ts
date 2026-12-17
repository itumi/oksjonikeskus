// Measure where the real picture sits inside oksjonikeskus' padded photos.
import jpeg from "npm:jpeg-js@0.4.4";
import { convertIndexedToRgb, decode as decodePng } from "npm:fast-png@8.0.0";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.120.1";
import { contentBox, isJpeg, isPng } from "./bars.ts";

export type Box = [number, number, number, number] | null;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) oksjonikeskus-tracker (private, polite)";

/** Picture area of one photo (null = no bars or not measurable). Uses the small 362x272 file. */
export async function measure(url: string): Promise<{ box: Box; ms: number }> {
  const r = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) return { box: null, ms: 0 };
  const buf = new Uint8Array(await r.arrayBuffer());
  const t = performance.now();
  try {
    return { box: boxOf(buf), ms: performance.now() - t };
  } catch {
    return { box: null, ms: performance.now() - t };
  }
}

/** Decode a JPEG or PNG (the site names PNGs .jpg too) and find its picture area. */
export function boxOf(buf: Uint8Array): Box {
  if (isJpeg(buf)) {
    const img = jpeg.decode(buf, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 4, maxMemoryUsageInMB: 64 });
    return contentBox(img.data, img.width, img.height, 4);
  }
  if (isPng(buf)) {
    const img = decodePng(buf);
    if (img.depth !== 8) return null;
    if (img.palette) return contentBox(convertIndexedToRgb(img), img.width, img.height, 3);
    return contentBox(img.data, img.width, img.height, img.channels);
  }
  return null;
}

/** Background pass: measure card thumbnails, open auctions first, within a CPU budget. */
export async function cropThumbs(db: SupabaseClient, deadline: number, budgetMs: number): Promise<number> {
  let spent = 0, done = 0;
  for (const statuses of [["reg", "upcoming", "aktiiv"], ["U", "offsite", "gone"]]) {
    const { data } = await db.from("ok_auctions").select("okid,thumb,crops")
      .in("status", statuses).not("thumb", "is", null).eq("crops", "{}").order("okid", { ascending: false }).limit(60);
    for (const a of (data ?? []) as { okid: number; thumb: string; crops: Record<string, Box> }[]) {
      if (spent > budgetMs || Date.now() > deadline) return done;
      const { box, ms } = await measure(a.thumb).catch(() => ({ box: null, ms: 0 }));
      spent += ms;
      await db.from("ok_auctions").update({ crops: { ...a.crops, [a.thumb]: box } }).eq("okid", a.okid);
      await db.from("ok_items").update({ thumb_crop: box }).eq("latest_okid", a.okid).eq("thumb", a.thumb);
      done++;
    }
  }
  return done;
}
