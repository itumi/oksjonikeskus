// The sweep: one hourly pass over all oksjonikeskus listings, plus a work queue
// (detail pages, official notices, case clustering) worked off a little on
// every run. Kept free of Deno APIs so it can also run under Node.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.120.1";
import {
  AT_BASE, isAuctionNotice, OK_BASE, parseDetail, parseList, parseNotice,
  type ListItem, type Notice,
} from "./parse.ts";
import { clusterCase } from "./cluster.ts";
import { county } from "./county.ts";
import { copyPhotos } from "./copies.ts";
import { cropThumbs } from "./crops.ts";
import { scanTags } from "./tags.ts";
import { geocode } from "./geo.ts";

const CATEGORIES = ["KI", "MS", "VS", "VO", "VV"];
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) oksjonikeskus-tracker (private, polite)";
const GAP_MS = 400; // pause between requests to the same sites
const SWEEP_EVERY_MIN = 55;
const MIN_LISTINGS = 1000; // fewer means the site misbehaved: don't mark things gone

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fetchText(url: string): Promise<{ status: number; text: string }> {
  const r = await fetch(url, {
    headers: { "User-Agent": UA },
    redirect: "manual",
    signal: AbortSignal.timeout(20000),
  });
  const text = r.status === 200 ? await r.text() : "";
  await sleep(GAP_MS);
  return { status: r.status, text };
}

function chunks<T>(a: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < a.length; i += n) out.push(a.slice(i, i + n));
  return out;
}

async function must<T>(p: PromiseLike<{ data: T; error: unknown }>, what: string): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(`${what}: ${JSON.stringify(error)}`);
  return data;
}

export interface RunStats {
  swept?: { listed: number; new: number; changed: number; gone: number };
  jobs: Record<string, number>;
  errors: string[];
  ms?: number;
}

export async function run(db: SupabaseClient, opts: { deadline: number; forceSweep?: boolean }) {
  const t0 = Date.now();
  const stats: RunStats = { jobs: {}, errors: [] };
  const lock = await must(db.rpc("ok_try_lock", { seconds: 170 }), "lock");
  const state = (lock as { last_sweep_at: string | null; initialized_at: string | null }[])[0];
  if (!state) return { skipped: "another run holds the lock" };
  try {
    const due = !state.last_sweep_at ||
      Date.now() - Date.parse(state.last_sweep_at) > SWEEP_EVERY_MIN * 60_000;
    let initializedAt = state.initialized_at;
    if (opts.forceSweep || due) {
      try {
        stats.swept = await sweep(db, !initializedAt);
        if (!initializedAt) initializedAt = new Date().toISOString();
        await must(
          db.from("ok_sweep_state").update({ last_sweep_at: new Date().toISOString(), initialized_at: initializedAt })
            .eq("id", 1),
          "state",
        );
      } catch (e) {
        stats.errors.push(`sweep: ${String(e).slice(0, 300)}`); // the queue can still make progress
      }
    }
    // reg <-> upcoming as registration windows open and close.
    try {
      const n = await must(db.rpc("ok_fix_status", { only_okids: null }), "fix status") as number;
      if (n) stats.jobs.status = n;
    } catch (e) {
      stats.errors.push(`status: ${String(e).slice(0, 200)}`);
    }
    // Photo measuring is CPU work: give it a small slice of each run before the queue.
    try {
      const n = await cropThumbs(db, Math.min(opts.deadline, Date.now() + 25_000), 350);
      if (n) stats.jobs.crop = n;
    } catch (e) {
      stats.errors.push(`crops: ${String(e).slice(0, 200)}`);
    }
    // Sub-category keyword lists, a few per run (~20 s), oldest first.
    try {
      const n = await scanTags(db, Math.min(opts.deadline - 20_000, Date.now() + 20_000), fetchText);
      if (n) stats.jobs.tags = n;
    } catch (e) {
      stats.errors.push(`tags: ${String(e).slice(0, 200)}`);
    }
    // Map positions for real estate without one (Maa-amet In-ADS), ~12 s.
    try {
      const n = await geocode(db, Math.min(opts.deadline - 15_000, Date.now() + 12_000));
      if (n) stats.jobs.geo = n;
    } catch (e) {
      stats.errors.push(`geo: ${String(e).slice(0, 200)}`);
    }
    // Photos of followed listings that we have no copy of yet.
    try {
      await must(db.rpc("ok_queue_copies"), "queue copies");
    } catch (e) {
      stats.errors.push(`copies: ${String(e).slice(0, 200)}`);
    }
    await workQueue(db, opts.deadline, stats, initializedAt);
  } catch (e) {
    stats.errors.push(String(e));
  } finally {
    stats.ms = Date.now() - t0;
    await db.from("ok_sweep_state").update({ lock_until: null, last_run: { ...stats, at: new Date().toISOString() } })
      .eq("id", 1);
  }
  return stats;
}

