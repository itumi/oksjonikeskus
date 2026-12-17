// Pure HTML parsers for oksjonikeskus.ee and ametlikudteadaanded.ee.
// Regex-based on purpose: Edge Functions get 2 s of CPU per run, and a DOM
// parser would spend most of it. Runs unchanged under Deno and Node.

export const OK_BASE = "https://www.oksjonikeskus.ee";
export const AT_BASE = "https://www.ametlikudteadaanded.ee";

export type Status = "reg" | "upcoming" | "aktiiv" | "U" | "offsite";

export interface ListItem {
  okid: number;
  status: Status;
  title: string;
  price: number | null; // starting price, or current price while active
  thumb: string | null;
  cadastrals: string[];
}

export interface Detail {
  okid: number;
  title: string | null;
  status_text: string | null; // e.g. "Ümberhindamisel"
  price: number | null;
  deposit: number | null;
  reg_start: string | null;
  reg_end: string | null;
  auction_start: string | null;
  auction_end: string | null;
  organizer: string | null;
  notice_no: number | null;
  city: string | null;
  address: string | null;
  cadastral: string | null;
  reg_part: string | null;
  images: string[];
  description: string | null; // the official notice text embedded in the page
}

export interface Notice {
  notice_no: number;
  kind: string | null; // e.g. "Täitemenetluses kinnisasja enampakkumise teade"
  pub_date: string | null; // YYYY-MM-DD
  price: number | null;
  okid: number | null;
  case_no: string | null;
  related: number[];
  body: string; // the sold item's description, boilerplate kept
}

const ENTITIES: Record<string, string> = {
  nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", euro: "€",
  auml: "ä", Auml: "Ä", ouml: "ö", Ouml: "Ö", uuml: "ü", Uuml: "Ü",
  otilde: "õ", Otilde: "Õ", scaron: "š", Scaron: "Š", zcaron: "ž", Zcaron: "Ž",
  ndash: "–", mdash: "—", laquo: "«", raquo: "»", bdquo: "„", ldquo: "“", rdquo: "”",
  sect: "§", deg: "°", sup2: "²", times: "×",
};

export function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z0-9]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e] ?? m;
  });
}

/** Strip tags, decode entities, collapse whitespace. */
export function text(html: string): string {
  return decode(
    html
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/\\+/g, "\n") // bankruptcy notices use runs of backslashes as line breaks
    .replace(/[ \t\r\f\v ]+/g, " ")
    .replace(/ *\n[ \n]*/g, "\n")
    .trim();
}

/** "1 234 567,50 €" -> 1234567.5 */
export function parseEuro(s: string | null | undefined): number | null {
  if (!s) return null;
  const m = s.replace(/ /g, " ").match(/(\d[\d ]*)(?:[.,](\d{1,2}))?/);
  if (!m) return null;
  const n = Number(m[1].replace(/ /g, "") + (m[2] ? "." + m[2] : ""));
  return Number.isFinite(n) ? n : null;
}

/** "13.01.2027 kl 10:00" -> "2027-01-13T10:00:00+02:00" (Estonian local time). */
export function parseDate(s: string | null | undefined): string | null {
  const m = (s ?? "").match(/(\d{2})\.(\d{2})\.(\d{4})(?:\s+kl\s+(\d{1,2}):(\d{2}))?/);
  if (!m) return null;
  const [, d, mo, y, h, mi] = m;
  const month = Number(mo);
  // Rough DST: EEST (+03) from April to October. Good enough for deadlines.
  const tz = month >= 4 && month <= 10 ? "+03:00" : "+02:00";
  return `${y}-${mo}-${d}T${(h ?? "00").padStart(2, "0")}:${mi ?? "00"}:00${tz}`;
}

function dayDate(s: string | null | undefined): string | null {
  const m = (s ?? "").match(/(\d{2})\.(\d{2})\.(\d{4})/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

const RE_CAD = /\b\d{5}:\d{3}:\d{4}\b/g;

export function parseList(html: string): ListItem[] {
  const out: ListItem[] = [];
  const parts = html.split('<table class="pakkumiseAndmed').slice(1);
  for (const raw of parts) {
    const b = raw.split("</table>")[0];
    const link = b.match(/<h2[^>]*>\s*<a href="[^"]*okid=(\d+)[^"]*">([\s\S]*?)<\/a>/);
    if (!link) continue;
    const okid = Number(link[1]);
    const priceBox = b.match(/<div class="alghind"[^>]*>([\s\S]*?)<\/div>/);
    const priceText = priceBox ? text(priceBox[1]) : "";
    let status: Status;
    if (raw.startsWith(" ymberhindamisel")) status = "U";
    else if (/Realiseeritakse oksjonikeskkonnav/i.test(text(b))) status = "offsite";
    else if (/Hetkehind/.test(priceText) || /Oksjoni l(õ|&otilde;)puni/.test(b)) status = "aktiiv";
    else if (/alguseni/.test(b)) status = "reg";
    else status = "offsite"; // listed, but neither upcoming nor running online
    const img = b.match(/<img src="(\/media\/[^"]+)"/);
    out.push({
      okid,
      status,
      title: text(link[2]),
      price: parseEuro(priceText),
      thumb: img ? OK_BASE + img[1] : null,
      cadastrals: [...new Set(b.match(RE_CAD) ?? [])],
    });
  }
  return out;
}

function fields(html: string): Record<string, string> {
  const f: Record<string, string> = {};
  const re = /<strong>\s*([^<]+?)\s*<\/strong>\s*<\/t[dh]>\s*<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const key = text(m[1]).replace(/:$/, "").toLowerCase();
    if (!(key in f)) f[key] = m[2];
  }
  return f;
}

