import { encodeIdLists } from './ids-codec.js';
import { encodeContextIds } from './context-ids.js';
import { encodeText } from './context-text.js';
self.onmessage = async ({ data }) => {
  try {
    const packed = encodeIdLists(data.data, data.query, data.engine);
    let best;
    if (packed) {
      try {
        best = encodeContextIds(packed);
        const hybrid = await encodeText(best, 6, best.length);
        if (hybrid) best = hybrid;
      } catch (error) { if (!best && data.data.length > 16 * 1024 * 1024) throw error; }
    }
    try {
      const bytes = await encodeText(data.data, 5, best?.length);
      if (bytes) best = bytes;
    } catch (error) { if (!best) throw error; }
    self.postMessage({ bytes: best }, [best.buffer]);
  } catch (error) {
    self.postMessage({ error: error?.message || 'No se pudo comprimir con POD-Context' });
  }
};
