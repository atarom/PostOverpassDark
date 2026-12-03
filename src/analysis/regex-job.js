const BATCH_SIZE = 1024;
const IDLE_TIMEOUT = 5000;
export const runRegex = ({ sources, insensitive, length, readValue, signal, onProgress }) => new Promise((resolve, reject) => {
  if (signal.aborted) { reject(signal.reason); return; }
  let worker;
  try { worker = new Worker(new URL("./regex-worker.js", import.meta.url)); }
  catch { reject(Error("No se pudo iniciar el worker Regex")); return; }
  let timer;
  let settled = false;
  let position = 0;
  let valid;
  const matches = new Int32Array(length).fill(-1);
  const finish = (callback, value) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
    worker.terminate();
    callback(value);
  };
  const abort = () => finish(reject, signal.reason);
  const watch = () => {
    clearTimeout(timer);
    timer = setTimeout(() => finish(reject, Error("Regex cancelada: 5 s sin progreso")), IDLE_TIMEOUT);
  };
  const send = () => {
    if (position === length) {
      worker.postMessage({ action: "finish" });
      return;
    }
    const values = [];
    const end = Math.min(length, position + BATCH_SIZE);
    for (let i = position; i < end; i++) values.push(readValue(i));
    worker.postMessage({ action: "batch", start: position, values });
  };
  worker.onmessage = ({ data }) => {
    if (settled) return;
    watch();
    try {
      if (data.action === "error") { finish(reject, Error(data.message)); return; }
      if (data.action === "ready") {
        valid = data.valid;
        if (!valid.some(Boolean)) position = length;
        send();
      } else if (data.action === "progress") onProgress?.(data.position, length);
      else if (data.action === "batch") {
        if (data.start !== position || data.matches.length !== Math.min(BATCH_SIZE, length - position)) throw Error("Bloque Regex no válido");
        matches.set(data.matches, position);
        position += data.matches.length;
        onProgress?.(position, length);
        send();
      } else if (data.action === "done") finish(resolve, { valid, counts: data.counts, matches });
    } catch (error) { finish(reject, error); }
  };
  worker.onerror = (event) => { event.preventDefault(); finish(reject, Error("No se pudo procesar la expresión regular")); };
  worker.onmessageerror = () => finish(reject, Error("Respuesta del worker Regex no válida"));
  signal.addEventListener("abort", abort, { once: true });
  watch();
  try { worker.postMessage({ action: "init", sources, insensitive }); }
  catch (error) { finish(reject, error); }
});
