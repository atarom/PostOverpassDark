import { processResponse } from "./response.js";
const BATCH_SIZE = 1024;
let features = null;
let offset = 0;
const sendBatch = () => {
  const end = Math.min(offset + BATCH_SIZE, features.length);
  const batch = features.slice(offset, end);
  features.fill(null, offset, end);
  offset = end;
  const done = offset === features.length;
  postMessage({ type: "batch", features: batch, done });
  if (done) features = null;
};
self.onmessage = async ({ data }) => {
  try {
    if (data.type === "next") { sendBatch(); return; }
    let ol;
    if (data.engine === "qlever" && !data.textOnly) {
      try {
        const [{ default: WKT }, { default: GeoJSON }] = await Promise.all([
          import("https://cdn.jsdelivr.net/npm/ol@10.11.0/format/WKT.js/+esm"),
          import("https://cdn.jsdelivr.net/npm/ol@10.11.0/format/GeoJSON.js/+esm")
        ]);
        ol = { format: { WKT, GeoJSON } };
      } catch { postMessage({ type: "unavailable" }); return; }
    }
    const { raw, ...result } = processResponse(data.response, data.engine, data.query, data.textOnly, data.centersOnly, ol);
    features = result.geo?.features || null;
    const total = features?.length || 0;
    if (features) result.geo.features = [];
    offset = 0;
    postMessage({ type: "result", result, total }, result.qleverRows ? [result.qleverRows.buffer] : []);
  } catch (error) {
    if (error instanceof ReferenceError && /(?:DOMParser|document|window|Element|XMLSerializer|Node|Document) is not defined/.test(error.message)) { postMessage({ type: "unavailable" }); return; }
    const overpass = error.overpass;
    postMessage({ type: "error", message: error.message || String(error), overpass: overpass ? { status: overpass.status, title: overpass.title, detail: overpass.detail } : null });
  }
};
postMessage({ type: "ready" });
