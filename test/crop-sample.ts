// Measure the newest open listings' thumbnails and write the boxes into a snapshot file.
import { readFileSync, writeFileSync } from "node:fs";
import { boxOfLocal } from "./boxof-node.ts";
const file = process.argv[2];
const d = JSON.parse(readFileSync(file, "utf8"));
const open = d.ok_items.filter((i: any) => ["reg", "aktiiv"].includes(i.status) && i.thumb)
  .sort((a: any, b: any) => b.latest_okid - a.latest_okid).slice(0, 40);
const stats = { bars: 0, none: 0 };
for (const it of open) {
  const buf = new Uint8Array(await (await fetch(it.thumb, { headers: { "User-Agent": "Mozilla/5.0" } })).arrayBuffer());
  let box = null;
  try { box = boxOfLocal(buf); } catch {}
  it.thumb_crop = box;
  box ? stats.bars++ : stats.none++;
  if (box) console.log(it.latest_okid, box.join(" "));
}
writeFileSync(file, JSON.stringify(d));
console.log(stats);
