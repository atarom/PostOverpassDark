import { loadStylesheet } from "../core/utils.js";
const displayValue = (value) => String(value || "(vacío)").replace(/[\r\n]+/g, " ");
const markdownCell = (value) => displayValue(value).replace(/\|/g, "\\|");
loadStylesheet(new URL("./copy-values.css", import.meta.url).href);
export const createCountCopier = ({ label, getContext, keys = false }) => {
  const itemName = keys ? "keys" : "valores";
  const header = document.createElement("div");
  header.className = "analysis-count-heading";
  label.replaceWith(header);
  const actions = document.createElement("div");
  actions.className = "analysis-count-actions";
  const copy = document.createElement("button");
  copy.type = "button";
  copy.textContent = "Copiar";
  copy.title = `Copiar ${keys ? "todas las keys" : "todos los valores"} con sus recuentos`;
  copy.setAttribute("aria-label", `Copiar ${itemName}`);
  copy.disabled = true;
  const format = document.createElement("select");
  format.setAttribute("aria-label", `Formato para copiar ${itemName}`);
  for (const [value, text] of [["list", "Lista"], ["markdown", "Tabla MD"]]) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = text;
    format.append(option);
  }
  actions.append(copy, format);
  header.append(label, actions);
  let rows = [];
  let timer;
  const resetFeedback = () => {
    clearTimeout(timer);
    copy.textContent = "Copiar";
    copy.removeAttribute("data-state");
    copy.setAttribute("aria-label", `Copiar ${itemName}`);
  };
  const setRows = (next) => {
    rows = next;
    copy.disabled = !rows.length;
    resetFeedback();
  };
  format.addEventListener("change", resetFeedback);
  copy.addEventListener("click", async () => {
    if (!rows.length) return;
    const { key, total, mode } = getContext();
    const kind = keys ? "keys únicas" : mode === "word" ? "palabras únicas" : "valores únicos";
    const summary = `${total.toLocaleString("es-ES")} elementos, ${rows.length.toLocaleString("es-ES")} ${kind}`;
    const title = keys ? summary : `${key} (${summary})`;
    const column = keys ? "Key" : key;
    const content = format.value === "markdown"
      ? `${title}\n\n| ${markdownCell(column)} | Cantidad |\n| --- | ---: |\n${rows.map(([value, count]) => `| ${markdownCell(value)} | ${count.toLocaleString("es-ES")} |`).join("\n")}`
      : `${title}\n${rows.map(([value, count]) => `- (${count.toLocaleString("es-ES")}) ${displayValue(value)}`).join("\n")}`;
    resetFeedback();
    try {
      await navigator.clipboard.writeText(content);
      copy.textContent = "Copiado";
      copy.dataset.state = "success";
      copy.setAttribute("aria-label", keys ? "Keys copiadas" : "Valores copiados");
    } catch {
      copy.textContent = "Error";
      copy.dataset.state = "error";
      copy.setAttribute("aria-label", `Error al copiar ${itemName}`);
    }
    timer = setTimeout(resetFeedback, 1800);
  });
  return { setRows };
};