export function parseDetail(okid: number, html: string): Detail {
  const f = fields(html);
  const t = (k: string) => (f[k] != null ? text(f[k]) : null);
  const title = html.match(/<h2 class="bigTitle"[^>]*>([\s\S]*?)<\/h2>/);
  const statusM = html.match(/id="col-id">\s*\d+\s*<\/td>\s*<\/tr>\s*<tr>\s*<td[^>]*>([\s\S]*?)<\/td>/);
  const statusText = statusM ? text(statusM[1]) : null;
  const org = html.match(/id="col-korraldaja-nimi"[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/);
  const notice = html.match(/ametlikudteadaanded\.ee\/avalik\/teadaanne\?teate_number=(\d+)/);
  // Gallery entries look like mas[0]=[['/media/9/64/<md5>.png'],...]. Other
  // /media/ paths on the page belong to the "new auctions" sidebar.
  const images = [...new Set([...html.matchAll(/mas\[\d+\]=\[\['(\/media\/[^']+)'\]/g)].map((m) => m[1]))]
    .map((p) => OK_BASE + p);
  const cad = (f["katastritunnus"] ?? "").match(RE_CAD);
  const regPart = text(f["reg. osa nr"] ?? "").match(/\d{3,9}/);
  return {
    okid,
    title: title ? text(title[1]) : null,
    status_text: statusText && !/:/.test(statusText) && statusText.length < 80 ? statusText : null,
    price: parseEuro(t("alghind oksjonil")),
    deposit: parseEuro(t("tagatisraha")),
    reg_start: parseDate(t("registreerimise algus")),
    reg_end: parseDate(t("registreerimise lõpp")),
    auction_start: parseDate(t("oksjoni algus")),
    auction_end: parseDate(t("oksjoni lõpp")),
    organizer: org ? text(org[1]) : t("oksjoni korraldaja"),
    notice_no: notice ? Number(notice[1]) : null,
    city: t("linn / vald"),
    address: t("aadress"),
    cadastral: cad ? cad[0] : null,
    reg_part: regPart ? regPart[0] : null,
    images,
    description: description(html),
  };
}

/** The item description: the notice body the detail page embeds, without the
 *  bailiff's opening boilerplate ("... müüb ... vara:"). */
function description(html: string): string | null {
  const i = html.indexOf('class="announcement-body"');
  if (i < 0) return null;
  const seg = html.slice(html.indexOf(">", i) + 1, i + 15000);
  const end = seg.search(/<\/div>\s*<\/p>/);
  const full = text(end > 0 ? seg.slice(0, end) : seg);
  const v = full.search(/(pankroti)?vara\s*:/i);
  const body = (v >= 0 && v < 600 ? full.slice(full.indexOf(":", v) + 1) : full).trim();
  return body ? body.slice(0, 4000) : null;
}

export function parseNotice(noticeNo: number, html: string): Notice | null {
  const header = html.match(/<div class="announcement-header">([\s\S]*?)<\/div>/);
  if (!header) return null; // archived, removed or an error page
  const date = html.match(/Avaldamise algus:\s*([\d.]+)/);
  const bodyM = html.match(/<div class="announcement-body">([\s\S]*?)<div class="row mt-2">/) ??
    html.match(/<div class="announcement-body">([\s\S]*?)<div class="announcement-footer">/);
  const full = bodyM ? text(bodyM[1]) : "";
  // The item description follows "... müüb ... vara:" (or "pankrotivara:").
  const i = full.search(/(pankroti)?vara\s*:/i);
  const body = (i >= 0 ? full.slice(full.indexOf(":", i) + 1) : full).trim().slice(0, 3000);
  const price = full.match(/Alghind:?\s*([\d  .,]+)\s*(euro|€|eur)/i);
  const okid = html.match(/oksjonikeskus\.ee\/oksjon\/view\/\?okid=(\d+)/);
  const relSeg = html.slice(Math.max(0, html.indexOf("Seotud teadaanded")));
  const caseM = relSeg.match(/Menetlus\s*<strong>\s*([^<]+?)\s*<\/strong>/) ??
    full.match(/Menetluse nr:?\s*([\w/\-]+)/);
  const related = html.includes("Seotud teadaanded")
    ? [...new Set([...relSeg.matchAll(/teate_number=(\d+)/g)].map((m) => Number(m[1])))]
      .filter((n) => n !== noticeNo)
    : [];
  return {
    notice_no: noticeNo,
    kind: text(header[1]) || null,
    pub_date: dayDate(date?.[1]),
    price: price ? parseEuro(price[1]) : null,
    okid: okid ? Number(okid[1]) : null,
    case_no: caseM ? caseM[1].trim() : null,
    related,
    body,
  };
}

export function isAuctionNotice(n: Notice): boolean {
  return /enampakkumise teade/i.test(n.kind ?? "") && n.okid != null;
}