// ---------------------------------------------------------------- full sweep

interface Known {
  okid: number; status: string; list_price: number | null; item_key: string; title: string; thumb: string | null;
}

async function sweep(db: SupabaseClient, firstRun: boolean) {
  const seen = new Map<number, ListItem & { category: string }>();
  for (const cat of CATEGORIES) {
    for (let page = 1; page < 80; page++) {
      const url = `${OK_BASE}/?page=${page}&onpage=100&offers=&advsearch=1&varaliik=${cat}&linn_vald=%25&otsi=Otsi`;
      const { status, text } = await fetchText(url);
      if (status !== 200) throw new Error(`list ${cat} p${page}: HTTP ${status}`);
      const items = parseList(text);
      let fresh = 0;
      for (const it of items) {
        if (!seen.has(it.okid)) {
          seen.set(it.okid, { ...it, category: cat });
          fresh++;
        }
      }
      if (fresh === 0 || items.length < 100) break;
    }
  }
  if (seen.size < MIN_LISTINGS) throw new Error(`only ${seen.size} listings found; skipping sweep`);

  // Everything we think is still listed, plus anything just seen.
  const known = new Map<number, Known>();
  for (let from = 0;; from += 1000) {
    const rows = await must(
      db.from("ok_auctions").select("okid,status,list_price,item_key,title,thumb").neq("status", "gone")
        .order("okid").range(from, from + 999),
      "load auctions",
    ) as Known[];
    rows.forEach((r) => known.set(r.okid, r));
    if (rows.length < 1000) break;
  }
  const missingIds = [...seen.keys()].filter((id) => !known.has(id));
  for (const ids of chunks(missingIds, 300)) {
    const rows = await must(
      db.from("ok_auctions").select("okid,status,list_price,item_key,title,thumb").in("okid", ids),
      "load gone",
    ) as Known[];
    rows.forEach((r) => known.set(r.okid, r));
  }

  const now = new Date().toISOString();
  const inserts: Record<string, unknown>[] = [];
  const updates: Record<string, unknown>[] = [];
  const events: Record<string, unknown>[] = [];
  const jobs: Record<string, unknown>[] = [];
  const touched = new Set<string>();

  for (const it of seen.values()) {
    const k = known.get(it.okid);
    if (!k) {
      inserts.push({
        okid: it.okid, category: it.category, status: it.status, title: it.title,
        list_price: it.price, thumb: it.thumb, cadastrals: it.cadastrals,
        county: county(it.title), item_key: `ok${it.okid}`,
      });
      touched.add(`ok${it.okid}`);
      // Open listings get their details and notice; old "re-pricing" ones are
      // reached through the notice chains of newer rounds instead.
      jobs.push({ kind: "detail", key: String(it.okid), priority: it.status === "reg" ? 1 : it.status === "U" ? 5 : 2 });
      continue;
    }
    // The list can't tell "upcoming" from "registration open" (same countdown);
    // ok_fix_status decides that from the dates, so keep its answer.
    const status = it.status === "reg" && k.status === "upcoming" ? "upcoming" : it.status;
    const statusChanged = k.status !== status;
    const priceChanged = (status === "reg" || status === "upcoming") && (k.status === "reg" || k.status === "upcoming") &&
      it.price != null && k.list_price != null && Number(k.list_price) !== it.price;
    const row: Record<string, unknown> = {
      okid: it.okid, status, title: it.title, last_seen: now,
      list_price: it.price ?? k.list_price, thumb: it.thumb, category: it.category, item_key: k.item_key,
    };
    if (statusChanged) {
      row.status_changed_at = now;
      events.push({ item_key: k.item_key, okid: it.okid, kind: "status", old_value: k.status, new_value: status });
      if (status !== "U") jobs.push({ kind: "detail", key: String(it.okid), priority: 2 });
    }
    if (priceChanged) {
      events.push({ item_key: k.item_key, okid: it.okid, kind: "price", old_value: String(k.list_price), new_value: String(it.price) });
    }
    // When a round ends (and when the seller swaps photos) the site re-saves its
    // photos under new addresses and the old ones stop working.
    if (it.thumb && it.thumb !== k.thumb) jobs.push({ kind: "photos", key: String(it.okid), priority: 3 });
    if (statusChanged || priceChanged) touched.add(k.item_key);
    updates.push(row);
  }
  const gone = [...known.values()].filter((k) => !seen.has(k.okid) && k.status !== "gone");
  for (const k of gone) {
    updates.push({ okid: k.okid, status: "gone", status_changed_at: now, item_key: k.item_key, title: k.title });
    events.push({ item_key: k.item_key, okid: k.okid, kind: "status", old_value: k.status, new_value: "gone" });
    touched.add(k.item_key);
  }

  for (const c of chunks(inserts, 500)) await must(db.from("ok_auctions").insert(c), "insert auctions");
  // Upsert rows with identical column sets together: in a mixed batch the
  // missing columns would be written as NULL.
  const groups = new Map<string, Record<string, unknown>[]>();
  for (const u of updates) {
    const sig = Object.keys(u).sort().join(",");
    groups.set(sig, [...(groups.get(sig) ?? []), u]);
  }
  for (const g of groups.values()) {
    for (const c of chunks(g, 500)) await must(db.from("ok_auctions").upsert(c, { onConflict: "okid" }), "update auctions");
  }
  // Their photos disappear from the site: switch to our copies.
  if (gone.length) await must(db.rpc("ok_use_copies", { okids: gone.map((k) => k.okid) }), "use copies");
  if (!firstRun) for (const c of chunks(events, 500)) await must(db.from("ok_events").insert(c), "events");
  for (const c of chunks(jobs, 500)) {
    await must(db.from("ok_jobs").upsert(c, { onConflict: "kind,key", ignoreDuplicates: true }), "jobs");
  }
  for (const c of chunks([...touched], 400)) await must(db.rpc("ok_refresh_items", { keys: c }), "refresh items");
  return { listed: seen.size, new: inserts.length, changed: events.length, gone: gone.length };
}

