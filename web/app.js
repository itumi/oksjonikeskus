import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.1/+esm";
import { AT_BASE, OK_BASE, SUPABASE_ANON_KEY, SUPABASE_URL } from "./config.js?v=dev";

const db = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const PAGE = 48;
const POLL_MS = 5 * 60_000;

const STATUS = {
  reg: "Registration open",
  upcoming: "Upcoming",
  aktiiv: "Bidding now",
  U: "Waiting for new price",
  offsite: "Sold outside auction",
  gone: "Ended",
};
const CATEGORY = { KI: "Real estate", MS: "Vehicle", VS: "Boat", VV: "Goods", VO: "Share or claim" };
const CATS = ["KI", "MS", "VV", "VO"]; // filter chips; VS (boats) counts as MS
// The site's own sub-categories (stored as tags by the sweep), per group.
// Boats (VS) are listed under Vehicles.
const KINDS = {
  KI: {
    korter: "Apartments", maja: "Houses", maa: "Land", majaosa: "Parts of houses", suvila: "Summer houses",
    aripind: "Commercial space", garaaz: "Garages",
  },
  MS: {
    soiduautod: "Cars", "mootorsoidukid-kaubaveoks": "Vans and light trucks", raskeveokid: "Heavy trucks",
    "autokraanad-ja-kallurveokid": "Cranes and dump trucks", bussid: "Buses", mootorrattad: "Motorcycles",
    motorollerid: "Scooters", jalgrattad: "Bicycles", "raudtee-ja-trammiveerem": "Rail vehicles",
    paadid: "Boats", kaubalaevad: "Cargo ships", reisilaevad: "Passenger ships",
    "eriotstarbelised-laevad": "Special-purpose ships", vesijalgrattad: "Pedal boats",
  },
  VV: {
    "ehitus-ja-viimistlusmaterjalid": "Building materials", "elektrimasinad-aparaadid-ja-seadmed": "Electrical equipment",
    sisustus: "Interior and decor", toostusmasinad: "Industrial machinery", elektersideseadmed: "Phones and telecom",
    moobel: "Furniture", tooriistad: "Tools", "kontorimasinad-arvutid-ja-nende-seadmed": "Computers and office equipment",
    "soidukite-mootorid-ja-nende-seadmed-soid": "Vehicle parts and engines", kodumasinad: "Home appliances",
    "vaarisesemed-kunst-ja-kollektsioonid": "Jewellery, art and collectibles",
    "loomakasvatus-jahindus-ja-kalandustooted": "Farming, hunting and fishing gear",
    "puit-ja-puidusaadused": "Timber and wood products", "spordikaubad-ja-varustus": "Sports gear",
    "muusikariistad-ja-nende-osad": "Musical instruments", "fotograafia-ja-videosalvestusseadmed": "Cameras and video",
    "roivad-ja-jalatsid": "Clothing and shoes", "trukised-ja-seonduvad-tooted": "Books and printed matter",
    pollutoomasinad: "Farm machinery", "raadio-ja-telekommunikatsiooniseadmed": "Radio and telecom",
    "reisitarbed-ja-kotid": "Bags and travel goods", "elusloomad-linnud-ja-kalad": "Live animals",
    keemiatooted: "Chemicals", "mangud-ja-manguasjad": "Games and toys", tekstiiltooted: "Textiles",
    toiduained: "Food", ohusoidukid: "Aircraft", "kaevandustooted-ja-mittevaarismetallid": "Minerals and metals",
    kutused: "Fuels", mets: "Forest", "nafta-soe-ja-olitooted": "Oil and coal products",
    "tekstiilist-valmistooted": "Textile goods", "karud-haagised-ja-poolhaagised": "Trailers",
    "meditsiiniseadmed-ja-farmaatsiatooted": "Medical and pharmacy", "nahk-ja-tekstiil": "Leather and fabric",
    "pollumajandus-ja-aiandussaadused": "Farm and garden produce",
  },
  VO: {
    osak: "Company shares (osak)", osamakse: "Company shares (osamakse)", aktsia: "Stocks", noudeoigus: "Claims",
    kaubamark: "Trademarks", "kasulik-mudel": "Utility models",
  },
};
const GROUP_NAME = { KI: "Real estate", MS: "Vehicles and boats", VV: "Goods", VO: "Shares and claims" };
const KIND_GROUP = {}; // tag or "other:XX" -> group
for (const [g, tags] of Object.entries(KINDS)) {
  for (const t of Object.keys(tags)) KIND_GROUP[t] = g;
  KIND_GROUP[`other:${g}`] = g;
}
const KIND_LABEL = Object.assign({}, ...Object.values(KINDS));
// Vehicles include boats (VS) everywhere a category is filtered.
const withBoats = (cats) => cats.flatMap((c) => (c === "MS" ? ["MS", "VS"] : [c]));

// Everything oksjonikeskus itself lists; "Ended" ones are only kept here.
const DEFAULT_STATUS = ["reg", "upcoming", "aktiiv", "U", "offsite"];
const FILTERS_VERSION = 2; // bump when the default filters change
const COUNTIES = ["Harju", "Hiiu", "Ida-Viru", "Jõgeva", "Järva", "Lääne", "Lääne-Viru", "Põlva", "Pärnu",
  "Rapla", "Saare", "Tartu", "Valga", "Viljandi", "Võru"];

const state = {
  user: null,
  favorites: new Map(), // item_key -> favorite row
  seenAt: null,         // events after this are new to the user
  unseen: new Set(),    // item_keys with unseen events
  offset: 0,
  total: 0,
  loading: false,
  layout: store("layout") ?? "grid",
  hiddenCats: new Set((store("hiddenCats") ?? []).filter((c) => c !== "VS")),
  kinds: new Set(), // ticked sub-categories
};

// ------------------------------------------------------------------ helpers

function store(key, value) {
  try {
    if (value === undefined) return JSON.parse(localStorage.getItem(key) ?? "null");
    localStorage.setItem(key, JSON.stringify(value));
  } catch { return null; }
}

const eur = (n) => n == null ? "—" : new Intl.NumberFormat("et-EE", {
  style: "currency", currency: "EUR", maximumFractionDigits: 0,
}).format(Number(n));
const date = (d) => d ? new Date(d).toLocaleDateString("et-EE", { day: "numeric", month: "numeric", year: "numeric" }) : "—";
const dateTime = (d) => d ? new Date(d).toLocaleString("et-EE", {
  day: "numeric", month: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit",
}) : "—";
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const big = (url) => url.replace(/(\.[a-z0-9]+)$/i, "_1280x960$1");

function ago(d) {
  const s = (Date.now() - new Date(d)) / 1000;
  if (s < 90) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}
