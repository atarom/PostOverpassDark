import { $, bindResize, bindResizeKeys } from "../core/utils.js";
export const createLayout = ({ map, ol, storage, onTab }) => {
  const sidebarStoreKey = "postoverpassdark:sidebar-width";
  const app = document.querySelector(".app");
  const splitter = $("sidebarResize");
  const sidebar = app.querySelector(".side");
  sidebar.id = "podSidebar";
  const sidebarToggle = document.createElement("button");
  sidebarToggle.type = "button";
  sidebarToggle.className = "pod-sidebar-toggle";
  sidebarToggle.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M9.5 4.5v15m6-10-3 2.5 3 2.5"/></svg>';
  sidebarToggle.setAttribute("aria-controls", "podSidebar");
  const sidebarControl = document.createElement("div");
  sidebarControl.className = "ol-unselectable ol-control pod-sidebar-control";
  sidebarControl.append(sidebarToggle);
  map.addControl(new ol.control.Control({ element: sidebarControl }));
  const setSidebarVisible = (visible) => {
    app.classList.toggle("pod-sidebar-hidden", !visible);
    sidebarToggle.setAttribute("aria-expanded", String(visible));
    const label = visible ? "Ocultar columna lateral" : "Mostrar columna lateral";
    sidebarToggle.setAttribute("aria-label", label);
    sidebarToggle.title = label;
    requestAnimationFrame(() => map.updateSize());
  };
  sidebarToggle.onclick = () => setSidebarVisible(app.classList.contains("pod-sidebar-hidden"));
  setSidebarVisible(true);
  const savedWidth = Number(storage.getItem(sidebarStoreKey));
  let desiredWidth = Number.isFinite(savedWidth) && savedWidth >= 320 ? savedWidth : 430;
  const widthLimits = () => ({ min: 320, max: Math.max(320, innerWidth - 340) });
  const setRange = (node, min, max, value) => {
    for (const [name, number] of [["min", min], ["max", max], ["now", value]]) node.setAttribute(`aria-value${name}`, String(number));
  };
  const applyWidth = () => {
    const { min, max } = widthLimits();
    const width = Math.max(min, Math.min(max, Math.round(desiredWidth)));
    document.documentElement.style.setProperty("--sidebar-width", `${width}px`);
    setRange(splitter, min, max, width);
    map.updateSize();
  };
  const saveWidth = () => storage.setItem(sidebarStoreKey, String(Math.round(desiredWidth)));
  const moveSidebar = (width) => { desiredWidth = width; applyWidth(); };
  const saveSidebar = () => { desiredWidth = Number(splitter.getAttribute("aria-valuenow")); saveWidth(); };
  bindResize(splitter, { owner: app, activeClass: "is-resizing", enabled: () => innerWidth > 850, start: () => (event) => moveSidebar(event.clientX - app.getBoundingClientRect().left), save: saveSidebar });
  bindResizeKeys(splitter, { bounds: widthLimits, move: moveSidebar, save: saveSidebar });
  splitter.addEventListener("dblclick", () => {
    desiredWidth = 430;
    applyWidth();
    saveWidth();
  });
  applyWidth();
  const panelResize = $("panelResize");
  const side = document.querySelector(".side");
  const headerPanel = document.querySelector(".pan");
  const tabStrip = document.querySelector(".tabs");
  const statusPanel = $("statusPanel");
  const panelDefaults = { status: 64, data: 250, analysis: 390 };
  const panelStoreKey = "postoverpassdark:panel-heights";
  let panelHeights;
  try {
    const saved = JSON.parse(storage.getItem(panelStoreKey) || "{}");
    panelHeights = Object.fromEntries(Object.entries(panelDefaults).map(([name, height]) => [name, Number.isFinite(saved?.[name]) && saved[name] >= (name === "status" ? 64 : 80) ? saved[name] : height]));
  } catch {
    panelHeights = { ...panelDefaults };
  }
  let activePanel = "status";
  const mobilePanels = () => matchMedia("(max-width: 850px)").matches;
  const panelBounds = () => {
    const minEditor = mobilePanels() ? (innerHeight <= 600 ? 92 : 102) : 32 + Math.min(120, Math.max(60, Math.round(side.clientHeight * 0.22)));
    const available = Math.floor(side.clientHeight - headerPanel.offsetHeight - tabStrip.offsetHeight - panelResize.offsetHeight - minEditor);
    const minimum = activePanel === "status" ? 64 : 80;
    const max = Math.max(0, available);
    return { min: Math.min(minimum, max), max };
  };
  const syncPanelRange = () => {
    if (mobilePanels()) return;
    const { min, max } = panelBounds();
    const height = activePanel === "status" && statusPanel.classList.contains("on") ? statusPanel.offsetHeight : Math.round(Math.max(min, Math.min(max, panelHeights[activePanel])));
    setRange(panelResize, min, max, height);
    panelResize.setAttribute("aria-valuetext", `${height} píxeles: ${activePanel === "analysis" ? "Análisis" : activePanel === "data" ? "Datos" : "Estado"}`);
  };
  const syncPanelHeight = () => {
    const { min, max } = panelBounds();
    side.style.setProperty("--status-alert-limit", `${Math.max(0, Math.min(max, Math.floor(side.clientHeight * 0.4)))}px`);
    if (mobilePanels()) {
      side.style.removeProperty("--panel-height");
      panelResize.tabIndex = -1;
      return;
    }
    panelResize.tabIndex = 0;
    const height = Math.round(Math.max(min, Math.min(max, panelHeights[activePanel])));
    side.style.setProperty("--panel-height", `${height}px`);
    syncPanelRange();
  };
  const savePanelHeight = () => storage.setItem(panelStoreKey, JSON.stringify(panelHeights));
  const movePanel = (height) => {
    const { min, max } = panelBounds();
    panelHeights[activePanel] = Math.round(Math.max(min, Math.min(max, height)));
    syncPanelHeight();
  };
  bindResize(panelResize, { owner: side, activeClass: "is-panel-resizing", enabled: () => !mobilePanels(), start: () => (event) => movePanel(side.getBoundingClientRect().bottom - tabStrip.offsetHeight - event.clientY - panelResize.offsetHeight / 2), save: savePanelHeight });
  bindResizeKeys(panelResize, { bounds: panelBounds, move: movePanel, save: savePanelHeight, vertical: true, enabled: () => !mobilePanels() });
  panelResize.addEventListener("dblclick", () => {
    if (mobilePanels()) return;
    panelHeights[activePanel] = panelDefaults[activePanel];
    syncPanelHeight();
    savePanelHeight();
  });
  const showTab = (name) => {
    activePanel = name;
    onTab(name);
    syncPanelHeight();
  };
  syncPanelHeight();
  new ResizeObserver(syncPanelHeight).observe(headerPanel);
  new ResizeObserver(() => { syncPanelHeight(); map.updateSize(); }).observe(side);
  new ResizeObserver(() => { if (activePanel === "status") syncPanelRange(); }).observe(statusPanel);
  const tabNames = ["status", "data", "analysis"];
  tabNames.forEach((name) => {
    $(`${name}TabBtn`).onclick = () => showTab(name);
    $(`${name}TabBtn`).onkeydown = (event) => {
      if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
      event.preventDefault();
      const offset = event.key === "ArrowRight" ? 1 : -1;
      const next = tabNames[(tabNames.indexOf(name) + offset + tabNames.length) % tabNames.length];
      showTab(next);
      $(`${next}TabBtn`).focus();
    };
  });
  addEventListener("resize", () => { applyWidth(); syncPanelHeight(); });
  return { showTab };
};
