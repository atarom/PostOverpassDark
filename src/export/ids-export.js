import { loadStylesheet, downloadBlob } from "../core/utils.js";
import { formatJosmIds } from "./osm-identifiers.js";
const createNode = (tag, properties) => Object.assign(document.createElement(tag), properties);
const TYPES = ["node", "way", "rel"];
const NAMES = { node: "node", way: "way", rel: "relation" };
const PRESETS = [
  ["markdown", "Markdown OSM"],
  ["ids", "IDs por tipo"],
  ["overpass", "Overpass QL"],
  ["urls", "URLs OSM"],
  ["history", "Historial OSM"],
  ["josm", "JOSM"],
  ["json", "JSON"],
  ["csv", "CSV"],
  ["html", "HTML"]
];
const LINK_PRESETS = new Set(["markdown", "urls", "history", "html"]);
const EXTENSIONS = { markdown: "md", ids: "txt", overpass: "txt", urls: "txt", history: "txt", josm: "txt", json: "json", csv: "csv", html: "html" };
const STORE = "pod-ids-export-v1";
const MAX_SAMPLE = 60;
const MAX_CHARS = 12000;
const defaults = { preset: "markdown", domain: "www.openstreetmap.org", node: true, way: true, rel: true };
const optionsFromStorage = () => {
  try {
    const stored = JSON.parse(localStorage.getItem(STORE) || "null");
    if (!stored || typeof stored !== "object") return { ...defaults };
    return {
      preset: PRESETS.some(([key]) => key === stored.preset) ? stored.preset : defaults.preset,
      domain: ["www.openstreetmap.org", "osm.org"].includes(stored.domain) ? stored.domain : defaults.domain,
      node: typeof stored.node === "boolean" ? stored.node : true,
      way: typeof stored.way === "boolean" ? stored.way : true,
      rel: typeof stored.rel === "boolean" ? stored.rel : true
    };
  } catch { return { ...defaults }; }
};
const formatIds = (groups, preset, domain = "www.openstreetmap.org") => {
  const present = TYPES.filter((type) => groups[type]?.length);
  if (!present.length) return "";
  const url = (type, id) => `https://${domain}/${NAMES[type]}/${id}`;
  if (preset === "ids") return present.map((type) => `${NAMES[type]}:\n${groups[type].join(",")}`).join("\n");
  if (preset === "overpass") return `(\n${present.map((type) => `${type}(id:${groups[type].join(",")});`).join("\n")}\n);`;
  if (preset === "josm") return formatJosmIds(groups).join(",");
  if (preset === "json") return `{${present.map((type) => `${JSON.stringify(NAMES[type])}:[${groups[type].join(",")}]`).join(",")}}`;
  const lines = (render) => present.flatMap((type) => groups[type].map((id) => render(type, id))).join("\n");
  if (preset === "csv") return `type,id\n${lines((type, id) => `${NAMES[type]},${id}`)}`;
  if (preset === "markdown") return lines((type, id) => `[${NAMES[type]}/${id}](${url(type, id)})`);
  if (preset === "urls") return lines(url);
  if (preset === "history") return lines((type, id) => `${url(type, id)}/history`);
  if (preset === "html") return lines((type, id) => `<a href="${url(type, id)}">${NAMES[type]}/${id}</a>`);
  throw Error("Preset de IDs no reconocido");
};
export const createIdsExporter = ({ getIds }) => {
  loadStylesheet(new URL("./ids-export.css", import.meta.url).href);
  const button = createNode("button", { type: "button", id: "exportIdsBtn", className: "action-button pod-ids-button", textContent: "IDs", title: "Exportar identificadores OSM" });
  button.setAttribute("aria-label", "Exportar identificadores OSM");
  button.disabled = true;
  const tools = document.getElementById("josmTools");
  if (tools) tools.after(button);
  const dialog = createNode("dialog", { className: "pod-ids-dialog" });
  dialog.setAttribute("aria-labelledby", "podIdsTitle");
  const head = createNode("div", { className: "pod-ids-head" });
  const title = createNode("h2", { id: "podIdsTitle", textContent: "Exportar IDs" });
  const close = createNode("button", { type: "button", className: "pod-ids-close", textContent: "×", title: "Cerrar" });
  close.setAttribute("aria-label", "Cerrar");
  head.append(title, close);
  const fields = createNode("div", { className: "pod-ids-fields" });
  const makeSelect = (labelText, choices) => {
    const label = createNode("label", { textContent: labelText });
    const select = document.createElement("select");
    for (const [value, name] of choices) {
      const option = createNode("option", { value: value, textContent: name });
      select.append(option);
    }
    label.append(select);
    return { label, select };
  };
  const preset = makeSelect("Preset", PRESETS);
  fields.append(preset.label);
  const types = createNode("fieldset", { className: "pod-ids-types" });
  const legend = createNode("legend", { textContent: "Tipos OSM" });
  types.append(legend);
  const checkboxes = {};
  for (const [type, labelText] of [["node", "Nodos"], ["way", "Vías"], ["rel", "Relaciones"]]) {
    const label = document.createElement("label");
    const checkbox = createNode("input", { type: "checkbox" });
    label.append(checkbox, document.createTextNode(labelText));
    types.append(label);
    checkboxes[type] = checkbox;
  }
  const domain = makeSelect("Dominio para los enlaces", [["www.openstreetmap.org", "www.openstreetmap.org"], ["osm.org", "osm.org"]]);
  domain.label.classList.add("pod-ids-domain");
  const controls = createNode("div", { className: "pod-ids-controls" });
  controls.append(fields, types, domain.label);
  const resultHead = createNode("div", { className: "pod-ids-result-head" });
  const caption = createNode("label", { textContent: "Vista previa", htmlFor: "podIdsPreview" });
  const count = createNode("span", { className: "pod-ids-count" });
  resultHead.append(caption, count);
  const preview = createNode("textarea", { id: "podIdsPreview", rows: 4, readOnly: true, spellcheck: false, wrap: "off" });
  const note = createNode("div", { className: "pod-ids-note" });
  const footer = createNode("div", { className: "pod-ids-footer" });
  const message = createNode("div", { className: "pod-ids-message" });
  message.setAttribute("role", "status");
  message.setAttribute("aria-live", "polite");
  const actions = createNode("div", { className: "pod-ids-actions" });
  const makeButton = (text, primary = false) => {
    const element = createNode("button", { type: "button", textContent: text });
    if (primary) element.className = "pri";
    actions.append(element);
    return element;
  };
  const copy = makeButton("Copiar", true);
  const download = makeButton("Descargar");
  const dismiss = makeButton("Cerrar");
  footer.append(message, actions);
  dialog.append(head, controls, resultHead, preview, note, footer);
  document.body.append(dialog);
  const saved = optionsFromStorage();
  preset.select.value = saved.preset;
  domain.select.value = saved.domain;
  for (const type of TYPES) checkboxes[type].checked = saved[type];
  let hasData = false;
  let cache = null;
  let busy = false;
  let revision = 0;
  const notify = (text, error = false) => { message.textContent = text; message.classList.toggle("err", error); };
  const current = () => ({ preset: preset.select.value, domain: domain.select.value, ...Object.fromEntries(TYPES.map((type) => [type, checkboxes[type].checked])) });
  const persist = () => { try { localStorage.setItem(STORE, JSON.stringify(current())); } catch {} };
  const syncButtons = () => { copy.disabled = download.disabled = busy || !cache?.count; };
  const refresh = () => {
    if (!dialog.open) return;
    revision++;
    notify("");
    domain.label.hidden = !LINK_PRESETS.has(preset.select.value);
    const options = current();
    const selected = getIds();
    const groups = Object.fromEntries(TYPES.map((type) => [type, options[type] ? selected.groups[type] : []]));
    cache = { groups, count: TYPES.reduce((sum, type) => sum + groups[type].length, 0), omitted: selected.omitted };
    const sample = Object.fromEntries(TYPES.map((type) => [type, cache.groups[type].slice(0, MAX_SAMPLE)]));
    const shortened = TYPES.some((type) => cache.groups[type].length > MAX_SAMPLE);
    const sampleText = formatIds(sample, options.preset, options.domain);
    preview.value = sampleText.slice(0, MAX_CHARS);
    if (!cache.count) preview.value = "No hay identificadores OSM para esta selección.";
    preview.rows = Math.max(4, Math.min(16, preview.value.split("\n").length + 1));
    note.textContent = shortened || sampleText.length > MAX_CHARS ? "Vista previa limitada. Copiar y Descargar incluyen todos los IDs." : "";
    count.textContent = `${cache.count.toLocaleString("es-ES")} IDs${cache.omitted ? ` · ${cache.omitted.toLocaleString("es-ES")} sin identificador válido` : ""}`;
    syncButtons();
  };
  const open = () => { if (!hasData) return; dialog.showModal(); refresh(); };
  const finish = () => { busy = false; syncButtons(); };
  const getBlob = (clipboard = false) => new Blob([formatIds(cache.groups, preset.select.value, domain.select.value)], { type: clipboard ? "text/plain" : "text/plain;charset=utf-8" });
  const copyAll = async () => {
    if (!cache?.count || busy) return;
    busy = true;
    syncButtons();
    const job = revision;
    try {
      if (!navigator.clipboard?.write && !navigator.clipboard?.writeText) throw Error("Portapapeles no disponible");
      if (navigator.clipboard.write && typeof ClipboardItem !== "undefined") await navigator.clipboard.write([new ClipboardItem({ "text/plain": getBlob(true) })]);
      else await navigator.clipboard.writeText(await getBlob().text());
      if (job === revision) notify(`${cache.count.toLocaleString("es-ES")} IDs copiados.`);
    } catch (error) { if (job === revision) notify(`No se pudieron copiar los IDs: ${error.message || String(error)}`, true); }
    finally { finish(); }
  };
  const downloadAll = () => {
    if (!cache?.count || busy) return;
    busy = true;
    syncButtons();
    try {
      const blob = getBlob();
      downloadBlob(blob, `postoverpassdark-ids-${preset.select.value}.${EXTENSIONS[preset.select.value]}`, 1500);
      notify(`${cache.count.toLocaleString("es-ES")} IDs preparados para descargar.`);
    } catch (error) { notify(`No se pudo generar el archivo: ${error.message || String(error)}`, true); }
    finally { finish(); }
  };
  button.addEventListener("click", open);
  close.addEventListener("click", () => dialog.close());
  dismiss.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => { cache = null; preview.value = ""; note.textContent = ""; notify(""); });
  for (const element of [preset.select, domain.select, ...Object.values(checkboxes)]) element.addEventListener("change", () => { persist(); refresh(); });
  copy.addEventListener("click", () => void copyAll());
  download.addEventListener("click", downloadAll);
  return {
    setData: (loaded) => { hasData = Boolean(loaded); button.disabled = !hasData; if (!hasData && dialog.open) dialog.close(); },
    refresh
  };
};
