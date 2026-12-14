import { encodeIdLists } from "./ids-codec.js";
import { encodeContextIds } from "./context-ids.js";
import { encodeText } from "./context-text.js";
import { encodeContextHeader } from "./context-dictionaries.js";
import { encodeQleverIds } from "./qlever-ids.js";
self.onmessage = async ({ data }) => {
  try {
    let best;
    const consider = async candidate => {
      if (!candidate) return;
      if (!best || candidate.length < best.length) best = candidate;
      const hybrid = await encodeText(candidate, data.engine, 6, best.length);
      if (hybrid) best = hybrid;
    };
    try {
      const packed = encodeIdLists(data.data, data.query, data.engine);
      if (packed) await consider(encodeContextIds(packed));
    } catch {}
    if (data.engine === "qlever") {
      try { await consider(encodeQleverIds(data.data, data.query)); } catch {}
    }
    try {
      const bytes = await encodeText(data.data, data.engine, 5, best?.length, data.query);
      if (bytes) best = bytes;
    } catch (error) { if (!best) throw error; }
    if (!best) throw Error("No se pudo comprimir con POD-Context");
    best[0] = encodeContextHeader(data.engine, best[0]);
    self.postMessage({ bytes: best }, [best.buffer]);
  } catch (error) {
    self.postMessage({ error: error?.message || "No se pudo comprimir con POD-Context" });
  }
};
