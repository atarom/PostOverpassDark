import osm2geojson from "https://cdn.jsdelivr.net/npm/osm2geojson-lite@3.0.0/dist/index.mjs";
import { esc } from "../core/utils.js";
import { normalizeOsmType } from "../export/osm-identifiers.js";
import { sparqlToGeoJSON } from "./qlever.js";
export const OSM_TYPES = ["node", "way", "relation"];
const postpassType = (properties) => normalizeOsmType(properties.osm_type || properties.type);
export const countOsmPairs = (elements) => {
  const count = { node: 0, way: 0, relation: 0, total: 0 };
  const seen = new Set();
  for (const [type, id] of elements) {
    if (!OSM_TYPES.includes(type) || id == null) continue;
    const key = `${type}/${id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    count[type]++;
    count.total++;
  }
  return count;
};
const count = (value) => countOsmPairs(value?.nodeType ? [...value.querySelectorAll("node,way,relation")].map((element) => [element.localName, element.getAttribute("id")]) : (Array.isArray(value?.elements) ? value.elements : Array.isArray(value) ? value : []).map(({ type, id }) => [type, id]));
export const countPostpass = (geo) => countOsmPairs((geo.features || []).map((feature) => {
  const properties = feature.properties || {};
  return [postpassType(properties), properties.osm_id ?? properties.id];
}));
const OSM_METADATA = new Set(["version", "timestamp", "changeset", "uid", "user", "center"]);
const convertOverpass = (input) => {
  const geo = osm2geojson(input, { completeFeature: true, renderTagged: false, excludeWay: true, tainted: true });
  if (geo?.type !== "FeatureCollection" || !Array.isArray(geo.features)) throw Error("No se pudo convertir la respuesta Overpass a GeoJSON");
  for (const feature of geo.features) {
    const reference = String(feature.id ?? feature.properties?.id ?? "").match(/^(node|way|relation)\/(\d+)$/);
    if (!reference) continue;
    const source = feature.properties || {};
    const tags = {};
    const meta = {};
    for (const [key, value] of Object.entries(source)) {
      if (key === "id" || key === "@relations") continue;
      if (key.startsWith("@")) { meta[key.slice(1)] = value; continue; }
      if (OSM_METADATA.has(key)) { meta[key] = value; continue; }
      tags[key] = value;
    }
    const numericId = Number(reference[2]);
    feature.properties = { type: reference[1], id: reference[1] === "node" || !Number.isSafeInteger(numericId) ? reference[2] : numericId, tags, relations: Array.isArray(source["@relations"]) ? source["@relations"] : [], meta };
  }
  return geo;
};
const hasOnlyCenters = (input) => Array.isArray(input?.elements) && input.elements.some((element) => element.center) && input.elements.every((element) => OSM_TYPES.includes(element.type) && !element.geometry && !element.nodes && !element.members && (element.type === "node" || element.center));
const convertOverpassCenters = (input) => {
  if (!Array.isArray(input?.elements)) throw Error("Respuesta Overpass sin elementos");
  const features = [];
  for (const element of input.elements) {
    const { type, id, tags = {} } = element;
    const position = type === "node" && Number.isFinite(element.lon) ? element : element.center;
    if (!OSM_TYPES.includes(type) || id == null || !Number.isFinite(position?.lon) || !Number.isFinite(position?.lat)) continue;
    features.push({ type: "Feature", id: `${type}/${id}`, geometry: { type: "Point", coordinates: [position.lon, position.lat] }, properties: { type, id: type === "node" ? String(id) : id, tags, relations: [], meta: Object.fromEntries(Object.entries(element).filter(([key]) => key !== "center" && OSM_METADATA.has(key))) } });
  }
  return { type: "FeatureCollection", features };
};
const cleanText = (value) => String(value ?? "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
const ERROR_RX = /\berror\b|parse error|static error|runtime error|timeout|time-out|timed out|out of memory|rate limit|too many requests|bad request|failed|gateway|service unavailable/i;
export const readResponseJson = (text, contentType) => {
  if (!/json/i.test(contentType) && !/^\s*[\[{]/.test(text)) return null;
  try { return { value: JSON.parse(text) }; } catch { return { invalid: true }; }
};
export const responseError = (text, contentType, status, statusText, decoded = null) => {
  const raw = String(text ?? "").trim();
  const bad = status < 200 || status >= 300;
  const jsonLike = /json/i.test(contentType) || /^\s*[\[{]/.test(raw);
  const markup = /html|xml/i.test(contentType) || /^\s*</.test(raw);
  let messages = [];
  if (jsonLike) {
    try {
      const value = decoded ? decoded.value : JSON.parse(raw);
      messages = [value?.remark, value?.error, value?.message, value?.detail].filter((entry) => typeof entry === "string" && (bad || ERROR_RX.test(entry))).map(cleanText);
    } catch {}
  } else if (markup) {
    const html = /html/i.test(contentType) || /^\s*(?:<!doctype\s+html|<html\b)/i.test(raw);
    const documentValue = new DOMParser().parseFromString(raw, html ? "text/html" : "text/xml");
    if (!documentValue.querySelector("parsererror")) {
      messages = [...documentValue.querySelectorAll("remark,p,pre")].map((entry) => cleanText(entry.textContent)).filter((entry) => ERROR_RX.test(entry));
      if (bad && !messages.length) {
        const main = cleanText(documentValue.querySelector("h1,h2,title")?.textContent);
        if (main) messages.push(main);
      }
    }
  }
  if (bad && !messages.length && !jsonLike && !markup && raw) messages = [cleanText(raw)];
  messages = [...new Set(messages.map((entry) => cleanText(entry).replace(/^error\s*:\s*/i, "").replace(/^remark\s*:\s*/i, "")).filter(Boolean))];
  return !bad && !messages.length ? null : { status, title: messages[0] || cleanText(statusText) || `Error HTTP ${status}`, detail: messages.slice(1).join("\n"), raw };
};
export const errorStatusHtml = (value, fallback) => ["<strong>Error de consulta</strong>", value?.status >= 400 ? `<strong>HTTP ${esc(value.status)}</strong>` : "", `<strong>${esc(value?.title || fallback || "Error")}</strong>`, value?.detail ? esc(value.detail).replace(/\n/g, "<br>") : ""].filter(Boolean).join("<br>");
const outputFormat = (query) => {
  const source = String(query ?? "").replace(/^(?:\s|\/\/[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)*/, "");
  const header = source.match(/^((?:\[(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\]"'])*\]\s*)+);/);
  const directives = header?.[1].match(/\[(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\]"'])*\]/g) || [];
  const format = directives.map((directive) => directive.match(/^\[\s*out\s*:\s*(xml|json|csv|custom|popup)\b/i)?.[1]).find(Boolean);
  return format?.toLowerCase() || "xml";
};
export const parseResponse = (text, contentType, engine, query, postpassTextOnly = false, decoded = null, centersOnly = false, ol = globalThis.ol) => {
  if (engine === "qlever") {
    let value;
    try {
      if (decoded?.invalid) throw Error();
      value = decoded ? decoded.value : JSON.parse(text);
    } catch { throw Error("QLever: respuesta JSON inválida."); }
    if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("QLever: respuesta JSON inválida.");
    if (value.exception || value.error || value.status === "ERROR") throw Error(`QLever: ${value.exception || value.error || value.message || "error de consulta"}`);
    if (postpassTextOnly) return { geo: null, cnt: null, raw: text, textOnly: true, format: "raw" };
    const { geo, qleverRows } = sparqlToGeoJSON(value, ol);
    return { postpass: true, geo, qleverRows, cnt: countPostpass(geo), raw: text };
  }
  const postpass = engine === "postpass";
  const format = postpass ? "json" : outputFormat(query);
  if (postpass && postpassTextOnly) return { geo: null, cnt: null, raw: text, textOnly: true, format: "raw" };
  if (!postpass && ["csv", "custom", "popup"].includes(format)) return { geo: null, cnt: null, raw: text, textOnly: true, format };
  if (postpass || /json/i.test(contentType) || /^\s*[\[{]/.test(text)) {
    let value;
    try {
      if (decoded?.invalid) throw Error("JSON inválido");
      value = decoded ? decoded.value : JSON.parse(text);
    } catch {
      throw Error("Respuesta JSON inválida" + (postpass ? " de Postpass" : ""));
    }
    if (postpass && (value?.type !== "FeatureCollection" || !Array.isArray(value.features))) throw Error("Postpass no devolvió un GeoJSON FeatureCollection");
    return { postpass, geo: postpass ? value : (centersOnly || hasOnlyCenters(value)) ? convertOverpassCenters(value) : convertOverpass(value), cnt: postpass ? countPostpass(value) : count(value), raw: text, timestamp: postpass ? value.postpass_properties?.timestamp : value.osm3s?.timestamp_osm_base };
  }
  const value = new DOMParser().parseFromString(text, "text/xml");
  if (value.querySelector("parsererror")) throw Error("Respuesta XML inválida");
  return { postpass, geo: convertOverpass(text), cnt: count(value), raw: text, timestamp: value.querySelector("osm > meta[osm_base]")?.getAttribute("osm_base") };
};
export const processResponse = (response, engine, query, textOnly, centersOnly, ol = globalThis.ol) => {
  const { text, contentType, status, statusText } = response;
  const decoded = readResponseJson(text, contentType);
  const queryError = responseError(text, contentType, status, statusText, decoded);
  if (queryError) {
    const error = Error(queryError.title);
    error.overpass = queryError;
    throw error;
  }
  return parseResponse(text, contentType, engine, query, textOnly, decoded, centersOnly, ol);
};
const WORKER_MIN_CHARS = 512 * 1024;
const processInWorker = (response, engine, query, textOnly, centersOnly, signal) => new Promise((resolve, reject) => {
  let worker;
  try { worker = new Worker(new URL("./response-worker.js", import.meta.url), { type: "module" }); }
  catch { resolve(null); return; }
  let ready = false;
  let result = null;
  let total = 0;
  let settled = false;
  const finish = (callback, value) => {
    if (settled) return;
    settled = true;
    signal?.removeEventListener("abort", abort);
    worker.terminate();
    callback(value);
  };
  const abort = () => finish(reject, signal.reason);
  const send = (data) => {
    try { worker.postMessage(data); }
    catch (error) { finish(reject, error); }
  };
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) { abort(); return; }
  worker.onerror = (event) => {
    event.preventDefault();
    if (ready) finish(reject, Error(event.message || "No se pudo procesar la respuesta"));
    else finish(resolve, null);
  };
  worker.onmessageerror = () => finish(reject, Error("No se pudo recibir la respuesta procesada"));
  worker.onmessage = ({ data }) => {
    try {
      if (data.type === "ready") {
        ready = true;
        send({ type: "process", response, engine, query, textOnly, centersOnly });
      } else if (data.type === "unavailable") finish(resolve, null);
      else if (data.type === "error") {
        const error = Error(data.message);
        if (data.overpass) error.overpass = { ...data.overpass, raw: response.text.trim() };
        finish(reject, error);
      } else if (data.type === "result") {
        result = { ...data.result, raw: response.text };
        total = data.total;
        if (!total) finish(resolve, result);
        else send({ type: "next" });
      } else if (data.type === "batch") {
        if (result.qleverRows) for (const feature of data.features) Object.setPrototypeOf(feature.properties.tags, null);
        result.geo.features.push(...data.features);
        if (data.done) {
          if (result.geo.features.length !== total) throw Error("Respuesta GeoJSON incompleta");
          finish(resolve, result);
        } else send({ type: "next" });
      }
    } catch (error) { finish(reject, error); }
  };
});
export const processResponseAsync = async (response, engine, query, textOnly, centersOnly, signal, log = () => {}) => {
  signal?.throwIfAborted();
  if (response.text.length >= WORKER_MIN_CHARS && (/json/i.test(response.contentType) || /^\s*[\[{]/.test(response.text))) {
    if (typeof Worker === "function") {
      const result = await processInWorker(response, engine, query, textOnly, centersOnly, signal);
      signal?.throwIfAborted();
      if (result) return result;
    }
    log("Procesamiento en hilo principal: worker no disponible.");
  }
  return processResponse(response, engine, query, textOnly, centersOnly);
};
