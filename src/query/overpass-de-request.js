import { QLEVER_ENDPOINT, DEFAULT_ENDPOINT } from "../core/servers.js";
import { requestQLever } from "./qlever.js";
const KEY = "postoverpassdark:overpass-api.de";
const CACHE_MS = 300000;
const MIN_INTERVAL_MS = 3000;
const BACKOFF_MS = 30000;
const MAX_CACHE_ENTRIES = 4;
const MAX_CACHE_CHARS = 2000000;
const readResponse = async (response) => ({ status: response.status, statusText: response.statusText, contentType: response.headers.get("content-type") || "", text: await response.text() });
export const createOverpassRequester = (storage, ol) => {
  const cache = new Map();
  let localLastRequest = 0, localBlockedUntil = 0;
  const read = async (url, body, signal) => {
    if (url === QLEVER_ENDPOINT) return requestQLever(url, body, signal, fetch, ol);
    const options = { method: "POST", body, signal, cache: "no-store" };
    if (url !== DEFAULT_ENDPOINT) return readResponse(await fetch(url, options));
    const query = body.get("data");
    const now = Date.now();
    const cached = cache.get(query);
    if (cached && now - cached.at < CACHE_MS) return { ...cached.response, cached: true };
    if (cached) cache.delete(query);
    const blockedUntil = Math.max(localBlockedUntil, Number(storage.getItem(KEY + ":blocked-until")) || 0);
    if (blockedUntil > now) throw Error(`Overpass: espera ${Math.ceil((blockedUntil - now) / 1000)} s tras un error HTTP 429/406.`);
    const lastRequest = Math.max(localLastRequest, Number(storage.getItem(KEY + ":last-request")) || 0);
    if (lastRequest + MIN_INTERVAL_MS > now) throw Error(`Overpass: espera ${Math.ceil((lastRequest + MIN_INTERVAL_MS - now) / 1000)} s antes de otra consulta.`);
    localLastRequest = now;
    storage.setItem(KEY + ":last-request", String(now));
    const referrer = location.protocol === "https:" ? new URL(".", location.href).href : "about:client";
    const response = await fetch(url, { ...options, referrer, referrerPolicy: "strict-origin-when-cross-origin" });
    if (response.status === 429 || response.status === 406) {
      localBlockedUntil = Date.now() + BACKOFF_MS;
      storage.setItem(KEY + ":blocked-until", String(localBlockedUntil));
    }
    return readResponse(response);
  };
  const remember = (url, body, response) => {
    if (url !== DEFAULT_ENDPOINT || response.cached || response.text.length > MAX_CACHE_CHARS) return;
    const query = body.get("data");
    if (!query) return;
    cache.delete(query);
    cache.set(query, { at: Date.now(), response });
    if (cache.size > MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value);
  };
  return { read, remember, clearCache: () => cache.clear() };
};
