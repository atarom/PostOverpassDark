import { searchAreaFilter } from "./simple-query.js";
import { polygonQL, polygonSQL } from "../map/query-polygon.js";
import { bboxBounds } from "../map/query-bbox.js";
import { abortError } from "../core/utils.js";
import { isQLeverSelected, isQLeverTable, prepareQLever } from "./qlever.js";
const postpassSegments = (input) => {
  const parts = [];
  let start = 0;
  let i = 0;
  const add = (end, code) => {
    if (end > start) parts.push({ text: input.slice(start, end), code });
    start = end;
  };
  while (i < input.length) {
    const char = input[i];
    const next = input[i + 1];
    const dollar = char === "$" ? input.slice(i).match(/^\$(?:[A-Za-z_][A-Za-z_0-9]*)?\$/)?.[0] : null;
    const kind = char === "'" || char === '"' ? "quote" : char === "-" && next === "-" ? "line" : char === "/" && next === "*" ? "block" : dollar ? "dollar" : "";
    if (!kind) { i++; continue; }
    add(i, true);
    const begin = i;
    if (kind === "quote") {
      const escapeString = char === "'" && /[Ee]/.test(input[begin - 1] || "") && (begin < 2 || !/[\w$]/.test(input[begin - 2]));
      i++;
      while (i < input.length) {
        if (escapeString && input[i] === "\\" && i + 1 < input.length) { i += 2; continue; }
        if (input[i] === char) {
          i++;
          if (input[i] === char) { i++; continue; }
          break;
        }
        i++;
      }
    } else if (kind === "line") {
      const end = input.indexOf("\n", i + 2);
      i = end < 0 ? input.length : end;
    } else if (kind === "block") {
      let depth = 1;
      i += 2;
      while (i < input.length && depth) {
        if (input.startsWith("/*", i)) { depth++; i += 2; }
        else if (input.startsWith("*/", i)) { depth--; i += 2; }
        else i++;
      }
    } else {
      const end = input.indexOf(dollar, i + dollar.length);
      i = end < 0 ? input.length : end + dollar.length;
    }
    start = begin;
    add(i, false);
  }
  add(input.length, true);
  return parts;
};
const coord = (value) => Number(value.toFixed(7));
const spatialValue = (token,engine,bounds,polygon,preserveBBox) => {
  if (/^\{\{\s*polygon\s*\}\}$/i.test(token)) {
    if (!polygon) throw Error("Dibuja un polígono de consulta");
    return engine === "overpass" ? polygonQL(polygon) : polygonSQL(polygon);
  }
  if (preserveBBox) return token;
  const {west,south,east,north} = bounds;
  return engine === "overpass" ? [south,west,north,east].map(coord).join(",") : `ST_SetSRID(ST_MakeBox2D(ST_MakePoint(${coord(west)},${coord(south)}),ST_MakePoint(${coord(east)},${coord(north)})),4326)`;
};
const stripComments = (text) => text.replace(/"(?:\\[\s\S]|[^"\\])*(?:"|\\?$)|'(?:\\[\s\S]|[^'\\])*(?:'|\\?$)|\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/g, (part) => part.startsWith("/") ? part.replace(/[^\n]/g, "") : part).replace(/^[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
const variableDefinitions = /\{\{\s*([A-Za-z_][\w-]*)\s*=\s*([^{}]+?)\s*\}\}/g;
export const freezeSpatial = (input,engine,bounds,polygon = null,preserveBBox = false,world = false) => {
  const area = () => searchAreaFilter(engine,bounds,polygon,world);
  if (engine === "qlever") return prepareQLever(input,()=>bounds,()=>polygon,preserveBBox,area);
  const variables = engine === "overpass" ? new Set([...stripComments(input).matchAll(variableDefinitions)].map((match) => match[1])) : null;
  const replace = (token) => {
    if (/^\{\{\s*(?:pod:)?searchArea\s*\}\}$/i.test(token.trim())) {
      const name = token.trim().slice(2,-2).trim();
      if (variables?.has(name)) return token;
      const filter = area();
      return filter ? token.slice(0,token.indexOf("{{")) + filter : "";
    }
    return spatialValue(token,engine,bounds,polygon,preserveBBox);
  };
  if (engine === "postpass") return postpassSegments(input).map((part)=>part.code ? part.text.replace(/(?:\n[ \t]*)?\{\{\s*(?:pod:)?searchArea\s*\}\}|\{\{\s*(?:bbox|polygon)\s*\}\}/gi,replace) : part.text).join("");
  return input.replace(/"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\/\/[^\n]*|\/\*[\s\S]*?\*\/|(?:\n[ \t]*)?\{\{\s*(?:pod:)?searchArea\s*\}\}|\{\{\s*(?:bbox|polygon)\s*\}\}/gi,(token)=>token.trimStart().startsWith("{{") ? replace(token) : token);
};
export const isPostpassTextOnly = (input) => isQLeverSelected() ? isQLeverTable(input) : postpassSegments(input).some((part) => part.code && /\{\{\s*data\s*:\s*sql\s*,[^{}]*\bgeojson\s*=\s*false\b[^{}]*\}\}/i.test(part.text));
export const createQueryPreparer = ({ map, storage, areaStoreKey, log, getCustomBBox = () => null, getPolygon = () => null, isWorld = () => false }) => {
  let areaCache = {};
  try {
    const saved = JSON.parse(storage.getItem(areaStoreKey) || "{}");
    if (saved && typeof saved === "object" && !Array.isArray(saved)) areaCache = saved;
  } catch {}
  let lastNominatim = 0;
  const waitNominatim = (signal) => {
    const ms = Math.max(0, 1000 - (Date.now() - lastNominatim));
    if (!ms) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const id = setTimeout(resolve, ms);
      signal?.addEventListener("abort", () => {
        clearTimeout(id);
        reject(signal.reason || abortError("Proceso cancelado"));
      }, { once: true });
    });
  };
  const areaId = async (name, signal) => {
    const key = name.trim().toLocaleLowerCase();
    if (Number.isSafeInteger(areaCache[key]) && areaCache[key] > 3600000000) {
      log("geocodeArea desde caché: " + name);
      return +areaCache[key];
    }
    log("Resolviendo geocodeArea: " + name);
    await waitNominatim(signal);
    let list;
    try {
      lastNominatim = Date.now();
      const response = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=10&q=${encodeURIComponent(name)}`, { signal });
      if (!response.ok) throw Error();
      list = await response.json();
    } catch (error) {
      if (error.name === "AbortError") throw error;
      throw Error("Respuesta inválida de Nominatim para: " + name);
    }
    const item = Array.isArray(list) && list.find((entry) => entry.osm_type === "relation" && Number.isSafeInteger(Number(entry.osm_id)) && Number(entry.osm_id) > 0);
    if (!item) throw Error("Sin relación OSM utilizable como geocodeArea: " + name);
    const id = 3600000000 + Number(item.osm_id);
    areaCache[key] = id;
    storage.setItem(areaStoreKey, JSON.stringify(areaCache));
    log("Área resuelta: " + (item.display_name || name));
    return id;
  };
  const relationId = async (name, signal) => {
    const input = name.trim();
    const direct = input.match(/^(?:(?:relation\s*[/\s:]\s*|R\s*))?(\d+)$/i);
    if (direct) {
      const id = Number(direct[1]);
      if (!Number.isSafeInteger(id) || id < 1) throw Error("ID de relación OSM no válido: " + input);
      log("Relación OSM por ID: " + id);
      return id;
    }
    const id = await areaId(input, signal) - 3600000000;
    if (!Number.isSafeInteger(id) || id < 1) throw Error("ID de relación OSM no válido para: " + input);
    return id;
  };
  const turboDate = (spec) => {
    const match = String(spec).trim().toLowerCase().replace(/\s+/g, "").match(/^(\d+)(seconds?|minutes?|hours?|days?|weeks?|months?|years?)$/);
    if (!match) throw Error("Fecha relativa no válida: " + spec);
    const date = new Date();
    const amount = +match[1];
    const unit = match[2].replace(/s$/, "");
    const day = date.getUTCDate();
    if (unit === "month" || unit === "year") {
      date.setUTCDate(1);
      unit === "month" ? date.setUTCMonth(date.getUTCMonth() - amount) : date.setUTCFullYear(date.getUTCFullYear() - amount);
      date.setUTCDate(Math.min(day, new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate()));
    } else {
      date.setTime(date.getTime() - amount * { second: 1e3, minute: 6e4, hour: 36e5, day: 864e5, week: 6048e5 }[unit]);
    }
    return date.toISOString().replace(/\.\d{3}Z$/, "Z");
  };
  const mapBounds = () => {
    const custom = getCustomBBox();
    if (custom) return bboxBounds(custom);
    const extent = map.getView().calculateExtent(map.getSize() || [1024, 768]);
    const [west, south] = window.ol.proj.toLonLat([extent[0], extent[1]]);
    const [east, north] = window.ol.proj.toLonLat([extent[2], extent[3]]);
    return { west, south, east, north };
  };
  const qleverBounds = () => {
    const custom = getCustomBBox();
    if (custom) return bboxBounds(custom);
    const view = map.getView();
    const extent = view.calculateExtent(map.getSize() || [1024, 768]);
    const [west, south] = window.ol.proj.transform([extent[0], extent[1]], view.getProjection(), "EPSG:4326");
    const [east, north] = window.ol.proj.transform([extent[2], extent[3]], view.getProjection(), "EPSG:4326");
    return { west, south, east, north };
  };
  const prepOverpass = async (input, signal) => {
    const vars = new Map();
    let text = stripComments(input).replace(variableDefinitions, (_, key, value) => (vars.set(key, value.trim()), "")).replace(/\{\{style:[\s\S]*?\}\}/gi, "").replace(/\{\{date:([^}]+)\}\}/gi, (_, spec) => turboDate(spec)).replace(/\{\{\s*([A-Za-z_][\w-]*)\s*\}\}/g, (match, key) => vars.has(key) ? vars.get(key) : match);
    const bounds = mapBounds();
    const center = window.ol.proj.toLonLat(map.getView().getCenter());
    text = freezeSpatial(text,"overpass",bounds,getPolygon(),false,isWorld()).replaceAll("{{center}}", `${coord(center[1])},${coord(center[0])}`).replaceAll("{{zoom}}", String(map.getView().getZoom()));
    for (const match of [...text.matchAll(/\{\{\s*geocodeArea\s*:\s*([^{}]+?)\s*\}\}/gi)]) text = text.replace(match[0], `area(${3600000000 + await relationId(match[1], signal)})`);
    return stripComments(text);
  };
  const prepPostpass = async (input, signal) => {
    const bounds = mapBounds();
    const parts = postpassSegments(freezeSpatial(input,"postpass",bounds,getPolygon(),false,isWorld()));
    for (const part of parts) {
      if (!part.code) continue;
      part.text = part.text.replace(/\{\{\s*data\s*:\s*sql(?:,[^{}]*)?\}\}\s*/gi, "");
      for (const match of [...part.text.matchAll(/\{\{\s*geocodeArea\s*:\s*([^{}]+?)\s*\}\}/gi)]) part.text = part.text.replace(match[0], String(await relationId(match[1], signal)));
    }
    return parts.map((part) => part.text).join("").trim();
  };
  return { prep: (text, signal, engine) => engine === "postpass" && isQLeverSelected() ? Promise.resolve(freezeSpatial(text,"qlever",qleverBounds(),getPolygon(),false,isWorld())) : engine === "postpass" ? prepPostpass(text, signal) : prepOverpass(text, signal) };
};