function until(d) {
  const s = (new Date(d) - Date.now()) / 1000;
  if (s <= 0) return null;
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min`;
  if (s < 86400 * 2) return `${Math.round(s / 3600)} h`;
  return `${Math.round(s / 86400)} days`;
}

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (t.hidden = true), 2600);
}

const STAR = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.2l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 17l-5.4 2.9 1.1-6.1-4.5-4.2 6.1-.8z"/></svg>`;
const NO_PHOTO = `<div class="none"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.8"/><path d="M4 18l5-5 4 4 3-3 4 4"/></svg></div>`;
const ARROW = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;

// ------------------------------------------------------------------ photos
// oksjonikeskus pads every photo with white or black bars baked into the file.
// The sweep measures the real picture area (box = [x0, y0, x1, y1] as fractions);
// here the image is scaled so that area fills the frame ("cover") or fits in it ("contain").

function photo(url, box, mode = "cover", cls = "") {
  if (!url) return `<div class="photo ${cls}">${NO_PHOTO}</div>`;
  const data = box ? ` data-box="${box.join(",")}"` : "";
  return `<div class="photo ${cls}"><img src="${esc(url)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-mode="${mode}"${data}></div>`;
}

function fit(img) {
  const frame = img.parentElement;
  const A = img.naturalWidth / img.naturalHeight || 4 / 3;
  const r = frame.clientWidth / frame.clientHeight || 4 / 3;
  const box = img.dataset.box ? img.dataset.box.split(",").map(Number) : null;
  if (!box) {
    img.style.cssText = `object-fit:${img.dataset.mode}`;
    img.classList.add("ready");
    return;
  }
  // Trim a hair more so JPEG fringes at the bar edge never show.
  const [x0, y0, x1, y1] = [box[0] + 0.004, box[1] + 0.004, box[2] - 0.004, box[3] - 0.004];
  const cw = x1 - x0, ch = y1 - y0;
  const a = (cw * A) / ch; // aspect of the real picture
  // Fill the frame only if that keeps most of the picture; else show it whole on the theme backdrop.
  const cover = img.dataset.mode === "cover" && Math.min(a, r) / Math.max(a, r) > 0.8;
  const widthFit = cover ? a < r : a > r;
  let W, H; // image size in % of the frame
  if (widthFit) { W = 100 / cw; H = (W * r) / A; } else { H = 100 / ch; W = (H * A) / r; }
  // clip-path hides the baked-in bars where they would still show beside a contained picture.
  img.style.cssText = `object-fit:fill;inset:auto;max-width:none;width:${W}%;height:${H}%;` +
    `left:${50 - ((x0 + x1) / 2) * W}%;top:${50 - ((y0 + y1) / 2) * H}%;` +
    `clip-path:inset(${y0 * 100}% ${(1 - x1) * 100}% ${(1 - y1) * 100}% ${x0 * 100}%)`;
  img.classList.add("ready");
}

document.addEventListener("load", (e) => {
  if (e.target.tagName === "IMG" && e.target.dataset.mode) fit(e.target);
}, true);
document.addEventListener("error", (e) => {
  const img = e.target;
  if (img.tagName !== "IMG" || !img.dataset.mode) return;
  if (img.dataset.fallback) { // large version missing: use the small one
    const src = img.dataset.fallback;
    delete img.dataset.fallback;
    img.src = src;
    return;
  }
  img.replaceWith(document.createRange().createContextualFragment(NO_PHOTO));
}, true);

// ------------------------------------------------------------------ theme

function applyTheme(t) {
  document.documentElement.dataset.theme = t;
  store("theme", t);
  // Phone browsers tint their bars with this.
  document.querySelector('meta[name="theme-color"]').content = t === "dark" ? "#0f151c" : "#eef1f4";
}
applyTheme(store("theme") ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
$("#theme-btn").addEventListener("click", () =>
  applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark"));

// ------------------------------------------------------------------ auth

async function initAuth() {
  const { data } = await db.auth.getSession();
  db.auth.onAuthStateChange((_e, session) => {
    const was = state.user?.id;
    state.user = session?.user ?? null;
    if (state.user?.id !== was) onUser();
  });
  state.user = data.session?.user ?? null;
  onUser();
}

// Anyone can browse; signing in adds favorites, changes and alerts.
async function onUser() {
  const guest = !state.user;
  if (!guest) closeSignIn();
  $("#signin-open").hidden = !guest;
  $("#account-menu").hidden = guest;
  $("#user-email").textContent = state.user?.email ?? "";
  $$(".guest-only").forEach((el) => (el.hidden = !guest));
  $("#mark-seen").hidden = guest;
  if (guest) {
    clearInterval(setupAlerts.timer);
    $("#notify-btn").hidden = true;
    state.favorites = new Map();
    state.unseen = new Set();
    updateFavCount();
    $("#change-count").hidden = true;
    $("#fav-grid").innerHTML = "";
    $("#fav-empty").hidden = true;
    $("#feed").innerHTML = "";
    $("#feed-empty").hidden = true;
    await Promise.all([loadResults(true), loadStatus()]);
    return;
  }
  await loadProfile();
  await loadFavorites();
  await refreshChanges();
  await Promise.all([loadResults(true), loadStatus()]);
  setupAlerts();
  if (state.followAfterSignIn) {
    const key = state.followAfterSignIn;
    state.followAfterSignIn = null;
    if (!state.favorites.has(key)) toggleFavorite(key);
  }
}

function openSignIn(reason = "") {
  const msg = $("#auth-msg");
  msg.className = "form-msg ok";
  msg.textContent = reason;
  $("#auth").hidden = false;
  $("#auth-email").focus();
}
function closeSignIn() {
  $("#auth").hidden = true;
}
$("#signin-open").addEventListener("click", () => openSignIn());
$("#auth-close").addEventListener("click", () => { state.followAfterSignIn = null; closeSignIn(); });
$("#auth").addEventListener("click", (e) => { if (e.target.id === "auth") { state.followAfterSignIn = null; closeSignIn(); } });

$("#auth-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const msg = $("#auth-msg");
  msg.className = "form-msg";
  msg.textContent = "Signing in…";
  const { error } = await db.auth.signInWithPassword({ email: $("#auth-email").value, password: $("#auth-pass").value });
  msg.textContent = error ? error.message : "";
});
$("#signup-btn").addEventListener("click", async () => {
  const msg = $("#auth-msg");
  const email = $("#auth-email").value;
  const password = $("#auth-pass").value;
  msg.className = "form-msg";
  if (!email || password.length < 8) {
    msg.textContent = "Enter your email and a password of at least 8 characters.";
    return;
  }
  // The confirmation link leads back to wherever the app is running
  // (it must be in Supabase's Auth > URL Configuration allow list).
  const { data, error } = await db.auth.signUp({
    email, password, options: { emailRedirectTo: location.origin + location.pathname },
  });
  if (error) msg.textContent = error.message;
  else if (!data.session) {
    msg.className = "form-msg ok";
    msg.textContent = "Account created. Open the confirmation email, then sign in here.";
  }
});
$("#signout-btn").addEventListener("click", () => db.auth.signOut());

// ------------------------------------------------------------------ favorites & profile

async function loadProfile() {
  let { data } = await db.from("ok_profiles").select("events_seen_at").maybeSingle();
  if (!data) ({ data } = await db.from("ok_profiles").insert({}).select("events_seen_at").single());
  state.seenAt = data?.events_seen_at ?? new Date().toISOString();
}

async function loadFavorites() {
  const { data, error } = await db.from("ok_favorites").select("item_key, created_at, note");
  if (error) return toast(error.message);
  state.favorites = new Map(data.map((f) => [f.item_key, f]));
  updateFavCount();
}

function updateFavCount() {
  const b = $("#fav-count");
  b.textContent = state.favorites.size;
  b.hidden = state.favorites.size === 0;
}

async function toggleFavorite(key) {
  if (!state.user) {
    state.followAfterSignIn = key;
    return openSignIn("Sign in to follow this item. It is saved to your favorites right after.");
  }
  if (state.favorites.has(key)) {
    const { error } = await db.from("ok_favorites").delete().eq("item_key", key);
    if (error) return toast(error.message);
    state.favorites.delete(key);
    toast("Stopped following");
  } else {
    const { data, error } = await db.from("ok_favorites").insert({ item_key: key }).select().single();
    if (error) return toast(error.message);
    state.favorites.set(key, data);
    toast("Following, including future relists");
  }
  updateFavCount();
  const on = state.favorites.has(key);
  $$(`.star[data-key="${CSS.escape(key)}"]`).forEach((b) => {
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", on);
    b.title = on ? "Following. Click to stop" : "Follow";
  });
  if ($("#view-favorites").classList.contains("active")) renderFavorites();
}

// ------------------------------------------------------------------ filters

function readFilters() {
  return {
    v: FILTERS_VERSION,
    q: $("#f-q").value.trim().toLowerCase(),
    status: $$("#f-status input:checked").map((i) => i.value),
    county: $("#f-county").value,
    min: $("#f-min").value,
    max: $("#f-max").value,
    drop: $("#f-drop input:checked")?.value ?? "",
    rounds: $("#f-rounds input:checked")?.value ?? "",
    sort: $("#f-sort").value,
    kinds: [...state.kinds],
  };
}

function restoreFilters() {
  const f = store("filters");
  if (f) {
    $("#f-q").value = f.q ?? "";
    // Saved before the defaults changed: keep everything but the status choice.
    if (f.v === FILTERS_VERSION) $$("#f-status input").forEach((i) => (i.checked = f.status?.includes(i.value) ?? i.checked));
    $("#f-county").value = f.county ?? "";
    $("#f-min").value = f.min ?? "";
    $("#f-max").value = f.max ?? "";
    $$("#f-drop input").forEach((i) => (i.checked = i.value === (f.drop ?? "")));
    $$("#f-rounds input").forEach((i) => (i.checked = i.value === (f.rounds ?? "")));
    $("#f-sort").value = f.sort ?? "new";
    state.kinds = new Set((f.kinds ?? []).filter((k) => k in KIND_GROUP));
  }
  buildKinds();
  $$("#f-cat button").forEach((b) => b.setAttribute("aria-pressed", !state.hiddenCats.has(b.dataset.cat)));
  setLayout(state.layout);
}

function applyFilters(q, f, { cats = true } = {}) {
  if (f.status.length) q = q.in("status", f.status);
  // Ticked sub-categories of groups that are shown: only those items.
  const kinds = cats ? f.kinds.filter((k) => !state.hiddenCats.has(KIND_GROUP[k])) : [];
  if (kinds.length) {
    const tags = kinds.filter((k) => !k.startsWith("other:"));
    const parts = tags.length ? [`tags.ov.{${tags.join(",")}}`] : [];
    for (const k of kinds.filter((k) => k.startsWith("other:"))) {
      parts.push(`and(category.in.(${withBoats([k.slice(6)]).join(",")}),tags.eq.{})`);
    }
    q = q.or(parts.join(","));
  } else if (cats && state.hiddenCats.size) {
    q = q.or(`category.is.null,category.not.in.(${withBoats([...state.hiddenCats]).join(",")})`);
  }
  if (f.county) q = q.eq("county", f.county);
  if (f.min) q = q.gte("last_price", Number(f.min));
  if (f.max) q = q.lte("last_price", Number(f.max));
  if (f.drop) q = q.gte("drop_pct", Number(f.drop));
  if (f.rounds) q = q.gte("rounds", Number(f.rounds));
  if (f.q) {
    for (const word of f.q.split(/\s+/).slice(0, 5)) {
      const w = word.replace(/[%_,()*]/g, "");
      if (w) q = q.ilike("search", `%${w}%`);
    }
  }
  return q;
}

function sorted(q, sort) {
  switch (sort) {
    case "drop": return q.order("drop_pct", { ascending: false, nullsFirst: false }).order("latest_okid", { ascending: false });
    case "closing": return q.gte("reg_end", new Date().toISOString()).order("reg_end", { ascending: true });
    case "cheap": return q.order("last_price", { ascending: true, nullsFirst: false });
    case "dear": return q.order("last_price", { ascending: false, nullsFirst: false });
    case "rounds": return q.order("rounds", { ascending: false }).order("drop_pct", { ascending: false, nullsFirst: false });
    default: return q.order("last_pub", { ascending: false, nullsFirst: false }).order("latest_okid", { ascending: false });
  }
}

// ------------------------------------------------------------------ browse

async function loadResults(reset) {
  if (state.loading && !reset) return;
  const ticket = (loadResults.ticket = (loadResults.ticket ?? 0) + 1);
  state.loading = true;
  if (reset) state.offset = 0;
  const f = readFilters();
  store("filters", f);
  if (state.layout === "map") return loadMap(f, ticket);
  const q = sorted(applyFilters(db.from("ok_items").select("*", { count: "exact" }), f), f.sort);
  const { data, count, error } = await q.range(state.offset, state.offset + PAGE - 1);
  if (ticket !== loadResults.ticket) return; // a newer request replaced this one
  state.loading = false;
  if (error) {
    $("#result-count").textContent = error.message;
    return;
  }
  state.total = count ?? 0;
  const box = $("#grid");
  if (reset) box.innerHTML = state.layout === "list" ? listHead(f.sort) : "";
  box.insertAdjacentHTML("beforeend", data.map(state.layout === "list" ? row : card).join(""));
  state.offset += data.length;
  $("#result-count").textContent = `${state.total.toLocaleString("et-EE")} ${state.total === 1 ? "item" : "items"}`;
  $("#filters-done").textContent = `Show ${state.total.toLocaleString("et-EE")} ${state.total === 1 ? "item" : "items"}`;
  $("#more-btn").hidden = state.offset >= state.total;
  $("#browse-empty").hidden = state.total > 0;
  box.hidden = state.total === 0;
  if (reset) { loadCatCounts(f); loadKindCounts(f); }
}

// ------------------------------------------------------------------ map

const MAP_COLS = "item_key,title,status,last_price,first_price,drop_pct,rounds,lat,lon,geo,thumb,thumb_crop,city,county,category,reg_end,reg_start,auction_end,auction_start,history";
const MAP_ORDER = { gone: 0, offsite: 1, U: 2, upcoming: 3, reg: 4, aktiiv: 5 };

async function loadMap(f, ticket) {
  // The API returns at most 1000 rows per request, so read the dots in pages.
  const page = (from) => applyFilters(db.from("ok_items").select(MAP_COLS), f).not("lat", "is", null)
    .order("item_key").range(from, from + 999);
  const [all, first] = await Promise.all([
    applyFilters(db.from("ok_items").select("item_key", { count: "exact", head: true }), f),
    page(0),
  ]);
  const placed = { error: first.error, data: first.data ?? [] };
  for (let from = 1000; !placed.error && placed.data.length === from && from < 10000; from += 1000) {
    const more = await page(from);
    placed.error = more.error;
    placed.data.push(...(more.data ?? []));
  }
  if (ticket !== loadResults.ticket) return;
  state.loading = false;
  if (placed.error) {
    $("#result-count").textContent = placed.error.message;
    return;
  }
  const items = placed.data.sort((a, b) => (MAP_ORDER[a.status] ?? 0) - (MAP_ORDER[b.status] ?? 0));
  const total = all.count ?? 0;
  state.total = total;
  $("#result-count").textContent = `${total.toLocaleString("et-EE")} ${total === 1 ? "item" : "items"}, ${items.length.toLocaleString("et-EE")} on the map`;
  $("#filters-done").textContent = `Show ${items.length.toLocaleString("et-EE")} on the map`;
  $("#browse-empty").hidden = true;
  $("#more-btn").hidden = true;
  const approx = items.filter((it) => it.geo === "area").length;
  $("#map-note").textContent = [
    total > items.length ? `${(total - items.length).toLocaleString("et-EE")} without a location are not shown (only real estate has one).` : "",
    approx ? `Dashed circles (${approx}) are placed by village or town only.` : "",
  ].filter(Boolean).join(" ");
  sizeMap();
  loadCatCounts(f);
  loadKindCounts(f);
  const { showMap } = await import("./map.js?v=dev");
  await showMap($("#map"), items, { style: mapStyle, popup: mapPopup, legend: mapLegend() });
}

function mapStyle(it) {
  const css = getComputedStyle(document.documentElement);
  const v = (name) => css.getPropertyValue(name).trim();
  switch (it.status) {
    case "aktiiv": return { color: v("--live"), fill: v("--live") };
    case "reg": return { color: v("--accent"), fill: v("--accent") };
    case "upcoming": return { color: v("--accent"), fill: v("--panel") };
    case "U": return { color: v("--muted"), fill: it.drop_pct > 0 ? v("--drop") : v("--muted") };
    default: return { color: v("--muted"), fill: v("--line") };
  }
}

// Colours match mapStyle; var() keeps the legend right in both themes.
function mapLegend() {
  const dot = (stroke, fill, { r = 5, w = 1.5, dash = "", op = 0.85 } = {}) =>
    `<svg width="16" height="16" viewBox="-8 -8 16 16" aria-hidden="true"><circle r="${r}" style="stroke:var(${stroke});fill:var(${fill});fill-opacity:${op}" stroke-width="${w}"${dash ? ` stroke-dasharray="${dash}"` : ""}/></svg>`;
  // Same order, words and dots as the Status filter in the sidebar.
  return `<summary>Legend</summary><ul>
    <li>${dot("--accent", "--accent")}Registration open</li>
    <li>${dot("--accent", "--panel")}Upcoming</li>
    <li>${dot("--live", "--live")}Bidding now</li>
    <li>${dot("--muted", "--muted")}Waiting for new price</li>
    <li class="sub">${dot("--muted", "--drop")}green: cheaper than first round</li>
    <li>${dot("--muted", "--line")}Sold outside auction</li>
    <li>${dot("--muted", "--line")}Ended</li>
    <li class="sep">${dot("--muted", "--muted", { r: 7, w: 2.5 })}Several listings at one spot</li>
    <li>${dot("--muted", "--muted", { r: 6, dash: "3 3", op: 0.15 })}Approximate: village or town only</li>
  </ul>`;
}

function mapPopup(group) {
  if (group.length > 1) {
    return `<div class="map-list"><div class="map-list-head">${group.length} listings here</div>${group.map((it) => `
      <div class="map-pop-row" data-key="${esc(it.item_key)}">
        <span class="dot ${esc(it.status)}"></span>
        <span class="t">${esc(it.title)}</span>
        <span class="p">${eur(it.last_price)}${it.rounds > 1 && it.drop_pct > 0 ? ` <em>${dropText(it)}</em>` : ""}</span>
        ${starBtn(it)}
      </div>`).join("")}</div>`;
  }
  const it = group[0];
  const when = deadline(it);
  return `<div class="map-pop" data-key="${esc(it.item_key)}">
    ${photo(it.thumb, it.thumb_crop)}
    <span class="status ${esc(it.status)}">${esc(STATUS[it.status] ?? it.status)}</span>
    <div class="pop-head"><div class="title">${esc(it.title)}</div>${starBtn(it)}</div>
    <div class="price-line"><span class="price">${eur(it.last_price)}</span> <span class="was">${it.rounds > 1 && it.drop_pct > 0 ? `<s>${eur(it.first_price)}</s> ` : ""}${dropText(it)}</span></div>
    ${when ? `<div class="when">${esc(when)}</div>` : ""}
    ${it.geo === "area" ? `<div class="muted small">Approximate: placed by ${esc(it.city ?? "village")}</div>` : ""}
    <button type="button" class="primary small">Open details</button>
  </div>`;
}

// ------------------------------------------------------------------ sub-categories

function buildKinds() {
  const row = (value, label) => `<label data-kind="${value}"><input type="checkbox" value="${value}"${
    state.kinds.has(value) ? " checked" : ""}><span>${esc(label)}</span><b></b></label>`;
  $("#f-kinds").innerHTML = CATS.map((g) => `
    <details class="kind" data-group="${g}"${[...state.kinds].some((k) => KIND_GROUP[k] === g) ? " open" : ""}>
      <summary>${esc(GROUP_NAME[g])}</summary>
      <div class="checks">${Object.entries(KINDS[g]).map(([t, l]) => row(t, l)).join("")}${row(`other:${g}`, "Other")}</div>
    </details>`).join("");
}

async function loadKindCounts(f) {
  const { data } = await db.rpc("ok_tag_counts", { statuses: f.status });
  if (!data) return;
  const n = (k) => (k === "other:MS" ? (data["other:MS"] ?? 0) + (data["other:VS"] ?? 0) : data[k] ?? 0);
  $$("#f-kinds .kind").forEach((d) => {
    d.hidden = state.hiddenCats.has(d.dataset.group);
    // Biggest first; empty ones are hidden unless ticked. "Other" stays last.
    const rows = $$("label", d).map((l) => [l, n(l.dataset.kind)]);
    rows.sort((a, b) => (a[0].dataset.kind.startsWith("other:") - b[0].dataset.kind.startsWith("other:")) || b[1] - a[1]);
    rows.forEach(([l, c], i) => {
      l.style.order = i;
      $("b", l).textContent = c.toLocaleString("et-EE");
      l.hidden = c === 0 && !state.kinds.has(l.dataset.kind);
    });
  });
}

async function loadCatCounts(f) {
  const counts = await Promise.all(CATS.map((c) =>
    applyFilters(db.from("ok_items").select("item_key", { count: "exact", head: true }), f, { cats: false })
      .in("category", withBoats([c])).then((r) => r.count)));
  CATS.forEach((c, i) => {
    const b = $(`#f-cat [data-cat="${c}"] b`);
    if (b) b.textContent = counts[i] == null ? "" : counts[i].toLocaleString("et-EE");
  });
}

function ladder(history) {
  const prices = (history ?? []).map((h) => Number(h.price)).filter((p) => p > 0);
  if (!prices.length) return "";
  const max = Math.max(...prices);
  const shown = prices.slice(-12);
  const flat = shown.length < 2 || shown[shown.length - 1] >= shown[0];
  return `<span class="ladder ${flat ? "flat" : ""}" aria-hidden="true">${
    shown.map((p) => `<i style="height:${Math.max(12, Math.round((100 * p) / max))}%"></i>`).join("")}</span>`;
}

// 99.8 stays 99.8 rather than rounding up to a misleading 100.
const pctText = (p) => (Math.round(p) >= 100 && p < 100 ? Number(p).toFixed(1) : Math.round(p)) + "%";

function dropText(it) {
  if (!(it.rounds > 1)) return "First listing";
  if (it.drop_pct > 0) return `<span class="pct">−${pctText(it.drop_pct)}</span> in ${it.rounds} listings`;
  return `Listed ${it.rounds} times`;
}

// List view: a fixed-width bar area, then the text, so every row lines up.
function historyCell(it) {
  if (!(it.rounds > 1)) return `<span class="hist-text">First listing</span>`;
  const top = it.drop_pct > 0 ? `<span class="pct">−${pctText(it.drop_pct)}</span>` : `<span>Same price</span>`;
  return `${ladder(it.history)}<span class="hist-text">${top}<span>${it.rounds} listings</span></span>`;
}

// The next date that matters for an item, as [label, time].
function nextDate(it) {
  if (it.status === "reg") return ["Registration closes", it.reg_end];
  if (it.status === "aktiiv") return ["Bidding ends", it.auction_end];
  if (it.status === "upcoming") {
    if (it.reg_start && until(it.reg_start)) return ["Registration opens", it.reg_start];
    return ["Registration closed, bidding starts", it.auction_start];
  }
  return [null, null];
}

function deadline(it) {
  if (it.status === "upcoming") {
    const [label, at] = nextDate(it);
    return at && until(at) ? `${label} in ${until(at)}` : "";
  }
  if (it.status === "reg" && it.reg_end && until(it.reg_end)) return `Registration closes in ${until(it.reg_end)}`;
  if (it.status === "aktiiv" && it.auction_end && until(it.auction_end)) return `Bidding ends in ${until(it.auction_end)}`;
  return "";
}

const where = (it) => [it.city, it.county && !String(it.city ?? "").includes(it.county) ? `${it.county} maakond` : null]
  .filter(Boolean).join(", ");

function starBtn(it) {
  const fav = state.favorites.has(it.item_key);
  return `<button class="star ${fav ? "on" : ""}" data-key="${esc(it.item_key)}" aria-pressed="${fav}" aria-label="Follow" title="${fav ? "Following. Click to stop" : "Follow"}">${STAR}</button>`;
}

function card(it) {
  const when = deadline(it);
  return `
  <article class="card" data-key="${esc(it.item_key)}" tabindex="0">
    ${photo(it.thumb, it.thumb_crop)}
    <span class="status ${esc(it.status)}">${esc(STATUS[it.status] ?? it.status)}</span>
    ${starBtn(it)}
    ${state.unseen.has(it.item_key) ? `<span class="changed">Changed</span>` : ""}
    <div class="body">
      <div class="title">${esc(it.title)}</div>
      <div class="where">${esc(where(it) || CATEGORY[it.category] || "")}</div>
      ${when ? `<div class="when">${esc(when)}</div>` : ""}
      <div class="foot">
        <div>
          <div class="price">${eur(it.last_price)}</div>
          <div class="was">${it.rounds > 1 && it.drop_pct > 0 ? `<s>${eur(it.first_price)}</s> ` : ""}${dropText(it)}</div>
        </div>
        ${it.rounds > 1 ? ladder(it.history) : ""}
      </div>
    </div>
  </article>`;
}

function listHead(sort) {
  const h = (label, key, cls = "") => `<button data-sort="${key}" class="${cls} ${sort === key || (key === "cheap" && sort === "dear") ? "on" : ""}">${label}${
    key === "cheap" ? (sort === "cheap" ? " ↑" : sort === "dear" ? " ↓" : "") : ""}</button>`;
  return `<div class="list-head">
    <span></span><span></span>
    ${h("Item", "new")}
    <span class="c-status">Status</span>
    ${h("Price history", "drop")}
    ${h("Starting price", "cheap", "num")}
    ${h("Closes", "closing")}
  </div>`;
}

function row(it) {
  const end = nextDate(it)[1];
  return `
  <div class="row-item" data-key="${esc(it.item_key)}" tabindex="0">
    <div class="c-star">${starBtn(it)}</div>
    ${photo(it.thumb, it.thumb_crop)}
    <div class="c-title">
      <div class="title">${esc(it.title)}${state.unseen.has(it.item_key) ? `<span class="changed">Changed</span>` : ""}</div>
      <div class="where">${esc(where(it) || CATEGORY[it.category] || "")}</div>
    </div>
    <div class="c-status"><span class="status ${esc(it.status)}">${esc(STATUS[it.status] ?? it.status)}</span></div>
    <div class="c-ladder ladder-cell">${historyCell(it)}</div>
    <div class="c-price num"><div class="price">${eur(it.last_price)}</div>${it.rounds > 1 && it.drop_pct > 0 ? `<div class="was"><s>${eur(it.first_price)}</s></div>` : ""}</div>
    <div class="c-when">${end && until(end) ? `<span class="when">in ${until(end)}</span><div class="was">${date(end)}</div>` : `<span class="muted">—</span>`}</div>
  </div>`;
}

function setLayout(layout) {
  state.layout = layout;
  store("layout", layout);
  $$(".view-switch button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.layout === layout));
  $$(".items").forEach((el) => { el.classList.toggle("grid", layout !== "list"); el.classList.toggle("list", layout === "list"); });
  $("#map-box").hidden = layout !== "map";
  $("#grid").hidden = layout === "map";
  document.body.classList.toggle("map-mode", layout === "map");
  if (layout === "map") { $("#more-btn").hidden = true; sizeMap(); }
}

// In map mode the map fills the rest of the window, so the page never scrolls
// (the filter column scrolls on its own).
function sizeMap() {
  if (state.layout !== "map") return;
  const el = $("#map");
  const top = el.getBoundingClientRect().top + scrollY;
  const below = $("#statusbar").offsetHeight + $("#map-note").offsetHeight + 8 + 14;
  el.style.height = `${Math.max(300, innerHeight - top - below)}px`;
  import("./map.js?v=dev").then((m) => m.resize());
}
addEventListener("resize", () => sizeMap());
// The status bar and note fill in later and may wrap; keep the fit.
const fitObserver = new ResizeObserver(() => sizeMap());
["#statusbar", "#map-note", ".topbar"].forEach((sel) => document.querySelector(sel) && fitObserver.observe(document.querySelector(sel)));

// ------------------------------------------------------------------ item drawer

async function openItem(key) {
  const drawer = $("#drawer");
  drawer.innerHTML = `<div class="drawer-top"><span class="spacer"></span><button class="ghost small" data-close>Close</button></div><div class="drawer-body"><p class="muted">Loading…</p></div>`;
  drawer.classList.add("open");
  document.body.classList.add("drawer-open");
  drawer.setAttribute("aria-hidden", "false");
  $("#scrim").hidden = false;
  drawer.focus();

  const { data: it } = await db.from("ok_items").select("*").eq("item_key", key).maybeSingle();
  if (!it) {
    $(".drawer-body", drawer).innerHTML = `<p class="muted">This item is no longer in the database.</p>`;
    return;
  }
  const okids = it.history.map((h) => h.okid).filter(Boolean);
  const [{ data: auctions }, { data: notice }] = await Promise.all([
    db.from("ok_auctions").select("okid,status,images,crops,deposit,reg_start,reg_end,auction_start,auction_end,organizer,city,address,cadastral,reg_part,notice_no,price,list_price,first_seen,description").in("okid", okids),
    db.from("ok_notices").select("body,notice_no,case_no").eq("okid", it.latest_okid).maybeSingle(),
  ]);
  const byOkid = new Map((auctions ?? []).map((a) => [a.okid, a]));
  const cur = byOkid.get(it.latest_okid) ?? {};
  const noticeNo = notice?.notice_no ?? cur.notice_no;
  // Older listings we never read in full: take the numbers from the notice text.
  const text = `${cur.description ?? ""} ${notice?.body ?? ""}`;
  const cadastral = cur.cadastral ?? text.match(/\b\d{5}:\d{3}:\d{4}\b/)?.[0];
  const regPart = cur.reg_part ?? text.match(/(?:registrios\S*\s+(?:nr\.?\s*)?|kinnistu\S*\s+nr\.?\s*)(\d{3,9})\b/i)?.[1];
  // A relisted round can come without photos: show the newest earlier round's.
  const earlier = cur.images?.length ? null
    : [...(auctions ?? [])].filter((a) => a.okid !== it.latest_okid && a.images?.length).sort((a, b) => b.okid - a.okid)[0];
  const photoSrc = earlier ?? cur;
  const images = photoSrc.images?.length ? photoSrc.images : it.thumb ? [it.thumb] : [];

  drawer.innerHTML = `
    <div class="drawer-top">
      <span class="status ${esc(it.status)}">${esc(STATUS[it.status] ?? it.status)}</span>
      <span class="spacer"></span>
      ${starBtn(it)}
      <button class="ghost small" data-close>Close</button>
    </div>
    <div class="drawer-body">
      ${images.length ? gallery(images, photoSrc.crops ?? {}) : ""}
      ${earlier ? `<p class="muted" style="margin:0;font-size:13px">This listing has no photos. These are from an earlier round.</p>` : ""}
      <div>
        <h2>${esc(it.title)}</h2>
        <div class="headline">
          <span class="price">${eur(it.last_price)}</span>
          <span class="was">${it.rounds > 1 && it.drop_pct > 0 ? `<s>${eur(it.first_price)}</s> ` : ""}${dropText(it)}</span>
        </div>
        ${deadline(it) ? `<div class="when" style="margin-top:4px">${esc(deadline(it))}</div>` : ""}
      </div>
      <dl class="facts">
        ${fact("Registration", it.status === "reg" || it.status === "upcoming"
          ? `${dateTime(cur.reg_start ?? it.reg_start)} to ${dateTime(cur.reg_end ?? it.reg_end)}` : null)}
        ${fact("Bidding", cur.auction_start ? `${dateTime(cur.auction_start)} to ${dateTime(cur.auction_end)}` : null)}
        ${fact("Deposit to bid", cur.deposit != null ? eur(cur.deposit) : null)}
        ${fact("Category", [CATEGORY[it.category], ...(it.tags ?? []).map((t) => KIND_LABEL[t]).filter(Boolean)].join(" · "))}
        ${fact("Municipality", [cur.city ?? it.city, it.county && `${it.county} maakond`].filter(Boolean).join(", "))}
        ${linkFact("Address", cur.address, cur.address && mapUrl(cur.address, cur.city ?? it.city), "Show on Google Maps")}
        ${linkFact("Cadastral code", cadastral, /^[\d:]+$/.test(cadastral) && `https://ky.kataster.ee/ky/${cadastral}/`, "Land parcel map and data, Maa- ja Ruumiamet")}
        ${linkFact("Land register no.", regPart, regPart && (notice?.case_no ?? it.case_no)
          && `${OK_BASE}/vara/regosadetailvaade/?regnr=${encodeURIComponent(regPart)}&toimik=${encodeURIComponent(notice?.case_no ?? it.case_no)}`,
          "Land register extract on oksjonikeskus.ee (sign in there first)")}
        ${fact("Sold by", cur.organizer ?? it.organizer)}
        ${fact("Bailiff case", notice?.case_no ?? it.case_no)}
      </dl>
      <div class="chart">
        <div class="section-title">Starting price per listing</div>
        ${chart(it.history)}
      </div>
      <table class="rounds">
        <thead><tr><th class="c-n">#</th><th>Published</th><th class="num">Starting price</th><th class="c-delta">Change</th><th>Auction</th></tr></thead>
        <tbody>
          ${it.history.map((h, i) => {
            const prev = it.history[i - 1];
            const d = prev?.price && h.price ? Math.round(100 * (h.price / prev.price - 1)) : null;
            const a = byOkid.get(h.okid);
            return `<tr>
              <td class="c-n">${i + 1}</td>
              <td>${date(h.date)}</td>
              <td class="num">${eur(h.price)}</td>
              <td class="c-delta">${d ? `<span class="delta ${d > 0 ? "up" : ""}">${d > 0 ? "+" : "−"}${Math.abs(d)}%</span>` : ""}</td>
              <td>${h.okid ? `<a href="${OK_BASE}/oksjon/view/?okid=${h.okid}" target="_blank" rel="noopener">${h.okid}</a>` : "—"}
                  ${a ? `<span class="muted">${esc(STATUS[a.status] ?? a.status)}</span>` : ""}</td>
            </tr>`;
          }).join("")}
        </tbody>
      </table>
      ${notice?.body || cur.description ? `<div><div class="section-title">Official notice</div><div class="notice-text">${esc(notice?.body || cur.description)}</div></div>` : ""}
      <div class="links">
        <a class="ghost small" href="${OK_BASE}/oksjon/view/?okid=${it.latest_okid}" target="_blank" rel="noopener">Open on oksjonikeskus.ee</a>
        ${noticeNo ? `<a class="ghost small" href="${AT_BASE}/avalik/teadaanne?teate_number=${noticeNo}" target="_blank" rel="noopener">Open official notice</a>` : ""}
      </div>
    </div>`;

  // Photos not measured yet: measure them now, then re-fit.
  // Measuring photos on demand is for signed-in users; the site check measures them for everyone.
  if (state.user && photoSrc.okid && images.some((u) => !(u in (photoSrc.crops ?? {})))) {
    const { data: crops } = await db.functions.invoke("crops", { body: { okid: photoSrc.okid } });
    if (crops && drawer.classList.contains("open")) {
      gallery.crops = crops;
      $$("#drawer img[data-src0]").forEach((img) => {
        const box = crops[img.dataset.src0];
        if (box) { img.dataset.box = box.join(","); if (img.complete && img.naturalWidth) fit(img); }
      });
    }
  }
}

function gallery(images, crops) {
  gallery.images = images;
  gallery.crops = crops;
  gallery.i = 0;
  const box = (u) => crops[u] ? ` data-box="${crops[u].join(",")}"` : "";
  return `<div>
    <div class="photo stage" id="stage">
      <img src="${esc(big(images[0]))}" data-fallback="${esc(images[0])}" data-src0="${esc(images[0])}" data-mode="contain"${box(images[0])} alt="" referrerpolicy="no-referrer">
      ${images.length > 1 ? `
        <button class="nav prev" data-step="-1" aria-label="Previous photo">${ARROW("M15 5l-7 7 7 7")}</button>
        <button class="nav next" data-step="1" aria-label="Next photo">${ARROW("M9 5l7 7-7 7")}</button>
        <span class="count" id="stage-count">1 / ${images.length}</span>` : ""}
    </div>
    ${images.length > 1 ? `<div class="strip">${images.map((u, i) => `
      <button data-shot="${i}" class="${i === 0 ? "on" : ""}" aria-label="Photo ${i + 1}">
        <div class="photo"><img src="${esc(u)}" data-src0="${esc(u)}" data-mode="cover"${box(u)} alt="" loading="lazy" referrerpolicy="no-referrer"></div>
      </button>`).join("")}</div>` : ""}
  </div>`;
}

function showShot(i) {
  const n = gallery.images.length;
  gallery.i = (i + n) % n;
  const u = gallery.images[gallery.i];
  const old = $("#stage img");
  const img = document.createElement("img");
  Object.assign(img.dataset, { fallback: u, src0: u, mode: "contain" });
  if (gallery.crops[u]) img.dataset.box = gallery.crops[u].join(",");
  img.alt = "";
  img.referrerPolicy = "no-referrer";
  old.replaceWith(img);
  img.src = big(u);
  $("#stage-count").textContent = `${gallery.i + 1} / ${n}`;
  $$(".strip button").forEach((b, k) => b.classList.toggle("on", k === gallery.i));
  $(`.strip [data-shot="${gallery.i}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function fact(label, value) {
  return value ? `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>` : "";
}

// A fact whose value opens a page elsewhere; without a URL it is plain text.
function linkFact(label, value, url, title) {
  if (!value) return "";
  if (!url) return fact(label, value);
  return `<div><dt>${esc(label)}</dt><dd><a class="ext" href="${esc(url)}" target="_blank" rel="noopener" title="${esc(title)}">${esc(value)}</a></dd></div>`;
}

function mapUrl(address, city) {
  const q = String(address).toLowerCase().includes(String(city ?? "").split(" ")[0].toLowerCase()) ? address : [address, city].filter(Boolean).join(", ");
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q + ", Estonia")}`;
}

function chart(history) {
  const pts = history.filter((h) => h.price != null && h.date);
  if (pts.length < 2) return `<p class="muted">Listed once so far${pts[0] ? `, at ${eur(pts[0].price)} on ${date(pts[0].date)}` : ""}. When it is relisted, the new price shows up here.</p>`;
  const W = 640, H = 190, L = 70, R = 18, T = 14, B = 28;
  const xs = pts.map((p) => new Date(p.date).getTime());
  const ys = pts.map((p) => Number(p.price));
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  const yMax = Math.max(...ys) * 1.1;
  const X = (t) => L + (x1 === x0 ? 0.5 : (t - x0) / (x1 - x0)) * (W - L - R);
  const Y = (v) => T + (1 - v / yMax) * (H - T - B);
  // A listing's price holds until the next listing: draw steps, not slopes.
  let d = `M${X(xs[0])},${Y(ys[0])}`;
  for (let i = 1; i < pts.length; i++) d += ` H${X(xs[i])} V${Y(ys[i])}`;
  const area = `${d} V${Y(0)} H${X(xs[0])} Z`;
  const ticks = [0, Math.max(...ys) / 2, Math.max(...ys)];
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Starting price per listing">
    ${ticks.map((v) => `<line class="grid-line" x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${L - 8}" y="${Y(v) + 4}" text-anchor="end">${eur(v)}</text>`).join("")}
    <path class="area" d="${area}"/>
    <path class="line" d="${d}"/>
    ${pts.map((p, i) => `<circle class="pt ${i === pts.length - 1 ? "now" : ""}" cx="${X(xs[i])}" cy="${Y(ys[i])}" r="4.5"><title>${date(p.date)}: ${eur(p.price)}</title></circle>`).join("")}
    <text x="${X(xs[0])}" y="${H - 8}" text-anchor="start">${date(pts[0].date)}</text>
    <text x="${X(xs[xs.length - 1])}" y="${H - 8}" text-anchor="end">${date(pts[pts.length - 1].date)}</text>
  </svg>`;
}

function closeDrawer() {
  document.body.classList.remove("drawer-open");
  $("#drawer").classList.remove("open");
  $("#drawer").setAttribute("aria-hidden", "true");
  $("#scrim").hidden = true;
}

// ------------------------------------------------------------------ favorites view

async function renderFavorites() {
  if (!state.user) return;
  const keys = [...state.favorites.keys()];
  $("#fav-empty").hidden = keys.length > 0;
  const box = $("#fav-grid");
  if (!keys.length) return (box.innerHTML = "");
  const { data } = await db.from("ok_items").select("*").in("item_key", keys);
  const order = { aktiiv: 0, reg: 1, upcoming: 2, U: 3, offsite: 4, gone: 5 };
  data.sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9) ||
    String(a.reg_end ?? "9").localeCompare(String(b.reg_end ?? "9")));
  box.innerHTML = state.layout === "list"
    ? `<div class="list-head"><span></span><span></span><span>Item</span><span class="c-status">Status</span><span>Price history</span><span class="num">Starting price</span><span>Closes</span></div>${data.map(row).join("")}`
    : data.map(card).join("");
}

// ------------------------------------------------------------------ changes & alerts

async function fetchEvents(since) {
  const keys = [...state.favorites.keys()];
  if (!keys.length) return [];
  let q = db.from("ok_events").select("*").in("item_key", keys).order("created_at", { ascending: false }).limit(200);
  if (since) q = q.gt("created_at", since);
  const { data } = await q;
  return data ?? [];
}

function describe(e) {
  if (e.kind === "relisted") {
    const d = e.old_value && e.new_value ? Math.round(100 * (Number(e.new_value) / Number(e.old_value) - 1)) : null;
    return { ico: "↻", down: d < 0, text: `Relisted: ${eur(e.old_value)} → ${eur(e.new_value)}${d ? ` (${d > 0 ? "+" : "−"}${Math.abs(d)}%)` : ""}` };
  }
  if (e.kind === "price") return { ico: "€", down: Number(e.new_value) < Number(e.old_value), text: `New price: ${eur(e.old_value)} → ${eur(e.new_value)}` };
  return { ico: e.new_value === "aktiiv" ? "!" : "•", down: false, text: `${STATUS[e.old_value] ?? e.old_value} → ${STATUS[e.new_value] ?? e.new_value}` };
}

async function refreshChanges() {
  if (!state.user) return [];
  const events = await fetchEvents(null);
  const unseen = events.filter((e) => e.created_at > state.seenAt);
  state.unseen = new Set(unseen.map((e) => e.item_key));
  const b = $("#change-count");
  b.textContent = unseen.length;
  b.hidden = unseen.length === 0;
  const keys = [...new Set(events.map((e) => e.item_key))];
  const titles = new Map();
  if (keys.length) {
    const { data } = await db.from("ok_items").select("item_key,title").in("item_key", keys);
    (data ?? []).forEach((r) => titles.set(r.item_key, r.title));
  }
  $("#feed-empty").hidden = events.length > 0;
  $("#feed").innerHTML = events.map((e) => {
    const d = describe(e);
    return `<li data-key="${esc(e.item_key)}" class="${e.created_at > state.seenAt ? "unseen" : ""}">
      <span class="ico ${d.down ? "down" : ""}">${d.ico}</span>
      <div><div class="what">${esc(titles.get(e.item_key) ?? e.item_key)}</div>
      <div>${esc(d.text)}</div><div class="ago">${ago(e.created_at)}</div></div>
    </li>`;
  }).join("");
  return events;
}

$("#mark-seen").addEventListener("click", async () => {
  state.seenAt = new Date().toISOString();
  await db.from("ok_profiles").update({ events_seen_at: state.seenAt }).eq("user_id", state.user.id);
  await refreshChanges();
  $$(".changed").forEach((el) => el.remove());
  toast("All changes marked as seen");
});

function setupAlerts() {
  const btn = $("#notify-btn");
  if ("Notification" in window) {
    btn.hidden = Notification.permission === "granted";
    btn.onclick = async () => {
      const p = await Notification.requestPermission();
      btn.hidden = p === "granted";
      if (p === "granted") toast("Alerts are on while this page is open");
    };
  }
  clearInterval(setupAlerts.timer);
  setupAlerts.timer = setInterval(pollAlerts, POLL_MS);
}

function alerted(id) {
  const s = store("alerted") ?? [];
  if (s.includes(id)) return true;
  s.push(id);
  store("alerted", s.slice(-500));
  return false;
}

async function pollAlerts() {
  if (!state.user) return;
  const since = new Date(Date.now() - 2 * 86400_000).toISOString();
  const events = await fetchEvents(since);
  await refreshChanges();
  loadStatus();
  if (!("Notification" in window) || Notification.permission !== "granted" || !state.favorites.size) return;
  const { data } = await db.from("ok_items").select("item_key,title,status,reg_end").in("item_key", [...state.favorites.keys()]);
  const titles = new Map((data ?? []).map((r) => [r.item_key, r]));
  for (const it of data ?? []) {
    if (it.status !== "reg" || !it.reg_end) continue;
    const left = new Date(it.reg_end) - Date.now();
    if (left > 0 && left < 24 * 3600_000 && !alerted(`deadline:${it.item_key}:${it.reg_end}`)) {
      notify(it.item_key, "Registration closes soon", `${it.title}: closes in ${until(it.reg_end)}`);
    }
  }
  for (const e of events.reverse()) {
    if (alerted(`event:${e.id}`)) continue;
    notify(e.item_key, titles.get(e.item_key)?.title ?? "A followed item changed", describe(e).text);
  }
}

function notify(key, title, body) {
  const n = new Notification(title, { body, tag: key });
  n.onclick = () => { window.focus(); openItem(key); };
}

// The deploy stamps app.js?v=<commit>; locally it is "dev".
const VERSION = new URL(import.meta.url).searchParams.get("v") ?? "dev";
function versionLink() {
  return VERSION === "dev" ? `<span>Version: local</span>`
    : `<a href="https://github.com/itumi/oksjonikeskus/commit/${esc(VERSION)}" target="_blank" rel="noopener">Version ${esc(VERSION.slice(0, 7))}</a>`;
}

async function loadStatus() {
  const { data } = await db.rpc("ok_status");
  if (!data) return;
  const parts = [
    data.last_sweep_at ? `Site checked ${ago(data.last_sweep_at)}` : "Waiting for the first site check",
    ...(data.listed != null ? [`${Number(data.listed).toLocaleString("et-EE")} listings`] : []),
    `${Number(data.open).toLocaleString("et-EE")} open for registration or bidding`,
  ];
  if (data.jobs_left > 0) parts.push(`Collecting price history: ${Number(data.jobs_left).toLocaleString("et-EE")} pages to read`);
  $("#statusbar").innerHTML = parts.map((p) => `<span>${esc(p)}</span>`).join("") +
    (data.errors > 0 ? `<span class="warn">${data.errors} errors in the last check</span>` : "") + versionLink();
}

// ------------------------------------------------------------------ wiring

function showView(name) {
  $$(".tabs button").forEach((b) => b.classList.toggle("active", b.dataset.view === name));
  $$(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${name}`));
  if (name === "favorites") renderFavorites();
  if (name === "changes") refreshChanges();
}

