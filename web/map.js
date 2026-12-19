// Map layout: real estate as dots on Maa-amet's map or aerial photo.
// Leaflet is loaded the first time the map is opened.
const LEAFLET = "https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist";
const TILES = "https://tiles.maaamet.ee/tm/tms/1.0.0";
const PHONE = matchMedia("(max-width: 760px)").matches;
const ATTR = '&copy; <a href="https://www.maaruum.ee" target="_blank" rel="noopener">Maa- ja Ruumiamet</a>';
const ESTONIA = [[57.5, 21.7], [59.75, 28.3]];

let L, map, dots, fitted = false;

async function load() {
  if (L) return;
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = `${LEAFLET}/leaflet.css`;
  document.head.append(css);
  L = await import(`${LEAFLET}/leaflet-src.esm.js`);
}

function create(el) {
  map = L.map(el, { preferCanvas: true, zoomSnap: 0.5, minZoom: 6, maxZoom: 19 }).fitBounds(ESTONIA);
  const tile = (layer, ext, className = "") => L.tileLayer(`${TILES}/${layer}@GMC/{z}/{x}/{y}.${ext}`,
    { tms: true, maxNativeZoom: 18, maxZoom: 19, attribution: ATTR, className });
  const bases = {
    // The map tiles are recoloured by CSS in the dark theme (Maa-amet has no dark set).
    "Map": tile("kaart", "png", "tiles-map"),
    "Aerial photo": L.layerGroup([tile("foto", "jpg"), tile("hybriid", "png")]),
  };
  const saved = localStorage.getItem("ok.mapBase");
  (bases[saved] ?? bases.Map).addTo(map);
  // On phones the base switch folds into a button so it doesn't cover the map.
  L.control.layers(bases, null, { collapsed: PHONE, position: "topright" }).addTo(map);
  map.on("baselayerchange", (e) => localStorage.setItem("ok.mapBase", e.name));
  dots = L.layerGroup().addTo(map);
}

/**
 * items: rows with lat, lon, geo, status, least important first.
 * style(it) -> {color, fill}; popup(items at one spot, most important first) -> HTML.
 */
export async function showMap(el, items, { style, popup, legend }) {
  await load();
  if (!map) {
    create(el);
    if (legend) {
      const box = L.control({ position: "bottomleft" });
      box.onAdd = () => {
        const d = L.DomUtil.create("details", "map-legend");
        const saved = localStorage.getItem("ok.mapLegend");
        d.open = saved ? saved === "open" : !PHONE;
        d.innerHTML = legend;
        d.addEventListener("toggle", () => localStorage.setItem("ok.mapLegend", d.open ? "open" : "closed"));
        L.DomEvent.disableClickPropagation(d);
        return d;
      };
      box.addTo(map);
    }
  }
  map.invalidateSize();
  dots.clearLayers();
  // Listings at the same spot (flats in one building share a parcel) become
  // one dot with a list. Groups are drawn in the caller's order, approximate
  // ones first, so exact positions and the dots that matter most sit on top.
  const groups = new Map();
  items.forEach((it, i) => {
    const k = `${it.lat.toFixed(5)},${it.lon.toFixed(5)}`;
    const g = groups.get(k) ?? groups.set(k, []).get(k);
    g.push(it);
    g.rank = i; // position of its most important listing
  });
  const list = [...groups.values()].sort((a, b) => (b[0].geo === "area") - (a[0].geo === "area") || a.rank - b.rank);
  for (const g of list) {
    const top = g[g.length - 1];
    const s = style(top);
    const approx = top.geo === "area";
    L.circleMarker([top.lat, top.lon], {
      radius: (approx ? 7 : 6) + Math.min(5, Math.log2(g.length) * 1.6),
      color: s.color,
      weight: g.length > 1 ? 2.5 : 1.5,
      dashArray: approx ? "3 3" : null,
      fillColor: s.fill,
      fillOpacity: approx ? 0.15 : 0.85,
    }).bindPopup(() => popup([...g].reverse()), { maxWidth: 300, minWidth: 240 }).addTo(dots);
  }
  if (!fitted && items.length) {
    map.fitBounds(L.latLngBounds(items.map((it) => [it.lat, it.lon])).pad(0.05), { maxZoom: 14 });
    fitted = true;
  }
}

export function resize() {
  map?.invalidateSize();
}

export function closePopup() {
  map?.closePopup();
}
