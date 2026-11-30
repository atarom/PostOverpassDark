const CACHE_KEY = "postoverpassdark:simple-areas";
const CACHE_TTL = 7 * 86400000;
const validArea = (area) => Boolean(area && ["relation", "way"].includes(area.type) && Number.isSafeInteger(area.id) && area.id > 0 && area.id <= Number.MAX_SAFE_INTEGER - 3600000000 && typeof area.label === "string");
const wait = (ms, signal) => new Promise((resolve, reject) => {
  signal?.throwIfAborted();
  const abort = () => { clearTimeout(timer); reject(signal.reason); };
  const timer = setTimeout(() => { signal?.removeEventListener("abort", abort); resolve(); }, ms);
  signal?.addEventListener("abort", abort, { once: true });
});
export const createSimpleAreaInput = ({ parent, onActivate, onChange }) => {
  const input = document.createElement("input");
  input.id = "simpleArea";
  input.type = "text";
  input.placeholder = "Zona (Nominatim)";
  input.setAttribute("aria-label", "Zona geográfica de búsqueda mediante Nominatim (opcional)");
  input.title = "Zona geográfica opcional. Si está vacía, se utiliza la zona actual del mapa.";
  input.autocomplete = "off";
  input.spellcheck = false;
  parent.append(input);
  for (const event of ["pointerdown", "focusin"]) input.addEventListener(event, onActivate);
  input.addEventListener("input", onChange);
  return input;
};
export const createSimpleAreaResolver = ({ storage }) => {
  let cache = Object.create(null);
  try {
    const saved = JSON.parse(storage.getItem(CACHE_KEY) || "{}");
    if (saved && typeof saved === "object" && !Array.isArray(saved)) cache = Object.assign(Object.create(null), saved);
  } catch {}
  let lastRequest = 0;
  return async (name, signal, log = () => {}) => {
    const key = name.trim().replace(/\s+/g, " ").toLocaleLowerCase();
    if (!key) throw Error("Escribe una zona geográfica");
    signal?.throwIfAborted();
    const cached = cache[key];
    if (validArea(cached) && Number.isFinite(cached.time) && Date.now() >= cached.time && Date.now() - cached.time < CACHE_TTL) {
      log("Zona desde caché: " + cached.label);
      return cached;
    }
    log("Resolviendo zona en Nominatim: " + name);
    while (Date.now() - lastRequest < 1000) await wait(1000 - (Date.now() - lastRequest), signal);
    signal?.throwIfAborted();
    const params = new URLSearchParams({ format: "jsonv2", limit: "10", polygon_geojson: "1", polygon_threshold: "0.001", q: name.trim() });
    let list;
    try {
      lastRequest = Date.now();
      const timeout = AbortSignal.timeout(20000);
      const response = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
      if (!response.ok) throw Error(`HTTP ${response.status}`);
      list = await response.json();
      if (!Array.isArray(list)) throw Error("Formato de respuesta no válido");
    } catch (error) {
      signal?.throwIfAborted();
      throw Error(`No se pudo resolver la zona en Nominatim: ${name} (${error.message || error})`);
    }
    signal?.throwIfAborted();
    const item = list.find((entry) => entry && ["Polygon", "MultiPolygon"].includes(entry.geojson?.type) && validArea({ type: entry.osm_type, id: Number(entry.osm_id), label: entry.display_name || name }));
    if (!item) throw Error("Nominatim no encontró una zona con límites OSM utilizables: " + name);
    const area = { type: item.osm_type, id: Number(item.osm_id), label: item.display_name || name, time: Date.now() };
    cache[key] = area;
    for (const old of Object.keys(cache)) if (!validArea(cache[old]) || !Number.isFinite(cache[old].time) || Date.now() - cache[old].time >= CACHE_TTL) delete cache[old];
    const ordered = Object.keys(cache).sort((a, b) => cache[b].time - cache[a].time);
    for (const old of ordered.slice(100)) delete cache[old];
    try { storage.setItem(CACHE_KEY, JSON.stringify(cache)); } catch {}
    log(`Zona resuelta: ${area.label} · ${area.type}/${area.id}`);
    return area;
  };
};
export const applySimpleArea = (template, engine, area) => {
  if (!validArea(area)) throw Error("Zona OSM no válida");
  const marker = "{{pod:searchArea}}";
  const at = template.lastIndexOf(marker);
  if (at < 0) throw Error("La consulta simple no contiene filtro espacial");
  const replace = (value) => template.slice(0, at) + value + template.slice(at + marker.length);
  if (engine === "overpass") {
    const query = replace("(area.podArea)");
    const header = query.indexOf(";\n") + 2;
    if (header < 2) throw Error("Cabecera Overpass no válida");
    const select = area.type === "relation" ? `area(${3600000000 + area.id})->.podArea;` : `way(${area.id});\nmap_to_area->.podArea;`;
    return query.slice(0, header) + select + "\n" + query.slice(header);
  }
  if (engine === "postpass") return replace(`AND EXISTS (SELECT 1 FROM postpass_polygon AS pod_area WHERE pod_area.osm_type = '${area.type === "relation" ? "R" : "W"}' AND pod_area.osm_id = ${area.id} AND ST_Intersects(postpass_pointlinepolygon.geom,pod_area.geom))`);
  if (engine === "qlever") return replace(`<https://www.openstreetmap.org/${area.type}/${area.id}> geo:hasGeometry/geo:asWKT ?podArea .\n  FILTER(geof:sfIntersects(?geom,?podArea))`);
  throw Error("Motor de consultas no disponible");
};