document.addEventListener("click", (e) => {
  const t = e.target;
  const viewLink = t.closest("[data-view]");
  if (viewLink) { e.preventDefault(); showView(viewLink.dataset.view); return; }
  const star = t.closest(".star");
  if (star) { e.stopPropagation(); toggleFavorite(star.dataset.key); return; }
  if (t.closest("[data-signin]")) { openSignIn(); return; }
  const step = t.closest("[data-step]");
  if (step) { showShot(gallery.i + Number(step.dataset.step)); return; }
  const shot = t.closest("[data-shot]");
  if (shot) { showShot(Number(shot.dataset.shot)); return; }
  if (t.closest("[data-close]") || t.id === "scrim") { closeDrawer(); $("#filters").classList.remove("open"); return; }
  const sortBtn = t.closest(".list-head [data-sort]");
  if (sortBtn) {
    const cur = $("#f-sort").value;
    $("#f-sort").value = sortBtn.dataset.sort === "cheap" && cur === "cheap" ? "dear" : sortBtn.dataset.sort;
    loadResults(true);
    return;
  }
  const cat = t.closest("#f-cat [data-cat]");
  if (cat) {
    const c = cat.dataset.cat;
    if (state.hiddenCats.has(c)) state.hiddenCats.delete(c); else state.hiddenCats.add(c);
    cat.setAttribute("aria-pressed", !state.hiddenCats.has(c));
    store("hiddenCats", [...state.hiddenCats]);
    loadResults(true);
    return;
  }
  const lay = t.closest("[data-layout]");
  if (lay) {
    setLayout(lay.dataset.layout);
    loadResults(true);
    if ($("#view-favorites").classList.contains("active")) renderFavorites();
    return;
  }
  const item = t.closest(".card, .row-item, .feed li, .map-pop, .map-pop-row");
  if (item?.dataset.key) openItem(item.dataset.key);
});