// ---------------------------------------------------------------- work queue

interface Job { kind: string; key: string; attempts: number; priority: number }

async function workQueue(db: SupabaseClient, deadline: number, stats: RunStats, initializedAt: string | null) {
  while (Date.now() < deadline) {
    const batch = await must(
      db.from("ok_jobs").select("kind,key,attempts,priority").lte("not_before", new Date().toISOString())
        .order("priority").order("created_at").limit(25),
      "load jobs",
    ) as Job[];
    if (!batch.length) return;
    for (const job of batch) {
      if (Date.now() >= deadline) return;
      try {
        const done = job.kind === "detail" ? await doDetail(db, Number(job.key))
          : job.kind === "photos" ? await doPhotos(db, Number(job.key))
          : job.kind === "copy" ? await copyPhotos(db, Number(job.key), deadline)
          : job.kind === "notice" ? await doNotice(db, Number(job.key))
          : job.kind === "cluster" ? await doCluster(db, job.key, initializedAt)
          : true;
        if (done) {
          await db.from("ok_jobs").delete().eq("kind", job.kind).eq("key", job.key);
          stats.jobs[job.kind] = (stats.jobs[job.kind] ?? 0) + 1;
        } else {
          // Not ready yet (e.g. a case still has notices to fetch): try later.
          await db.from("ok_jobs").update({ not_before: new Date(Date.now() + 120_000).toISOString() })
            .eq("kind", job.kind).eq("key", job.key);
        }
      } catch (e) {
        stats.errors.push(`${job.kind} ${job.key}: ${String(e).slice(0, 200)}`);
        if (job.attempts >= 4) {
          await db.from("ok_jobs").delete().eq("kind", job.kind).eq("key", job.key);
        } else {
          await db.from("ok_jobs").update({
            attempts: job.attempts + 1,
            not_before: new Date(Date.now() + 600_000 * (job.attempts + 1)).toISOString(),
          }).eq("kind", job.kind).eq("key", job.key);
        }
      }
    }
  }
}

