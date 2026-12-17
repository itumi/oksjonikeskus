// Live check of case clustering: node test/cluster-live.ts <notice_no> [...]
import { isAuctionNotice, parseNotice, type Notice } from "../supabase/functions/sweep/parse.ts";
import { clusterCase } from "../supabase/functions/sweep/cluster.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function get(n: number): Promise<Notice | null> {
  const r = await fetch(`https://www.ametlikudteadaanded.ee/avalik/teadaanne?teate_number=${n}`, {
    headers: { "User-Agent": "Mozilla/5.0" },
  });
  await sleep(500);
  return parseNotice(n, await r.text());
}

for (const start of process.argv.slice(2).map(Number)) {
  const root = await get(start);
  if (!root) { console.log(start, "unreadable"); continue; }
  const all = [root];
  for (const n of root.related) { const p = await get(n); if (p) all.push(p); }
  const auctions = all.filter(isAuctionNotice);
  const clusters = clusterCase(auctions);
  console.log(`\n== case ${root.case_no}: ${all.length} notices, ${auctions.length} auctions -> ${clusters.length} items`);
  for (const c of clusters.filter((c) => c.notices.length > 1 || c.notices.some((n) => n.notice_no === start))) {
    const first = c.notices[0].body.replace(/\s+/g, " ").slice(0, 70);
    console.log(`  ${c.item_key} [${c.notices.length}] ${first}`);
    console.log("     " + c.notices.map((n) => `${n.pub_date} ${n.price}€ ok${n.okid}`).join(" -> "));
  }
}
