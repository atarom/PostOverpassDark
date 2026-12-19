import { $, loadStylesheet } from "../core/utils.js";
import { createDataViewer } from "./data-viewer.js";
import { QLEVER_ENDPOINT } from "../core/servers.js";
import { getQLeverTimestamp, describeQLeverTimestamp } from "../query/qlever-timestamp.js";
const createNode = (tag, properties) => Object.assign(document.createElement(tag), properties);
export const createUI = ({ map, status, dataOutput, dataView, overlay, overlayLog, copyButton }) => {
  const data = { query: "", raw: "" };
  let overlayTimer;
  let previousFocus = null;
  let geoData = null;
  let originalGeoJSON = false;
  let qleverAgeTimer;
  loadStylesheet(new URL("./status-panel.css", import.meta.url).href);
  const statusPanel = $("statusPanel");
  const statusTab = $("statusTabBtn");
  const operationNode = $("statusOperation");
  let operationSource = null;
  const hasAlert = () => status.matches(".err, .warn") || operationNode.matches(".err, .warn");
  const scrollStatus = () => { statusPanel.scrollTop = hasAlert() ? 0 : statusPanel.scrollHeight; };
  const clearNotice = () => {
    delete statusTab.dataset.operation;
    statusTab.removeAttribute("aria-label");
    statusTab.removeAttribute("title");
  };
  const clearOperation = () => {
    const wasAlert = hasAlert();
    operationSource = null;
    operationNode.hidden = true;
    operationNode.textContent = "";
    operationNode.className = "status-operation";
    if (wasAlert) statusPanel.scrollTop = 0;
    clearNotice();
  };
  const operation = (source) => (text, error = false, pending = false) => {
    if (!text) {
      if (operationSource === source) clearOperation();
      return;
    }
    operationSource = source;
    const kind = error ? "err" : pending ? "pending" : "ok";
    operationNode.className = `status-operation ${kind}`;
    operationNode.hidden = false;
    operationNode.textContent = `${source}: ${text}`;
    if (statusPanel.classList.contains("on")) {
      scrollStatus();
      clearNotice();
    } else {
      statusTab.dataset.operation = kind;
      statusTab.setAttribute("aria-label", `Estado: ${error ? "error" : pending ? "operación en curso" : "nuevo mensaje"}`);
      statusTab.title = operationNode.textContent;
    }
  };
  const viewer = createDataViewer({ data, dataView, dataOutput, copyButton, getGeo: () => geoData, geoText: () => originalGeoJSON ? data.raw : null, feedback: operation("Datos") });
  const log = (message) => {
    overlayLog.textContent += message + "\n";
    overlayLog.scrollTop = overlayLog.scrollHeight;
  };
  const overlayClose = () => {
    const wasOpen = !overlay.hidden;
    clearTimeout(overlayTimer);
    overlayTimer = 0;
    overlay.hidden = true;
    if (wasOpen && previousFocus?.isConnected) previousFocus.focus();
    previousFocus = null;
  };
  const overlayOpen = (message) => {
    clearTimeout(overlayTimer);
    overlayTimer = 0;
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    overlayLog.textContent = "";
    overlay.hidden = false;
    if (message) log(message);
    requestAnimationFrame(() => $("ovX").focus());
  };
  const overlayDone = () => overlayTimer = setTimeout(overlayClose, 1200);
  const formatResultStatus = (html) => {
    const lines = html.split(/<br\s*\/?\s*>/i);
    const headline = lines[0]?.match(/^<strong>([^<>]+)<\/strong>$/);
    if (!headline || !/^(?:[\d.,]+ elementos OSM|[\d.,]+ resultados Postpass|Consulta válida sin resultados)$/.test(headline[1])) return null;
    const stats = new Map();
    for (const item of lines.slice(1).flatMap((line) => line.split(/\s+·\s+/))) {
      const match = item.match(/^(Nodos|Vías|Relaciones|Elementos OSM|GeoJSON|Tiempo|Antigüedad OSM): (.+)$/);
      if (!match || stats.has(match[1])) return null;
      stats.set(match[1], match[2]);
    }
    if (!stats.has("GeoJSON") || !stats.has("Tiempo")) return null;
    const result = createNode("div", { className: "pod-status-result" });
    const head = createNode("div", { className: "pod-status-head" });
    const total = createNode("strong", { className: "pod-status-total" });
    total.textContent = headline[1];
    const duration = createNode("span", { className: "pod-status-duration" });
    duration.textContent = stats.get("Tiempo");
    head.append(total, duration);
    const details = createNode("div", { className: "pod-status-details" });
    const addStat = (label, value, isGeo = false) => {
      const entry = document.createElement("span");
      entry.className = "pod-status-stat" + (isGeo ? " pod-status-geo" : "") + (Number(value.replace(/\./g, "")) === 0 ? " pod-status-zero" : "");
      const number = createNode("strong", { textContent: value });
      entry.append(number, " " + label);
      details.append(entry);
    };
    for (const label of ["Nodos", "Vías", "Relaciones", "Elementos OSM"]) if (stats.has(label)) addStat(label, stats.get(label));
    addStat("GeoJSON", stats.get("GeoJSON"), true);
    result.append(head, details);
    if (stats.has("Antigüedad OSM")) {
      const age = createNode("div", { className: "pod-status-details" });
      age.textContent = `Antigüedad de los datos OSM: ${stats.get("Antigüedad OSM")}`;
      result.append(age);
    }
    return result;
  };
  const showQLeverAge = (parent) => {
    const age = createNode("div", { className: "pod-status-details", textContent: "Fecha del planet OSM: consultando…" });
    parent.append(age);
    void getQLeverTimestamp().then((timestamp) => {
      if (!status.contains(age)) return;
      if (timestamp === null) {
        age.textContent = "Fecha del planet OSM: no disponible";
        return;
      }
      const refresh = () => {
        if (!status.contains(age)) return;
        const info = describeQLeverTimestamp(timestamp);
        age.textContent = info.text;
        age.style.color = info.color;
        qleverAgeTimer = setTimeout(refresh, 86400000 - Date.now() % 86400000 + 35);
      };
      refresh();
    });
  };
  const setStatus = (html, cls = "", qleverTable = false) => {
    clearTimeout(qleverAgeTimer);
    status.className = "status " + cls;
    const result = cls === "ok" ? formatResultStatus(html) : null;
    if (result) {
      status.classList.add("pod-status-structured");
      status.replaceChildren(result);
    } else status.innerHTML = html;
    const qleverGeo = result && geoData?.qlever_properties?.endpoint === QLEVER_ENDPOINT;
    if (cls === "ok" && (qleverGeo || qleverTable)) showQLeverAge(result || status);
    statusPanel.scrollTop = 0;
  };
  const show = () => viewer.show();
  const setResultData = (result, query = data.query) => {
    geoData = result.geo;
    originalGeoJSON = Boolean(result.postpass && geoData && !result.qleverRows);
    data.query = query;
    data.raw = result.raw;
    viewer.reset();
    viewer.show();
  };
  const tab = (name) => {
    for (const item of ["status", "data", "analysis"]) {
      const on = item === name;
      const button = $(`${item}TabBtn`);
      button.classList.toggle("on", on);
      button.setAttribute("aria-selected", on);
      button.tabIndex = on ? 0 : -1;
      $(`${item}Panel`).classList.toggle("on", on);
    }
    if (name === "status" && (statusTab.dataset.operation || hasAlert())) {
      scrollStatus();
      clearNotice();
    }
    if (name === "data") show();
    requestAnimationFrame(() => map.updateSize());
  };
  const copy = () => viewer.copy();
  return { log, overlayClose, overlayOpen, overlayDone, setStatus, show, selectDataView: viewer.selectMode, setResultData, tab, copy, operation, clearOperation };
};
