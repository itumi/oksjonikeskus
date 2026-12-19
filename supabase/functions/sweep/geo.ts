// Map positions for real estate from Maa-amet's In-ADS gazetteer (free, no key).
// Tries the cadastral code (the parcel itself), then the address with its
// village/town, then the village/town alone (approximate).
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.120.1";

const GAZETTEER = "https://inaadress.maaamet.ee/inaadress/gazetteer";
const PER_RUN = 40;

export type Geo = { lat: number; lon: number; geo: "parcel" | "address" | "area" };
type Hit = { pikkaadress: string; tunnus?: string; liikVal: string; viitepunkt_b: string; viitepunkt_l: string };
type Lookup = (q: string) => Promise<Hit | null>;

const PLACE_WORDS = /^(vald|küla|linn|alev|alevik|linnaosa|asum|maakond)$/i;

/** "Lüganuse vald Kiviõli linn" -> "Kiviõli"; "Tallinn" -> "Tallinn". */
export function settlement(city: string | null): string | null {
  if (!city) return null;
  const words = city.replace(/,/g, " ").split(/\s+/).filter(Boolean);
  for (let i = words.length - 1; i >= 0; i--) {
    if (!PLACE_WORDS.test(words[i])) return words[i];
  }
  return null;
}

const point = (h: Hit, geo: Geo["geo"]): Geo | null => {
  const lat = Number(h.viitepunkt_b), lon = Number(h.viitepunkt_l);
  // Inside Estonia, roughly; anything else is a bad match.
  return lat > 57.3 && lat < 59.9 && lon > 21.5 && lon < 28.4 ? { lat, lon, geo } : null;
};
const has = (h: Hit, place: string | null) => !place || h.pikkaadress.toLowerCase().includes(place.toLowerCase());

export async function locate(lookup: Lookup, a: { cadastral: string | null; address: string | null; city: string | null }): Promise<Geo | null> {
  if (a.cadastral) {
    const h = await lookup(a.cadastral);
    if (h && h.liikVal === "KATASTRIYKSUS" && h.tunnus === a.cadastral) {
      const p = point(h, "parcel");
      if (p) return p;
    }
  }
  const place = settlement(a.city);
  if (a.address) {
    const street = place ? a.address.replace(new RegExp(`^\\s*${place}[^,]*,\\s*`, "i"), "") : a.address;
    const tries = [...new Set([place ? `${street} ${place}` : null, a.address].filter(Boolean) as string[])];
    for (const q of tries) {
      const h = await lookup(q);
      if (h && h.liikVal !== "EHAK" && h.liikVal !== "TANAV" && has(h, place)) {
        const p = point(h, "address");
        if (p) return p;
      }
    }
  }
  if (place) {
    const h = await lookup(place);
    if (h && h.liikVal === "EHAK" && has(h, place)) return point(h, "area");
  }
  return null;
}

export function gazetteer(fetchJson: (url: string) => Promise<unknown>): Lookup {
  return async (q) => {
    const d = await fetchJson(`${GAZETTEER}?${new URLSearchParams({ address: q, results: "1" })}`) as { addresses?: Hit[] };
    return d?.addresses?.[0] ?? null;
  };
}

/** Place real estate that has no position yet. Returns how many were tried. */
export async function geocode(db: SupabaseClient, deadline: number): Promise<number> {
  const { data, error } = await db.from("ok_auctions").select("okid,cadastral,address,city")
    .eq("category", "KI").is("geo_at", null).or("cadastral.not.is.null,address.not.is.null,city.not.is.null")
    .order("okid", { ascending: false }).limit(PER_RUN);
  if (error) throw new Error(`load for map: ${JSON.stringify(error)}`);
  const lookup = gazetteer(async (url) => {
    const r = await fetch(url, { headers: { "User-Agent": "oksjonikeskus-tracker" }, signal: AbortSignal.timeout(10_000) });
    if (!r.ok) throw new Error(`In-ADS HTTP ${r.status}`);
    return r.json();
  });
  let n = 0;
  for (const a of data ?? []) {
    if (Date.now() > deadline) break;
    const g = await locate(lookup, a);
    const { error: e } = await db.rpc("ok_set_geo", { p_okid: a.okid, p_lat: g?.lat ?? null, p_lon: g?.lon ?? null, p_geo: g?.geo ?? null });
    if (e) throw new Error(`save position ${a.okid}: ${JSON.stringify(e)}`);
    n++;
  }
  return n;
}
