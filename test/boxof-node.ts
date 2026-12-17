// Node twin of crops.ts boxOf (Deno imports use npm: specifiers that Node can't load).
import jpeg from "jpeg-js";
import { convertIndexedToRgb, decode as decodePng } from "fast-png";
import { contentBox, isJpeg, isPng } from "../supabase/functions/sweep/bars.ts";
export function boxOfLocal(buf: Uint8Array) {
  if (isJpeg(buf)) { const i = jpeg.decode(buf, { useTArray: true, formatAsRGBA: true }); return contentBox(i.data, i.width, i.height, 4); }
  if (isPng(buf)) {
    const i = decodePng(buf);
    if (i.depth !== 8) return null;
    if (i.palette) return contentBox(convertIndexedToRgb(i), i.width, i.height, 3);
    return contentBox(i.data, i.width, i.height, i.channels);
  }
  return null;
}