async function enqueue(db: SupabaseClient, jobs: { kind: string; key: string; priority: number }[]) {
  if (!jobs.length) return;
  await must(db.from("ok_jobs").upsert(jobs, { onConflict: "kind,key", ignoreDuplicates: true }), "enqueue");
}

async function doDetail(db: SupabaseClient, okid: number): Promise<boolean> {
  const { status, text } = await fetchText(`${OK_BASE}/oksjon/view/?okid=${okid}`);
  if (status !== 200) {
    // Redirected home: the page is no longer public. Keep what we have.
    await db.from("ok_auctions").update({ detail_fetched_at: new Date().toISOString() }).eq("okid", okid);
    return true;
  }
  const d = parseDetail(okid, text);
  const row = await must(db.from("ok_auctions").select("item_key,title").eq("okid", okid).maybeSingle(), "auction")as
    { item_key: string; title: string } | null;
  if (!row) return true;
  await must(db.from("ok_auctions").update({
    title: d.title || row.title, price: d.price, deposit: d.deposit,
    reg_start: d.reg_start, reg_end: d.reg_end, auction_start: d.auction_start, auction_end: d.auction_end,
    organizer: d.organizer, city: d.city, address: d.address, cadastral: d.cadastral, reg_part: d.reg_part,
    images: d.images, notice_no: d.notice_no, description: d.description,
    county: county(d.title, d.city, d.address),
    detail_fetched_at: new Date().toISOString(),
  }).eq("okid", okid), "save detail");
  if (d.notice_no) await enqueue(db, [{ kind: "notice", key: String(d.notice_no), priority: 2 }]);
  await must(db.rpc("ok_fix_status", { only_okids: [okid] }), "fix status");
  await must(db.rpc("ok_refresh_items", { keys: [row.item_key] }), "refresh");
  return true;
}

// Re-read only the photo addresses. The page of an ended round no longer has its
// price, dates and description, so doDetail would erase those.
async function doPhotos(db: SupabaseClient, okid: number): Promise<boolean> {
  const { status, text } = await fetchText(`${OK_BASE}/oksjon/view/?okid=${okid}`);
  if (status !== 200) return true;
  const { images } = parseDetail(okid, text);
  if (images.length) await must(db.from("ok_auctions").update({ images }).eq("okid", okid), "save photos");
  return true;
}

async function doNotice(db: SupabaseClient, noticeNo: number): Promise<boolean> {
  const existing = await must(
    db.from("ok_notices").select("notice_no,case_no,related").eq("notice_no", noticeNo).maybeSingle(),
    "notice",
  ) as { case_no: string | null; related: number[] } | null;
  let n: Notice | null = null;
  if (!existing) {
    const { status, text } = await fetchText(`${AT_BASE}/avalik/teadaanne?teate_number=${noticeNo}`);
    n = status === 200 ? parseNotice(noticeNo, text) : null;
    if (!n) {
      await must(db.from("ok_notices").upsert({ notice_no: noticeNo, unreadable: true }), "save unreadable");
      return true;
    }
    await must(db.from("ok_notices").upsert({
      notice_no: n.notice_no, case_no: n.case_no, kind: n.kind, pub_date: n.pub_date, price: n.price,
      okid: n.okid, body: n.body, related: n.related,
    }), "save notice");
    // Improve the auction's county guess with the notice text.
    if (n.okid) {
      const c = county(n.body);
      if (c) await db.from("ok_auctions").update({ county: c }).eq("okid", n.okid).is("county", null);
    }
  }
  const caseNo = n?.case_no ?? existing?.case_no;
  const related = n?.related ?? existing?.related ?? [];
  // A notice linked from a listing we track is a root: fetch its whole case.
  const isRoot = (await must(
    db.from("ok_auctions").select("okid").eq("notice_no", noticeNo).limit(1),
    "root?",
  ) as unknown[]).length > 0;
  if (isRoot && caseNo) {
    const have = new Set<number>();
    for (const c of chunks(related, 300)) {
      const rows = await must(db.from("ok_notices").select("notice_no").in("notice_no", c), "have") as { notice_no: number }[];
      rows.forEach((r) => have.add(Number(r.notice_no)));
    }
    await enqueue(db, related.filter((r) => !have.has(r)).map((r) => ({ kind: "notice", key: String(r), priority: 3 })));
    await enqueue(db, [{ kind: "cluster", key: caseNo, priority: 4 }]);
  } else if (isRoot && n && isAuctionNotice(n)) {
    // No case number: the notice is its own one-round item.
    await assignItem(db, `n${noticeNo}`, [n.okid!], [noticeNo]);
  }
  return true;
}

