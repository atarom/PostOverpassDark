const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const $ = (id) => document.getElementById(id);
export const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ESC[char]);
const json = (value) => JSON.stringify(value, null, 2);
export const val = (value) => {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") {
    if (!Array.isArray(value) && Object.keys(value).length === 2 && Object.hasOwn(value, "lat") && Object.hasOwn(value, "lon")) return `${value.lat},${value.lon}`;
    return json(value);
  }
  return String(value ?? "");
};
export const abortError = (message) => new DOMException(message, "AbortError");
export const DEFAULT_HEAT = Object.freeze({ intensity: 1, radius: 1, opacity: 0.88, weight: 1, palette: "default" });
export const bindResize = (node, { owner, activeClass, enabled, start, save }) => {
  let pointer = null;
  let move;
  node.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || pointer !== null || !enabled()) return;
    event.preventDefault();
    move = start(event);
    pointer = event.pointerId;
    node.setPointerCapture(pointer);
    owner.classList.add(activeClass);
  });
  node.addEventListener("pointermove", (event) => { if (event.pointerId === pointer) move(event); });
  const finish = (event) => {
    if (event.pointerId !== pointer) return;
    pointer = null;
    move = null;
    owner.classList.remove(activeClass);
    save();
    if (node.hasPointerCapture(event.pointerId)) node.releasePointerCapture(event.pointerId);
  };
  for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) node.addEventListener(name, finish);
};
export const bindResizeKeys = (node, { bounds, move, save, vertical = false, enabled = () => true, current = () => Number(node.getAttribute("aria-valuenow")) }) => {
  node.addEventListener("keydown", (event) => {
    if (!enabled()) return;
    const step = event.shiftKey ? 60 : 24;
    const { min, max } = bounds();
    if (event.key === (vertical ? "ArrowDown" : "ArrowLeft")) move(current() - step);
    else if (event.key === (vertical ? "ArrowUp" : "ArrowRight")) move(current() + step);
    else if (event.key === "Home") move(min);
    else if (event.key === "End") move(max);
    else return;
    event.preventDefault();
    save();
  });
};
export const loadStylesheet = (url) => {
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = url;
  document.head.append(link);
};
export const downloadBlob = (blob, filename, delay) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.style.display = "none";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), delay);
};
