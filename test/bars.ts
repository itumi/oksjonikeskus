// Benchmark: decode a 362x272 listing photo and find the picture inside baked-in bars.
import { readFileSync } from "node:fs";
import jpeg from "jpeg-js";
import { contentBox } from "../supabase/functions/sweep/bars.ts";
const dir = process.argv[2];
for (const f of ["5e16082aee5ef0b6f67815840862b3ef.jpg", "6d6b7eb6233938cf1b5f071a9a37f967.jpg", "cc7f712b855f19220eb2af06423d8780.jpg", "d765195c3770fa966567d39ec131ed18.jpg"]) {
  const buf = readFileSync(`${dir}/${f}`);
  const t = performance.now();
  let box;
  for (let i = 0; i < 20; i++) {
    const img = jpeg.decode(buf, { useTArray: true, formatAsRGBA: true });
    box = contentBox(img.data, img.width, img.height);
  }
  console.log(f, ((performance.now() - t) / 20).toFixed(1) + "ms", box);
}