document.addEventListener("keydown", (e) => {
  const open = $("#drawer").classList.contains("open");
  if (e.key === "Escape") { closeDrawer(); setFiltersOpen(false); if (!$("#auth").hidden) { state.followAfterSignIn = null; closeSignIn(); } }
  if (open && gallery.images?.length > 1 && (e.key === "ArrowRight" || e.key === "ArrowLeft") && e.target.tagName !== "INPUT") {
    showShot(gallery.i + (e.key === "ArrowRight" ? 1 : -1));
  }
  if (e.key === "Enter" && e.target.dataset?.key && e.target.matches(".card, .row-item")) openItem(e.target.dataset.key);
  if (e.key === "/" && !["INPUT", "SELECT", "TEXTAREA"].includes(e.target.tagName)) { e.preventDefault(); $("#f-q").focus(); }
});

$("#filters").addEventListener("change", (e) => {
  const box = e.target.closest("#f-kinds input");
  if (!box) return;
  if (box.checked) state.kinds.add(box.value); else state.kinds.delete(box.value);
});

let debounce;
const onFilter = () => { clearTimeout(debounce); debounce = setTimeout(() => loadResults(true), 280); };
$("#filters").addEventListener("input", onFilter);
$("#f-q").addEventListener("input", onFilter);
$("#f-sort").addEventListener("change", () => loadResults(true));
$("#f-q").addEventListener("keydown", (e) => { if (e.key === "Enter") showView("browse"); });
$("#reset-filters").addEventListener("click", () => {
  $("#f-q").value = "";
  $$("#f-status input").forEach((i) => (i.checked = DEFAULT_STATUS.includes(i.value)));
  ["#f-county", "#f-min", "#f-max"].forEach((s) => ($(s).value = ""));
  $$("#f-drop input, #f-rounds input").forEach((i) => (i.checked = i.value === ""));
  state.hiddenCats.clear();
  store("hiddenCats", []);
  state.kinds.clear();
  $$("#f-kinds input").forEach((i) => (i.checked = false));
  $$("#f-cat button").forEach((b) => b.setAttribute("aria-pressed", "true"));
  $("#f-sort").value = "new";
  loadResults(true);
});
// Phone filter panel: opens over the page; closes from ×, the button, the backdrop or Esc.
function setFiltersOpen(open) {
  $("#filters").classList.toggle("open", open);
  $("#filters-scrim").hidden = !open;
  document.body.classList.toggle("filters-open", open);
}
$("#toggle-filters").addEventListener("click", () => setFiltersOpen(!$("#filters").classList.contains("open")));
["#close-filters", "#filters-done", "#filters-scrim"].forEach((s) => $(s).addEventListener("click", () => setFiltersOpen(false)));
$("#more-btn").addEventListener("click", () => loadResults(false));

$("#f-county").insertAdjacentHTML("beforeend", COUNTIES.map((c) => `<option value="${c}">${c} maakond</option>`).join(""));
restoreFilters();
initAuth();