async function doCluster(db: SupabaseClient, caseNo: string, initializedAt: string | null): Promise<boolean> {
  const notices = await must(
    db.from("ok_notices").select("notice_no,pub_date,okid,price,body,kind,related,item_key").eq("case_no", caseNo),
    "case notices",
  ) as (Notice & { item_key: string | null })[];
  // Wait until every related notice of the case has been fetched.
  const wanted = new Set<number>();
  notices.forEach((n) => (n.related ?? []).forEach((r) => wanted.add(Number(r))));
  const have = new Set(notices.map((n) => Number(n.notice_no)));
  const missing = [...wanted].filter((w) => !have.has(w));
  if (missing.length) {
    const pending = await must(
      db.from("ok_jobs").select("key").eq("kind", "notice").in("key", missing.slice(0, 300).map(String)),
      "pending",
    ) as unknown[];
    if (pending.length) return false;
  }
  const auctions = notices.filter((n) => isAuctionNotice(n as Notice));
  const clusters = clusterCase(auctions.map((n) => ({
    notice_no: Number(n.notice_no), pub_date: n.pub_date, okid: n.okid, price: n.price, body: n.body ?? "",
  })));
  const keyOf = new Map(notices.map((n) => [Number(n.notice_no), n.item_key]));
  for (const c of clusters) {
    // Skip lots whose rounds are already filed under this key.
    if (c.notices.every((n) => keyOf.get(n.notice_no) === c.item_key)) continue;
    const okids = c.notices.map((n) => n.okid!).filter(Boolean);
    await assignItem(db, c.item_key, okids, c.notices.map((n) => n.notice_no));
    // Tell followers when a known item comes back in a new round.
    if (initializedAt && c.notices.length > 1) {
      const last = c.notices[c.notices.length - 1];
      const prev = c.notices[c.notices.length - 2];
      const a = await must(db.from("ok_auctions").select("first_seen").eq("okid", last.okid!).maybeSingle(), "first seen") as
        { first_seen: string } | null;
      if (a && Date.parse(a.first_seen) > Date.parse(initializedAt)) {
        await db.from("ok_events").upsert({
          item_key: c.item_key, okid: last.okid, kind: "relisted",
          old_value: prev.price != null ? String(prev.price) : null,
          new_value: last.price != null ? String(last.price) : null,
        }, { onConflict: "okid", ignoreDuplicates: true });
      }
    }
  }
  return true;
}

/** Point rounds (notices + auctions) at one item key, moving favorites along. */
async function assignItem(db: SupabaseClient, key: string, okids: number[], noticeNos: number[]) {
  await must(db.from("ok_notices").update({ item_key: key }).in("notice_no", noticeNos), "notice keys");
  const old = okids.length
    ? await must(db.from("ok_auctions").select("item_key").in("okid", okids), "old keys") as { item_key: string }[]
    : [];
  const oldKeys = [...new Set(old.map((o) => o.item_key))].filter((k) => k !== key);
  // Make sure the target item row exists before favorites move to it.
  await must(db.rpc("ok_refresh_items", { keys: [key] }), "refresh new");
  if (okids.length) await must(db.from("ok_auctions").update({ item_key: key }).in("okid", okids), "auction keys");
  if (oldKeys.length) await must(db.rpc("ok_reassign", { old_keys: oldKeys, new_key: key }), "reassign");
  await must(db.rpc("ok_refresh_items", { keys: [key] }), "refresh");
}
