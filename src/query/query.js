import { searchAreaFilter } from "./simple-query.js";
import { polygonQL, polygonSQL } from "../map/query-polygon.js";
import { bboxBounds, visibleBBox, normalizeBBox, bboxRanges, roundCoordinate as coord } from "../map/query-bbox.js";
import { isQLeverTable, prepareQLever, resolveQLeverAreas } from "./qlever.js";
const variableDefinitions = /\{\{\s*([A-Za-z_][\w-]*)\s*=\s*([^{}]+?)\s*\}\}/g;
const variableDefinitionAt = new RegExp(variableDefinitions.source,"y");
const variableReferences = /\{\{\s*([A-Za-z_][\w-]*)\s*\}\}/g;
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
    if (char === "{" && next === "{") {
      variableDefinitionAt.lastIndex = i;
      if (variableDefinitionAt.test(input)) { i = variableDefinitionAt.lastIndex; continue; }
    }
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
const expandPostpassVariables = (input,strict = false) => {
  if (input.search(variableDefinitions) < 0) return input;
  const vars = new Map();
  const parts = postpassSegments(input);
  for (const part of parts) {
    if (!part.code) continue;
    part.text = part.text.replace(variableDefinitions,(_,key,value) => {
      if (/^(?:bbox|polygon)$/i.test(key)) {
        if (strict) throw Error("Nombre de variable reservado: " + key);
      } else vars.set(key,value.trim());
      return "";
    });
  }
  return parts.map((part) => !part.code && /^(?:--|\/\*)/.test(part.text) ? part.text : part.text.replace(variableReferences,(match,key) => vars.has(key) ? vars.get(key) : match)).join("");
};
const splitPostpassBBox = (input,mask,box) => {
  const array = `ARRAY[${bboxRanges(box).map(([west, east]) => `ST_MakeEnvelope(${west},${box.south},${east},${box.north},4326)`).join(",")}]`;
  let output = "", offset = 0;
  const invalid = () => Error("BBox cruza el antimeridiano: usa la expresión geom && {{bbox}} con la columna de geometría a la izquierda");
  for (const match of mask.matchAll(/\{\{\s*bbox\s*\}\}/gi)) {
    const start = match.index, end = start+match[0].length;
    const prefix = mask.slice(0,start).match(/(?<![+\-*\/<>=~!@#%^&|`?])&&(\s*(?:\(\s*)*)$/);
    if (!prefix) throw invalid();
    const count = (prefix[1].match(/\(/g) || []).length;
    const closing = mask.slice(end).match(new RegExp(`^(?:\\s*\\)){${count}}`));
    if (!closing || /^\s*::/.test(mask.slice(end+closing[0].length))) throw invalid();
    if (count) {
      const at = prefix.index+2+prefix[1].indexOf("(");
      output += input.slice(offset,at)+" ANY "+input.slice(at,start)+array;
    } else output += input.slice(offset,start)+` ANY (${array})`;
    offset = end;
  }
  return output+input.slice(offset);
};
const spatialValue = (token,engine,bounds,polygon,preserveBBox) => {
  if (/^\{\{\s*polygon\s*\}\}$/i.test(token)) {
    if (!polygon) throw Error("Dibuja un polígono de consulta");
    return engine === "overpass" ? polygonQL(polygon) : polygonSQL(polygon);
  }
  if (preserveBBox) return token;
  const box = normalizeBBox(bounds);
  return [box.south,box.left,box.north,bboxRanges(box).at(-1)[1]].join(",");
};
const stripComments = (text) => text.replace(/"(?:\\[\s\S]|[^"\\])*(?:"|\\?$)|'(?:\\[\s\S]|[^'\\])*(?:'|\\?$)|\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/g, (part) => part.startsWith("/") ? part.replace(/[^\n]/g, "") : part).replace(/^[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
export const freezeSpatial = (input,engine,bounds,polygon = null,preserveBBox = false,world = false) => {
  const area = () => searchAreaFilter(engine,bounds,polygon,world);
  if (engine === "qlever") return prepareQLever(input,()=>bounds,()=>polygon,preserveBBox,area);
  const replace = (token) => {
    if (/^\{\{\s*pod:searchArea\s*\}\}$/i.test(token.trim())) {
      const filter = area();
      return filter ? token.slice(0,token.indexOf("{{")) + filter : "";
    }
    return spatialValue(token,engine,bounds,polygon,preserveBBox);
  };
  if (engine === "postpass") {
    let parts = postpassSegments(input);
    let bbox = null;
    if (parts.some((part)=>part.code && /\{\{\s*bbox\s*\}\}/i.test(part.text))) {
      const box = normalizeBBox(bounds);
      if (box.right > 180) {
        const mask = parts.map((part)=>part.code ? part.text : /^(?:--|\/\*)/.test(part.text) ? part.text.replace(/[^\r\n]/g," ") : part.text.replace(/[\s\S]/g,"\0")).join("");
        parts = postpassSegments(splitPostpassBBox(input,mask,box));
      } else if (!preserveBBox || box.full) bbox = `ST_SetSRID(ST_MakeBox2D(ST_MakePoint(${box.left},${box.south}),ST_MakePoint(${box.right},${box.north})),4326)`;
    }
    return parts.map((part)=>part.code ? part.text.replace(/(?:\n[ \t]*)?\{\{\s*pod:searchArea\s*\}\}|\{\{\s*(?:bbox|polygon)\s*\}\}/gi,(token)=>/^\{\{\s*bbox\s*\}\}$/i.test(token) ? bbox ?? token : replace(token)) : part.text).join("");
  }
  return input.replace(/"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\/\/[^\n]*|\/\*[\s\S]*?\*\/|(?:\n[ \t]*)?\{\{\s*pod:searchArea\s*\}\}|\{\{\s*(?:bbox|polygon)\s*\}\}/gi,(token)=>token.trimStart().startsWith("{{") ? replace(token) : token);
};
export const isTextOnlyQuery = (input, engine) => engine === "qlever" ? isQLeverTable(input) : engine === "postpass" && postpassSegments(expandPostpassVariables(input)).some((part) => part.code && /\{\{\s*data\s*:\s*sql\s*,[^{}]*\bgeojson\s*=\s*false\b[^{}]*\}\}/i.test(part.text));
export const createQueryPreparer = ({ map, ol, storage, areaStoreKey, log, getCustomBBox = () => null, getPolygon = () => null, isWorld = () => false }) => {
  let areaCache = Object.create(null);
  try {
    const saved = JSON.parse(storage.getItem(areaStoreKey) || "{}");
    if (saved && typeof saved === "object" && !Array.isArray(saved)) areaCache = Object.assign(Object.create(null), saved);
  } catch {}
  let lastNominatim = -Infinity;
  const validId = (id) => Number.isSafeInteger(id) && id > 0 && id <= Number.MAX_SAFE_INTEGER - 3600000000;
  const waitNominatim = (ms, signal) => new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal?.removeEventListener("abort", abort); resolve(); }, ms);
    signal?.addEventListener("abort", abort, { once: true });
  });
  let outlineCache = null;
  const requestNominatim = async (endpoint, params, input, signal) => {
    while (Date.now() - lastNominatim < 1000) await waitNominatim(1000 - (Date.now() - lastNominatim), signal);
    signal?.throwIfAborted();
    try {
      lastNominatim = Date.now();
      const timeout = AbortSignal.timeout(20000);
      const response = await fetch(`https://nominatim.openstreetmap.org/${endpoint}?${params}`, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
      if (!response.ok) throw Error(`HTTP ${response.status}`);
      const list = await response.json();
      if (!Array.isArray(list)) throw Error("Formato de respuesta no válido");
      signal?.throwIfAborted();
      return list;
    } catch (error) {
      signal?.throwIfAborted();
      throw Error(`Respuesta inválida de Nominatim para: ${input} (${error.message || error})`);
    }
  };
  const outlineParams = { polygon_geojson: "1", polygon_threshold: "0.0001" };
  const rememberOutline = (id, item) => {
    const geometry = item?.geojson;
    outlineCache = { id, geometry: geometry?.type === "Polygon" || geometry?.type === "MultiPolygon" ? geometry : null };
    return outlineCache;
  };
  const outlineForId = async (id, input, signal, report) => {
    if (outlineCache?.id === id) return outlineCache;
    try {
      const params = new URLSearchParams({ format: "jsonv2", osm_ids: `R${id}`, ...outlineParams });
      const list = await requestNominatim("lookup", params, input, signal);
      return rememberOutline(id, list.find((entry) => entry?.osm_type === "relation" && Number(entry.osm_id) === id));
    } catch (error) {
      signal?.throwIfAborted();
      report("No se pudo obtener el contorno: " + (error.message || error));
      return { id, geometry: null };
    }
  };
  const resolveRelation = async (name, signal, report, includeOutline) => {
    signal?.throwIfAborted();
    const input = name.trim();
    if (!input) throw Error("Escribe una zona geográfica");
    const direct = input.match(/^(?:(?:relation\s*[/\s:]\s*|R\s*))?(\d+)$/i);
    if (direct) {
      const id = Number(direct[1]);
      if (!validId(id)) throw Error("ID de relación OSM no válido: " + input);
      report("Relación OSM por ID: " + id);
      return includeOutline ? outlineForId(id, input, signal, report) : { id };
    }
    const key = input.toLocaleLowerCase();
    const cached = areaCache[key];
    if (Number.isSafeInteger(cached) && validId(cached - 3600000000)) {
      report("geocodeArea desde caché: " + input);
      const id = cached - 3600000000;
      return includeOutline ? outlineForId(id, input, signal, report) : { id };
    }
    report("Resolviendo geocodeArea: " + input);
    const params = new URLSearchParams({ format: includeOutline ? "jsonv2" : "json", limit: "10", q: input, ...(includeOutline ? outlineParams : {}) });
    const list = await requestNominatim("search", params, input, signal);
    const item = list.find((entry) => entry?.osm_type === "relation" && validId(Number(entry.osm_id)));
    if (!item) throw Error("Sin relación OSM utilizable como geocodeArea: " + input);
    const id = Number(item.osm_id);
    areaCache[key] = 3600000000 + id;
    try { storage.setItem(areaStoreKey, JSON.stringify(areaCache)); } catch {}
    report("Área resuelta: " + (item.display_name || input));
    return includeOutline ? rememberOutline(id, item) : { id };
  };
  const relationId = async (name, signal, report = log) => (await resolveRelation(name, signal, report, false)).id;
  const relationArea = (name, signal, report = log) => resolveRelation(name, signal, report, true);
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
  const mapBounds = () => bboxBounds(getCustomBBox() ?? visibleBBox(map,ol));
  const prepOverpass = async (input, signal) => {
    const vars = new Map();
    let text = stripComments(input).replace(variableDefinitions, (_, key, value) => (vars.set(key, value.trim()), "")).replace(/\{\{style:[\s\S]*?\}\}/gi, "").replace(/\{\{date:([^}]+)\}\}/gi, (_, spec) => turboDate(spec)).replace(variableReferences, (match, key) => vars.has(key) ? vars.get(key) : match);
    const bounds = mapBounds();
    const center = ol.proj.toLonLat(map.getView().getCenter());
    text = freezeSpatial(text,"overpass",bounds,getPolygon(),false,isWorld()).replaceAll("{{center}}", `${coord(center[1])},${coord(center[0])}`).replaceAll("{{zoom}}", String(map.getView().getZoom()));
    for (const match of [...text.matchAll(/\{\{\s*geocodeArea\s*:\s*([^{}]+?)\s*\}\}/gi)]) text = text.replace(match[0], `area(${3600000000 + await relationId(match[1], signal)})`);
    return stripComments(text);
  };
  const prepPostpass = async (input, signal) => {
    const bounds = mapBounds();
    const parts = postpassSegments(freezeSpatial(expandPostpassVariables(input,true),"postpass",bounds,getPolygon(),false,isWorld()));
    for (const part of parts) {
      if (!part.code) continue;
      part.text = part.text.replace(/\{\{\s*data\s*:\s*sql(?:,[^{}]*)?\}\}\s*/gi, "");
      for (const match of [...part.text.matchAll(/\{\{\s*geocodeArea\s*:\s*([^{}]+?)\s*\}\}/gi)]) part.text = part.text.replace(match[0], String(await relationId(match[1], signal)));
    }
    return parts.map((part) => part.text).join("").trim();
  };
  return { relationId, relationArea, prep: (text, signal, engine) => engine === "qlever" ? resolveQLeverAreas(freezeSpatial(text,"qlever",mapBounds(),getPolygon(),false,isWorld()), relationId, signal) : engine === "postpass" ? prepPostpass(text, signal) : prepOverpass(text, signal) };
};
