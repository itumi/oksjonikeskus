// Quick live check of the parsers against saved pages: node test/parse-live.ts <dir>
import { readFileSync } from "node:fs";
import { parseDetail, parseList, parseNotice } from "../supabase/functions/sweep/parse.ts";

const dir = process.argv[2];
const read = (f: string) => readFileSync(`${dir}/${f}`, "utf8");

for (const f of ["l_reg.html", "l_akt.html", "l_u.html"]) {
  const items = parseList(read(f));
  const by: Record<string, number> = {};
  items.forEach((i) => (by[i.status] = (by[i.status] ?? 0) + 1));
  console.log(f, items.length, by, items[0]);
}
console.log(parseDetail(103937, read("d1.html")));
console.log(parseDetail(103921, read("d2.html")));
console.log(parseDetail(103930, read("d3.html")));
for (const [f, n] of [["notice.html", 2689231], ["n2.html", 2688710]] as const) {
  const p = parseNotice(n, read(f));
  console.log({ ...p, body: p?.body.slice(0, 160) });
}
