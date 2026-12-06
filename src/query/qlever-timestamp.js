import { QLEVER_ENDPOINT } from "../core/servers.js";
const DAY_MS = 86400000;
const CACHE_MS = 300000;
const RETRY_MS = 30000;
const formatDate = new Intl.DateTimeFormat("es-ES", { timeZone: "UTC", year: "numeric", month: "2-digit", day: "2-digit" });
let cached = null;
let expiresAt = 0;
let pending = null;
const parseQLeverTimestamp = (data) => {
  const match = typeof data?.["name-index"] === "string" && data["name-index"].match(/\bplanet-(\d{2})(\d{2})(\d{2})\.osm\.pbf\b/);
  if (!match) return null;
  const date = `20${match[1]}-${match[2]}-${match[3]}`;
  const time = Date.parse(date + "T00:00:00Z");
  return Number.isFinite(time) && time <= Date.now() && new Date(time).toISOString().slice(0, 10) === date ? time : null;
};
export const getQLeverTimestamp = (fetcher = fetch) => {
  if (Date.now() < expiresAt) return Promise.resolve(cached);
  if (pending) return pending;
  pending = Promise.resolve().then(async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    let timestamp = null;
    try {
      const url = new URL(QLEVER_ENDPOINT);
      url.searchParams.set("cmd", "stats");
      const response = await fetcher(url.href, { headers: { Accept: "application/json" }, cache: "no-store", signal: controller.signal });
      if (response.ok) timestamp = parseQLeverTimestamp(await response.json());
    } catch { timestamp = null; }
    finally { clearTimeout(timeout); }
    cached = timestamp;
    expiresAt = Date.now() + (timestamp === null ? RETRY_MS : CACHE_MS);
    return timestamp;
  }).finally(() => { pending = null; });
  return pending;
};
export const describeQLeverTimestamp = (timestamp, now = Date.now()) => {
  const days = Math.max(0, Math.floor((now - timestamp) / DAY_MS));
  const age = `${days} ${days === 1 ? "día" : "días"}`;
  const color = days <= 7 ? "#8ad6a3" : days <= 14 ? "#e4d27b" : days <= 30 ? "#f2ad71" : "#ed9986";
  return { text: `Planet OSM: ${formatDate.format(timestamp)} · Antigüedad aprox.: ${age}`, color };
};
