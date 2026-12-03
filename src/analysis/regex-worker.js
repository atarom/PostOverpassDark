let patterns = [];
let counts;
self.onmessage = ({ data }) => {
  try {
    if (data.action === "init") {
      patterns = data.sources.map((source) => {
        try { return new RegExp(source, data.insensitive ? "i" : ""); } catch { return null; }
      });
      counts = new Uint32Array(patterns.length);
      self.postMessage({ action: "ready", valid: patterns.map(Boolean) });
      return;
    }
    if (data.action === "finish") {
      self.postMessage({ action: "done", counts }, [counts.buffer]);
      return;
    }
    if (data.action !== "batch") throw Error("Acción Regex no válida");
    const matches = new Int32Array(data.values.length).fill(-1);
    let last = performance.now();
    for (let i = 0; i < data.values.length; i++) {
      const value = data.values[i];
      if (!value) continue;
      for (let j = 0; j < patterns.length; j++) {
        if (patterns[j]?.test(value)) {
          counts[j]++;
          if (matches[i] === -1) matches[i] = j;
        }
        if (performance.now() - last >= 200) {
          self.postMessage({ action: "progress", position: data.start + i });
          last = performance.now();
        }
      }
    }
    self.postMessage({ action: "batch", start: data.start, matches }, [matches.buffer]);
  } catch (error) {
    self.postMessage({ action: "error", message: error.message || String(error) });
  }
};
