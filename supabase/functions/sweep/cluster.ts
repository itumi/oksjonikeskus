// Groups the auction notices of one legal case into items (one item = one
// physical thing sold over several rounds). oksjonikeskus gives every round a
// new okid, but every round publishes a notice in the same case, so within a
// case we only have to tell the lots apart.

export interface CaseNotice {
  notice_no: number;
  pub_date: string | null; // YYYY-MM-DD
  okid: number | null;
  price: number | null;
  body: string;
}

export interface Cluster {
  item_key: string; // "n<earliest notice_no>" — stable as later rounds join
  notices: CaseNotice[]; // oldest first
}

// Text after these markers is legal boilerplate shared by every lot of an
// organizer, so it would make different lots look alike.
const BOILERPLATE = [
  "eritingimused",
  "enampakkumise objektiks olev vara",
  "vara müüakse sellises",
  "ostja on kohustatud",
  "alghind:",
  "tagatisraha",
  "enampakkumisel osalemiseks",
  "omanik:",
];

export function signature(body: string): string {
  let s = body.toLowerCase();
  for (const b of BOILERPLATE) {
    const i = s.indexOf(b);
    if (i > 15) s = s.slice(0, i);
  }
  return s.slice(0, 600);
}

function tokens(sig: string): Set<string> {
  const words = sig.normalize("NFKC").match(/[0-9a-zõäöüšž]+/g) ?? [];
  return new Set(words.filter((w) => w.length >= 2 || /\d/.test(w)).slice(0, 80));
}

// Hard identifiers: if both texts name one and they differ, it is not the same lot.
const ANCHORS: [string, RegExp][] = [
  ["cad", /\b\d{5}:\d{3}:\d{4}\b/g],
  ["reg", /registriosa\D{0,15}(\d{3,9})/gi],
  ["plate", /\b(\d{3}\s?[a-z]{3})\b/gi],
  ["vin", /\b([a-hj-npr-z0-9]{17})\b/gi],
];

export function anchors(body: string): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const [name, re] of ANCHORS) {
    const vals = new Set<string>();
    for (const m of body.matchAll(re)) {
      const v = (m[1] ?? m[0]).replace(/\s/g, "").toUpperCase();
      if (name === "plate" && /^\d{3}(EUR|USD|TK|KM|KW|CM|MM)$/.test(v)) continue;
      vals.add(v);
    }
    if (vals.size) out.set(name, vals);
  }
  return out;
}

function conflict(a: Map<string, Set<string>>, b: Map<string, Set<string>>): boolean {
  for (const [k, va] of a) {
    const vb = b.get(k);
    if (vb && ![...va].some((v) => vb.has(v))) return true;
  }
  return false;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  return inter / (a.size + b.size - inter);
}

export const SAME_ITEM = 0.75;

/** Cluster a case's auction notices into items, oldest round first. */
export function clusterCase(notices: CaseNotice[]): Cluster[] {
  const sorted = [...notices].sort((a, b) =>
    (a.pub_date ?? "").localeCompare(b.pub_date ?? "") || a.notice_no - b.notice_no
  );
  interface Open {
    c: Cluster;
    last: CaseNotice;
    tok: Set<string>;
    anc: Map<string, Set<string>>;
  }
  const open: Open[] = [];
  for (const n of sorted) {
    const tok = tokens(signature(n.body));
    const anc = anchors(n.body);
    let best: Open | null = null;
    let bestScore = SAME_ITEM;
    for (const o of open) {
      // A lot is sold in one round at a time: its next round is published later.
      if ((o.last.pub_date ?? "") >= (n.pub_date ?? "")) continue;
      if (conflict(anc, o.anc)) continue;
      const score = jaccard(tok, o.tok);
      // Prefer the most similar; on ties prefer the most recent previous round.
      if (score > bestScore || (best && score === bestScore && (o.last.pub_date ?? "") > (best.last.pub_date ?? ""))) {
        best = o;
        bestScore = score;
      }
    }
    if (best) {
      best.c.notices.push(n);
      best.last = n;
      best.tok = tok;
      for (const [k, v] of anc) best.anc.set(k, v);
    } else {
      open.push({ c: { item_key: `n${n.notice_no}`, notices: [n] }, last: n, tok, anc });
    }
  }
  return open.map((o) => o.c);
}
