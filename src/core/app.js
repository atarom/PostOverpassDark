import { bboxBounds, visibleBBox } from "../map/query-bbox.js";
import { loadDependencies } from "./deps.js";
import { createQueryCooldown } from "./query-cooldown.js";
import { storage } from "./storage.js";
import { createOverpassRequester } from "../query/overpass-de-request.js";
import { createSimpleEditor, buildSimpleQuery, buildSimpleTemplate } from "../query/simple-query.js";
import { createSimpleAreaInput, createSimpleAreaResolver, applySimpleArea } from "../query/simple-area.js";
import { QLEVER_ENDPOINT } from "./servers.js";
import { createEditor } from "../query/editor.js";
import { createQueryPreparer, isPostpassTextOnly, freezeSpatial } from "../query/query.js";
import { readResponseJson, parseResponse, responseError, errorStatusHtml, updateOriginalPostpassGeoJSON, OSM_TYPES } from "../query/response.js";
import { purgeResponseBatch } from "../query/purge-batch.js";
import { createMapController } from "../map/map.js";
import { createUI } from "../ui/ui.js";
import { createAnalysis, featureTags, matchesTagValue, countTagValues } from "../analysis/analysis.js";
import { createResultsList } from "../ui/results-list.js";
import { createJosmExporter } from "../export/josm-export.js";
import { createIdsToPod } from "../export/ids-to-pod.js";
import { collectOsmIds, getIdentifier } from "../export/osm-identifiers.js";
import { encodeShare, encodeShareDetailed, encodeShareDeflateIds, encodeShareBrotli, decodeShare, sharedFragment, createShareComparison } from "../share/share.js";
import { $, esc, abortError, bindResize, bindResizeKeys, loadStylesheet } from "./utils.js";
import { OVERPASS_PRESETS } from "../query/presets-overpass.js";
import { POSTPASS_PRESETS } from "../query/presets-postpass.js";
loadStylesheet(new URL("../ui/config-panel.css", import.meta.url).href);
loadStylesheet(new URL("../query/simple-area.css", import.meta.url).href);
const STORE = { endpoint: "postoverpassdark:endpoint", wrap: "postoverpassdark:wrap", mode: "postoverpassdark:render", heat: "postoverpassdark:heat", areas: "postoverpassdark:geocode-areas", sidebar: "postoverpassdark:sidebar-width" };
const PRESETS = { overpass: OVERPASS_PRESETS, postpass: POSTPASS_PRESETS };
const initializeApp = (deps) => {
  const [status, dataOutput, dataView, runButton, endpoint, overlay, overlayLog, copyButton, queryNode, wrapLines, renderMode, presetToggle, presetPanel, presetList] = "status dataOutput dataView runBtn endpoint ov ovLog copyDataBtn query wrapLines renderMode presetToggle presetPanel presetList".split(" ").map($);
  const endpoints = [...endpoint.options].map((option) => option.value);
  const savedEndpoint = storage.getItem(STORE.endpoint);
  const wrap = storage.getItem(STORE.wrap) === "wrap" ? "wrap" : "scroll";
  const mode = storage.getItem(STORE.mode) === "heat" ? "heat" : "normal";
  if (endpoints.includes(savedEndpoint)) endpoint.value = savedEndpoint;
  wrapLines.value = wrap;
  renderMode.value = mode;
  const getEngine = () => endpoint.selectedOptions[0]?.dataset.engine === "postpass" ? "postpass" : "overpass";
  const defaults = { overpass: PRESETS.overpass[0]?.query ?? "", postpass: PRESETS.postpass[0]?.query ?? "" };
  let editor;
  let busy = false;
  let cooldown;
  let queryMode = "advanced";
  const setQueryMode = (next) => {
    queryMode = next;
    queryNode.parentElement.dataset.queryMode = next;
    cooldown?.sync();
  };
  const cfg = $("cfg");
  const cfgToggle = $("cfgToggle");
  const panels = [{ panel: presetPanel, toggle: presetToggle }, { panel: cfg, toggle: cfgToggle }];
  const closePanel = ({ panel, toggle }) => {
    panel.hidden = true;
    toggle.setAttribute("aria-expanded", "false");
  };
  const togglePanel = (target) => {
    const opening = target.panel.hidden;
    for (const item of panels) closePanel(item);
    if (opening) {
      target.panel.hidden = false;
      target.toggle.setAttribute("aria-expanded", "true");
    }
    return opening;
  };
  const syncPreset = () => {
    if (!editor) return;
    const query = editor.getQuery().trim();
    const presets = PRESETS[editor.getEngine()];
    for (const button of presetList.children) {
      const index = Number(button.dataset.index);
      button.setAttribute("aria-pressed", String(presets[index]?.query.trim() === query));
    }
  };
  const renderPresets = () => {
    const presets = PRESETS[editor.getEngine()];
    presetList.replaceChildren();
    presets.forEach((preset, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "preset-item";
      button.dataset.index = String(index);
      const title = document.createElement("span");
      title.className = "preset-item-title";
      title.textContent = preset.title;
      const description = document.createElement("span");
      description.className = "preset-item-description";
      description.textContent = preset.description;
      button.append(title, description);
      button.onclick = () => {
        editor.setQuery(preset.query);
        syncPreset();
        closePanel(panels[0]);
        presetToggle.focus();
      };
      presetList.append(button);
    });
    syncPreset();
  };
  editor = createEditor({ deps, queryNode, wrapMode: wrap, engine: getEngine(), defaults, onChange: () => { syncPreset(); cooldown?.sync(); } });
  const simpleEditor = createSimpleEditor({ deps, parent: $("simpleQuery"), onChange: () => cooldown?.sync(), onActivate: () => setQueryMode("simple") });
  const simpleArea = createSimpleAreaInput({ parent: $("simpleQueryRow"), onActivate: () => setQueryMode("simple"), onChange: () => cooldown?.sync() });
  const getSimpleArea = () => simpleArea.value.trim();
  const resolveSimpleArea = createSimpleAreaResolver({ storage });
  const namedSimpleQuery = async (text, engine, name, signal, log) => {
    const template = buildSimpleTemplate(text, engine);
    return applySimpleArea(template, engine, await resolveSimpleArea(name, signal, log));
  };
  const getActiveQuery = () => queryMode === "simple" ? simpleEditor.getQuery() : editor.getQuery();
  $("simpleQueryLabel").addEventListener("click", () => { setQueryMode("simple"); simpleEditor.focus(); });
  for (const event of ["pointerdown", "focusin"]) queryNode.addEventListener(event, () => setQueryMode("advanced"));
  presetList.addEventListener("click", (event) => { if (event.target.closest(".preset-item")) setQueryMode("advanced"); }, true);
  renderPresets();
  presetToggle.onclick = () => {
    if (togglePanel(panels[0])) (presetList.querySelector('[aria-pressed="true"]') || presetList.firstElementChild)?.focus();
    else presetToggle.focus();
  };
  const mapController = createMapController({ ol: deps.ol, storage, heatStoreKey: STORE.heat, renderMode, heatElements: { config: $("heatCfg"), radius: $("heatRadius"), intensity: $("heatIntensity"), opacity: $("heatOpacity"), weight: $("heatWeight"), palette: $("heatPalette"), radiusValue: $("heatRadiusVal"), intensityValue: $("heatIntensityVal"), opacityValue: $("heatOpacityVal"), weightValue: $("heatWeightVal"), reset: $("heatReset") } });
  const map = mapController.map;
  const getCustomBBox = mapController.bboxTool.get;
  const getPolygon = mapController.bboxTool.getPolygon;
  const isWorld = mapController.bboxTool.isWorld;
  const searchBounds = () => bboxBounds(getCustomBBox() ?? visibleBBox(map,deps.ol));
  const actualEngine = () => endpoint.value === QLEVER_ENDPOINT ? "qlever" : editor.getEngine();
  cooldown = createQueryCooldown({ editor: { getQuery: getActiveQuery }, endpoint, map, ol: deps.ol, button: runButton, isBusy: () => busy, getMode: () => queryMode, getCustomBBox, getPolygon, getArea: getSimpleArea });
  cfgToggle.onclick = () => togglePanel(panels[1]);
  document.addEventListener("pointerdown", (event) => {
    for (const item of panels) if (!item.panel.hidden && !item.panel.contains(event.target) && !item.toggle.contains(event.target)) closePanel(item);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    for (const item of panels) if (!item.panel.hidden) {
      closePanel(item);
      item.toggle.focus();
    }
  });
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
  map.addControl(new deps.ol.control.Control({ element: sidebarControl }));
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
  const savedWidth = Number(storage.getItem(STORE.sidebar));
  let desiredWidth = Number.isFinite(savedWidth) && savedWidth >= 320 ? savedWidth : 430;
  const widthLimits = () => ({ min: 320, max: Math.max(320, innerWidth - 340) });
  const applyWidth = () => {
    const { min, max } = widthLimits();
    const width = Math.max(min, Math.min(max, Math.round(desiredWidth)));
    document.documentElement.style.setProperty("--sidebar-width", `${width}px`);
    splitter.setAttribute("aria-valuemin", String(min));
    splitter.setAttribute("aria-valuemax", String(max));
    splitter.setAttribute("aria-valuenow", String(width));
    map.updateSize();
  };
  const saveWidth = () => storage.setItem(STORE.sidebar, String(Math.round(desiredWidth)));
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
  const [shareDialog, shareAuto, shareUrl, shareCopy, shareMaxResult, shareMessage] = "shareDialog shareAuto shareUrl shareCopy shareMaxResult shareMessage".split(" ").map($);
  const comparison = createShareComparison((name) => selectShareMethod(name, true));
  const shareInfo = Object.fromEntries(["Endpoint", "Center", "Zoom", "Mode", "Heat", "Auto", "Query", "Method", "Bytes", "Direct", "Compressed", "Reason"].map((name) => [name, $("shareInfo" + name)]));
  let shareRevision = 0;
  let maximumController = null;
  let shareAreaController = null;
  const stopShareArea = () => { shareAreaController?.abort(); shareAreaController = null; };
  const stopMaximum = () => {
    maximumController?.abort();
    maximumController = null;
  };
  const shareStatus = (value, error = false) => {
    shareMessage.textContent = value;
    shareMessage.classList.toggle("err", error);
  };
  const sharedAdvancedQuery = (text,engine) => getCustomBBox() || /\{\{\s*pod:searchArea\s*\}\}/i.test(text) || engine === "postpass" && /\{\{\s*bbox\s*\}\}/i.test(text) ? freezeSpatial(text,engine,searchBounds(),getPolygon(),!getCustomBBox(),isWorld()) : text;
  const shareState = (query) => {
    const [longitude, latitude] = deps.ol.proj.toLonLat(map.getView().getCenter());
    return { query: query ?? (queryMode === "simple" ? buildSimpleQuery(getActiveQuery(),actualEngine(),searchBounds(),getPolygon(),isWorld()) : sharedAdvancedQuery(getActiveQuery(),actualEngine())), longitude: ((longitude + 180) % 360 + 360) % 360 - 180, latitude, zoom: map.getView().getZoom(), endpoint: endpoint.value, heatMode: renderMode.value === "heat", heat: mapController.getHeat(), autoRun: shareAuto.checked };
  };
  let bookmarkRun = null;
  let bookmarkRevision = 0;
  let bookmarkTimer;
  const updateBookmark = (delay = 350) => {
    if (!bookmarkRun) return;
    const revision = ++bookmarkRevision;
    clearTimeout(bookmarkTimer);
    bookmarkTimer = setTimeout(async () => {
      try {
        const state = { ...shareState(bookmarkRun.query), ...bookmarkRun, autoRun: true };
        const encoded = await encodeShare(state);
        if (revision === bookmarkRevision) history.replaceState(history.state, "", `#s=${encoded}`);
      } catch (error) {
        console.warn("No se pudo actualizar el enlace del marcador", error);
      }
    }, delay);
  };
  map.on("moveend", () => updateBookmark(0));
  map.on("pod:bboxchange", () => { cooldown.sync(); updateBookmark(0); });
  for (const name of ["input", "change"]) $("heatCfg").addEventListener(name, () => updateBookmark());
  $("heatReset").addEventListener("click", () => updateBookmark());
  const setLinkStatus = (url) => shareStatus(`${url.length} caracteres${url.length > 4000 ? " · Enlace largo: algunas aplicaciones pueden recortarlo" : ""}`);
  const fmt = (value) => value.toLocaleString("es-ES");
  const shareCandidates = new Map();
  let shareManual = null;
  const selectShareMethod = (name, manual = false) => {
    const candidate = shareCandidates.get(name);
    if (!candidate) return;
    if (manual) shareManual = name;
    const url = new URL(".", location.href);
    url.hash = `s=${candidate.encoded}`;
    shareUrl.value = url.href;
    shareCopy.disabled = false;
    shareInfo.Method.textContent = `${name} + Base64URL (${candidate.encoded[0]})`;
    shareInfo.Compressed.previousElementSibling.textContent = "Enlace seleccionado";
    shareInfo.Compressed.textContent = `${fmt(candidate.encoded.length)} caracteres (${fmt(candidate.compressedBytes)} bytes comprimidos)`;
    shareInfo.Reason.textContent = shareManual ? `Método seleccionado manualmente: ${name}.` : `Selección automática: ${name} genera el enlace más corto de los métodos calculados.`;
    setLinkStatus(url.href);
    comparison.setSelected(name, Boolean(shareManual));
  };
  const registerShareCandidates = (candidates) => {
    for (const candidate of candidates) shareCandidates.set(candidate.name, candidate);
    const best = [...shareCandidates.values()].sort((a, b) => a.encoded.length - b.encoded.length)[0];
    if (best) selectShareMethod(shareManual || best.name);
  };
  const refreshShare = async () => {
    const revision = ++shareRevision;
    stopShareArea();
    stopMaximum();
    comparison.reset();
    shareCandidates.clear();
    shareManual = null;
    shareCopy.disabled = true;
    shareUrl.value = "";
    shareStatus("Preparando enlace…");
    try {
      const areaName = queryMode === "simple" ? getSimpleArea() : "";
      const activeArea = new AbortController();
      shareAreaController = activeArea;
      const namedQuery = areaName ? await namedSimpleQuery(getActiveQuery(), actualEngine(), areaName, activeArea.signal) : undefined;
      if (revision !== shareRevision || !shareDialog.open) return;
      if (shareAreaController === activeArea) shareAreaController = null;
      const state = shareState(namedQuery);
      const { encoded, info } = await encodeShareDetailed(state);
      if (revision !== shareRevision || !shareDialog.open) return;
      const decoded = await decodeShare(encoded);
      if (revision !== shareRevision || !shareDialog.open) return;
      const url = new URL(".", location.href);
      url.hash = `s=${encoded}`;
      shareUrl.value = url.href;
      shareCopy.disabled = false;
      shareInfo.Endpoint.textContent = decoded.endpoint;
      shareInfo.Center.textContent = `${decoded.latitude.toFixed(6)}, ${decoded.longitude.toFixed(6)} (lat, lon)`;
      shareInfo.Zoom.textContent = String(decoded.zoom);
      shareInfo.Mode.textContent = decoded.heatMode ? "Mapa de calor" : "Normal";
      const paletteNames = { default: "Azul → rojo", warm: "Cálida", cool: "Fría", fire: "Fuego" };
      shareInfo.Heat.textContent = `Intensidad ${decoded.heat.intensity} · Radio ${decoded.heat.radius} · Opacidad ${decoded.heat.opacity} · Peso ${decoded.heat.weight} · Paleta ${paletteNames[decoded.heat.palette]}`;
      shareInfo.Auto.textContent = decoded.autoRun ? "Sí" : "No";
      shareInfo.Query.textContent = decoded.query;
      shareInfo.Bytes.textContent = `${fmt(info.rawBytes)} bytes`;
      shareInfo.Direct.textContent = `${fmt(info.directChars)} caracteres`;
      comparison.setNative(info);
      registerShareCandidates(info.candidates);
      void runMaximum(revision, state);
    } catch (error) {
      if (revision === shareRevision) { shareStatus(error.message || String(error), true); comparison.setFailure(); }
    }
  };
  const runMaximum = async (revision, state) => {
    if (!shareUrl.value) return;
    stopMaximum();
    const controller = new AbortController();
    maximumController = controller;
    const results = {};
    const tasks = [["DEFLATE + IDs", encodeShareDeflateIds], ["Brotli", encodeShareBrotli]];
    const isCurrent = () => revision === shareRevision && shareDialog.open && !controller.signal.aborted;
    shareMaxResult.textContent = "Probando compresión normal y Delta/Varint…";
    const run = async (group, encode) => {
      try {
        const start = performance.now();
        const candidates = await encode(state, controller.signal);
        if (!isCurrent()) return;
        comparison.setResults(group, candidates);
        registerShareCandidates(candidates);
        const elapsed = ((performance.now() - start) / 1000).toFixed(1);
        results[group] = `${group}: ${candidates.length ? candidates.map((item) => `${item.name} ${fmt(item.encoded.length)} car.`).join(" / ") : "No aplicable"} (${elapsed} s)`;
      } catch (error) {
        if (!isCurrent()) return;
        comparison.setFailure(group);
        results[group] = `${group} no disponible: ${error.message || error}`;
      }
      if (isCurrent()) shareMaxResult.textContent = tasks.filter(([name]) => results[name]).map(([name]) => results[name]).join(" · ");
    };
    await Promise.all(tasks.map(([group, encode]) => run(group, encode)));
    if (maximumController === controller) maximumController = null;
  };
  $("shareBtn").onclick = () => {
    $("shareDetails").open = false;
    shareAuto.checked = true;
    shareDialog.showModal();
    refreshShare();
  };
  shareAuto.onchange = refreshShare;
  $("shareClose").onclick = () => shareDialog.close();
  shareDialog.addEventListener("close", () => { shareRevision++; stopShareArea(); stopMaximum(); });
  shareUrl.onclick = () => shareUrl.select();
  shareCopy.onclick = async () => {
    if (!shareUrl.value) return;
    try {
      await navigator.clipboard.writeText(shareUrl.value);
      shareStatus("Enlace copiado al portapapeles");
    } catch {
      shareUrl.focus();
      shareUrl.select();
      shareStatus("Copia el enlace seleccionado manualmente");
    }
  };
  const ui = createUI({ map, status, dataOutput, dataView, overlay, overlayLog, copyButton });
  map.on("pod:bboxerror", (event) => { ui.setStatus(`<strong>Zona de búsqueda no válida</strong><br>${esc(event.message)}`, "err"); showTab("status"); });
  const panelResize = $("panelResize");
  const side = document.querySelector(".side");
  const headerPanel = document.querySelector(".pan");
  const tabStrip = document.querySelector(".tabs");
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
    const minEditor = Math.min(120, Math.max(60, Math.round(side.clientHeight * 0.22)));
    const available = Math.floor(side.clientHeight - headerPanel.offsetHeight - tabStrip.offsetHeight - panelResize.offsetHeight - minEditor);
    const minimum = activePanel === "status" ? 64 : 80;
    const max = Math.max(0, available);
    return { min: Math.min(minimum, max), max };
  };
  const syncPanelHeight = () => {
    if (mobilePanels()) {
      side.style.removeProperty("--panel-height");
      panelResize.tabIndex = -1;
      return;
    }
    panelResize.tabIndex = 0;
    const { min, max } = panelBounds();
    const height = Math.round(Math.max(min, Math.min(max, panelHeights[activePanel])));
    side.style.setProperty("--panel-height", `${height}px`);
    panelResize.setAttribute("aria-valuemin", String(min));
    panelResize.setAttribute("aria-valuemax", String(max));
    panelResize.setAttribute("aria-valuenow", String(height));
    panelResize.setAttribute("aria-valuetext", `${height} píxeles: ${activePanel === "analysis" ? "Análisis" : activePanel === "data" ? "Datos" : "Estado"}`);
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
    syncPanelHeight();
    ui.tab(name);
  };
  syncPanelHeight();
  new ResizeObserver(syncPanelHeight).observe(headerPanel);
  const groupNodes = (names, prefix = "") => Object.fromEntries(names.split(" ").map((name) => [name, $(prefix ? prefix + name[0].toUpperCase() + name.slice(1) : name)]));
  const analysisElements = { ...groupNodes("key onlyKey countMode values valueTools valueSelectedColor valueOtherColor valueHideOthers summary", "analysis"), ...groupNodes("numericEnable numericKey numericErrors numericMin numericMax numericMinValue numericMaxValue regexEnable regexText regexInsensitive regexOnly regexColors"), reset: $("analysisReset") };
  let resultsList = null;
  const analysis = createAnalysis({ elements: analysisElements, getShapeReference: () => mapController.getShapeReference(), onPurge: ({ key, value, mode }) => purgeByTag(key, value, mode), onChange: (options) => { mapController.applyFilters(options); resultsList?.refresh(options); analysis.refreshShapeReference(options); } });
  mapController.onResultsChanged(() => { resultsList.refresh(analysis.options()); analysis.refreshShapeReference(analysis.options(), true); });
  let selectedResultIndex = null;
  let currentGeo = null;
  let currentResult = null;
  let currentPostpass = false;
  let currentTime = "";
  const originalSelectResult = mapController.selectResult;
  mapController.selectResult = (index) => { selectedResultIndex = originalSelectResult(index); return selectedResultIndex; };
  const originalClearResultSelection = mapController.clearResultSelection;
  mapController.clearResultSelection = (...args) => { selectedResultIndex = null; return originalClearResultSelection(...args); };
  const getExportIds = () => {
    function* filteredFeatures() {
      for (const feature of mapController.getResultSource()) {
        const index = feature.get("podIndex");
        if (selectedResultIndex !== null && selectedResultIndex !== index) continue;
        if (!mapController.isResultMatch(feature)) continue;
        const original = currentGeo?.features[index];
        if (original) yield original;
      }
    }
    return collectOsmIds(filteredFeatures());
  };
  resultsList = createResultsList({ container: $("analysisPanel").querySelector(".analysis-scroll"), controller: mapController, getIds: getExportIds });
  const josm = createJosmExporter({ container: $("josmTools"), sendButton: $("josmSend"), message: $("josmMessage"), getIds: getExportIds });
  josm.setEngine(getEngine());
  const idsToPod = createIdsToPod({
    anchor: $("josmTools"),
    getIds: getExportIds,
    getPosition: () => {
      const [longitude, latitude] = deps.ol.proj.toLonLat(map.getView().getCenter());
      return { longitude, latitude, zoom: map.getView().getZoom() };
    },
    receive: (query, position) => {
      const option = [...endpoint.options].find((item) => item.dataset.engine === "overpass");
      if (!option) throw Error("No hay servidor Overpass disponible");
      endpoint.value = option.value;
      endpoint.dispatchEvent(new Event("change"));
      setQueryMode("advanced");
      editor.setQuery(query);
      if (Number.isFinite(position?.longitude) && Number.isFinite(position?.latitude) && Number.isFinite(position?.zoom)) {
        map.getView().setCenter(deps.ol.proj.fromLonLat([position.longitude, position.latitude]));
        map.getView().setZoom(position.zoom);
        map.updateSize();
      }
      syncPreset();
      ui.setStatus("<strong>Consulta IDsToPOD preparada</strong><br>Pulsa Ejecutar para iniciar la consulta.", "ok");
      showTab("status");
    }
  });
  const idsPanel = document.createElement("div");
  idsPanel.id = "idsPanel";
  idsPanel.className = "ids-panel";
  idsPanel.hidden = true;
  idsPanel.setAttribute("role", "region");
  idsPanel.setAttribute("aria-label", "Acciones con IDs");
  const idsToggle = document.createElement("button");
  idsToggle.id = "idsToggle";
  idsToggle.type = "button";
  idsToggle.className = "action-button pod-ids-toggle";
  idsToggle.title = "Acciones con IDs";
  idsToggle.setAttribute("aria-controls", idsPanel.id);
  idsToggle.setAttribute("aria-expanded", "false");
  const idsArrow = document.createElement("span");
  idsArrow.textContent = "▾";
  idsArrow.setAttribute("aria-hidden", "true");
  idsToggle.append("IDs", idsArrow);
  const idsActions = [$("josmSend"), idsToPod.button, $("exportIdsBtn")];
  idsActions.forEach((button, index) => button.textContent = ["ToJOSM", "ToPOD", "ToCopy"][index]);
  idsActions[2].title = "Copiar o exportar IDs";
  idsActions[2].setAttribute("aria-label", "Copiar o exportar IDs");
  const idsTools = $("josmTools");
  const idsBar = idsTools.parentElement;
  idsBar.insertBefore(idsToggle, idsTools);
  idsBar.after(idsPanel);
  idsPanel.append(idsTools, idsActions[1], idsActions[2]);
  const idsMenu = { panel: idsPanel, toggle: idsToggle };
  panels.push(idsMenu);
  idsToggle.onclick = () => {
    if (togglePanel(idsMenu)) idsActions.find((button) => !button.disabled)?.focus();
    else idsToggle.focus();
  };
  idsPanel.addEventListener("click", (event) => {
    if (idsActions.some((button) => button === event.target)) closePanel(idsMenu);
  });
  const syncIdsToggle = () => {
    idsToggle.disabled = idsActions.every((button) => button.disabled);
    if (idsToggle.disabled && !idsPanel.hidden) closePanel(idsMenu);
  };
  const idsObserver = new MutationObserver(syncIdsToggle);
  idsActions.forEach((button) => idsObserver.observe(button, { attributes: true, attributeFilter: ["disabled"] }));
  syncIdsToggle();
  const preparer = createQueryPreparer({ map, storage, areaStoreKey: STORE.areas, log: ui.log, getCustomBBox, getPolygon, isWorld });
  const overpassRequester = createOverpassRequester(storage);
  let controller;
  let timer;
  let runSeq = 0;
  const overlayButton = $("ovX");
  const setOverlayButton = (cancel) => {
    const label = cancel ? "Cancelar consulta" : "Cerrar";
    overlayButton.title = label;
    overlayButton.setAttribute("aria-label", label);
  };
  const stop = (message = "Consulta cancelada") => {
    if (!busy) return;
    runSeq++;
    const active = controller;
    controller = null;
    clearTimeout(timer);
    busy = false;
    if (active && !active.signal.aborted) active.abort(abortError(message));
    ui.overlayClose();
    setOverlayButton(false);
    cooldown.sync();
    ui.setStatus(`<strong>Consulta cancelada</strong><br>${esc(message)}`, "err");
    showTab("status");
  };
  const elapsed = (start) => {
    const ms = performance.now() - start;
    return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toLocaleString("es-ES", { maximumFractionDigits: 2 })} s`;
  };
  const dataAge = (timestamp) => {
    if (typeof timestamp !== "string") return "";
    const date = Date.parse(timestamp);
    if (!Number.isFinite(date) || date > Date.now()) return "";
    const minutes = Math.floor((Date.now() - date) / 60000);
    if (minutes < 1) return "menos de 1 minuto";
    if (minutes < 60) return `${minutes} ${minutes === 1 ? "minuto" : "minutos"}`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours} ${hours === 1 ? "hora" : "horas"}` + (minutes % 60 ? ` y ${minutes % 60} min` : "");
    const days = Math.floor(hours / 24);
    return `${days} ${days === 1 ? "día" : "días"}` + (hours % 24 ? ` y ${hours % 24} h` : "") + (minutes % 60 ? ` y ${minutes % 60} min` : "");
  };
  let ageTimer;
  const refreshDataAge = () => {
    clearTimeout(ageTimer);
    const ageNode = status.querySelector(".pod-status-result > .pod-status-details:last-child");
    if (!ageNode?.textContent.startsWith("Antigüedad de los datos OSM: ") || !currentResult) return;
    const timestamp = currentResult.timestamp;
    const date = typeof timestamp === "string" ? Date.parse(timestamp) : NaN;
    if (!Number.isFinite(date) || date > Date.now()) return;
    const age = `Antigüedad de los datos OSM: ${dataAge(timestamp)}`;
    if (ageNode.textContent !== age) ageNode.textContent = age;
    ageTimer = setTimeout(refreshDataAge, 60000 - ((Date.now() - date) % 60000) + 35);
  };
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshDataAge(); });
  const textResult = (result, start) => {
    const time = elapsed(start);
    dataView.value = "raw";
    ui.setStatus(`<strong>Respuesta textual recibida</strong><br>Formato: ${esc(result.format.toUpperCase())} · Tiempo: ${time}`, "ok");
    ui.show();
    showTab("data");
    ui.log(`Respuesta ${result.format.toUpperCase()} recibida\nSin representación en el mapa\nTiempo: ${time}`);
    ui.overlayDone();
  };
  const statusForGeo = (result, postpass) => {
    const formatter = new Intl.NumberFormat("es-ES");
    const time = currentTime;
    const featureCount = result.geo.features.length;
    const hasOSM = result.cnt.total && (!postpass || featureCount);
    const hasResults = hasOSM || (postpass && featureCount);
    const title = hasOSM ? `${formatter.format(result.cnt.total)} elementos OSM` : hasResults ? `${formatter.format(featureCount)} resultados Postpass` : "Consulta válida sin resultados";
    const counts = ["Nodos", "Vías", "Relaciones"].map((label, index) => [label, result.cnt[OSM_TYPES[index]]]);
    const age = dataAge(result.timestamp);
    const summary = `<strong>${title}</strong><br>` + (hasOSM ? counts.map(([label, count]) => `${label}: ${formatter.format(count)}`).join(" · ") + "<br>" : "") + (!postpass && !hasOSM ? "Elementos OSM: 0 · " : "") + `GeoJSON: ${formatter.format(featureCount)}` + (!postpass && !hasOSM ? "<br>" : " · ") + `Tiempo: ${time}` + (age ? `<br>Antigüedad OSM: ${age}` : "");
    const done = [hasResults ? "Mapa actualizado" : `Consulta${postpass ? " Postpass" : ""} completada correctamente`, hasOSM ? `${result.cnt.total} elementos OSM` : hasResults ? `${featureCount} resultados Postpass` : `Sin resultados${postpass ? "" : " OSM"}`, ...(hasOSM ? counts.map(([label, count]) => `${label}: ${count}`) : []), ...(!postpass || hasOSM ? [`GeoJSON: ${featureCount}`] : []), `Tiempo: ${time}`].join("\n");
    return { summary, done };
  };
  const geoResult = (result, start, postpass) => {
    currentResult = result;
    currentPostpass = postpass;
    currentTime = elapsed(start);
    currentGeo = result.geo;
    selectedResultIndex = null;
    josm.setData(true);
    ui.setGeojson(result.geo);
    analysis.setData(result.geo, true);
    ui.log(`${postpass ? "GeoJSON recibido" : "Conversión GeoJSON completada"}\nDibujando ${result.geo.features.length} entidades GeoJSON…`);
    mapController.draw(result.geo, { filters: analysis.options() });
    idsToPod.setData(true);
    mapController.applyFilters(analysis.options());
    resultsList.setData(result.geo, analysis.options());
    const { summary, done } = statusForGeo(result, postpass);
    ui.setStatus(summary, "ok");
    refreshDataAge();
    showTab("status");
    ui.log(done);
    ui.overlayDone();
  };
  const purgeItems = (selected, description) => {
    if (!currentGeo || !currentResult || busy || !selected.length) return;
    const identifiers = new Map();
    const requested = new Set(selected);
    for (const index of selected) {
      const item = getIdentifier(currentGeo.features[index]);
      if (item) identifiers.set(`${item.type}/${item.id}`, item);
    }
    const indices = [];
    for (let i = 0; i < currentGeo.features.length; i++) {
      const item = getIdentifier(currentGeo.features[i]);
      if ((currentPostpass && requested.has(i)) || (item && identifiers.has(`${item.type}/${item.id}`))) indices.push(i);
    }
    if (!indices.length) return;
    indices.reverse();
    try {
      const updated = purgeResponseBatch(currentResult.raw, currentPostpass, [...identifiers.values()], indices);
      if (!currentPostpass && !updated.removed) throw Error("Los objetos no figuran en la respuesta original");
      currentResult.raw = updated.raw;
      currentResult.cnt = updated.cnt;
      if (indices.length > 100) {
        const excluded = new Set(indices);
        currentGeo.features = currentGeo.features.filter((feature, index) => !excluded.has(index));
      } else for (const position of indices) currentGeo.features.splice(position, 1);
      if (currentPostpass) updateOriginalPostpassGeoJSON(currentGeo, updated.raw);
      const previous = analysis.options();
      const numericRange = [analysisElements.numericMin.value, analysisElements.numericMax.value];
      const geometryToggle = document.querySelector(".pod-geometry summary input[type=checkbox]");
      const geometryRange = [...document.querySelectorAll(".pod-geometry input[type=range]")];
      const geometryValues = geometryRange.map((input) => input.value);
      const geometryWasActive = Boolean(geometryToggle?.checked);
      if (indices.length > 100) mapController.draw(currentGeo, { fitBounds: false, filters: previous });
      else mapController.purge(indices);
      analysis.setData(currentGeo, true);
      for (const [input, old] of [[analysisElements.numericMin, numericRange[0]], [analysisElements.numericMax, numericRange[1]]]) if (Number.isFinite(Number(old))) input.value = String(Math.max(Number(input.min), Math.min(Number(input.max), Number(old))));
      analysisElements.numericMinValue.value = analysisElements.numericMin.value;
      analysisElements.numericMaxValue.value = analysisElements.numericMax.value;
      if (previous.selectedValue !== null && previous.selectedKey === analysis.options().selectedKey) {
        const ordered = countTagValues(currentGeo, previous.selectedKey, previous.countMode);
        const position = ordered.findIndex(([value]) => value === previous.selectedValue);
        if (position >= 0) {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "analysis-value";
          button.dataset.index = String(position);
          analysisElements.values.append(button);
          button.click();
          button.remove();
        }
      }
      if (geometryWasActive && geometryToggle) {
        geometryRange.forEach((input, i) => { if (geometryValues[i] !== undefined && Number.isFinite(Number(geometryValues[i]))) input.value = String(Math.max(Number(input.min), Math.min(Number(input.max), Number(geometryValues[i])))); });
        geometryToggle.checked = true;
        geometryRange[0]?.dispatchEvent(new Event("input"));
      }
      mapController.applyFilters(analysis.options());
      resultsList.clearSelected();
      resultsList.refresh(analysis.options());
      ui.setOriginal(updated.raw);
      ui.setGeojson(currentGeo);
      const loaded = currentGeo.features.length > 0;
      josm.setData(loaded);
      idsToPod.setData(loaded);
      overpassRequester.clearCache();
      ui.setStatus(statusForGeo(currentResult, currentPostpass).summary, "ok");
      ui.log(`Purgado de POD: ${description} · ${indices.length} entidades GeoJSON · ${updated.removed} objetos de la respuesta`);
    } catch (error) {
      ui.setStatus(`<strong>No se pudo purgar</strong><br>${esc(error.message || String(error))}`, "err");
    }
  };
  mapController.onPurge((index) => {
    const feature = currentGeo?.features[index];
    const identifier = getIdentifier(feature);
    if (!identifier) return;
    purgeItems([index], `${identifier.type}/${identifier.id}`);
  });
  const purgeByTag = (key, value, mode = "value") => {
    if (!currentGeo || !currentResult || busy || !key) return;
    const indices = [];
    for (let i = 0; i < currentGeo.features.length; i++) {
      const tags = featureTags(currentGeo.features[i]);
      if (value === undefined ? Object.prototype.hasOwnProperty.call(tags, key) : matchesTagValue(tags, key, value, mode)) indices.push(i);
    }
    purgeItems(indices, value === undefined ? `key ${key}` : `${key}=${value || "(vacío)"}`);
  };
  const run = async () => {
    if (busy || cooldown.locked()) return;
    const runId = ++runSeq;
    const runMode = queryMode;
    const areaName = runMode === "simple" ? getSimpleArea() : "";
    const queryText = getActiveQuery();
    const runEngine = editor.getEngine();
    const postpassTextOnly = runMode === "advanced" && runEngine === "postpass" && isPostpassTextOnly(queryText);
    const url = endpoint.value;
    const start = performance.now();
    const active = new AbortController();
    busy = true;
    runButton.disabled = true;
    setOverlayButton(true);
    controller = active;
    timer = null;
    ui.overlayOpen("Preparando consulta…");
    try {
      const engine = url === QLEVER_ENDPOINT ? "qlever" : runEngine;
      const namedQuery = areaName ? await namedSimpleQuery(queryText, engine, areaName, active.signal, ui.log) : null;
      const template = runMode === "simple" ? namedQuery ?? buildSimpleTemplate(queryText,engine) : null;
      const sharedQuery = runMode === "simple" ? namedQuery ?? buildSimpleQuery(queryText,engine,searchBounds(),getPolygon(),isWorld()) : sharedAdvancedQuery(queryText,engine);
      const query = runMode === "simple" ? sharedQuery : await preparer.prep(queryText, active.signal, runEngine);
      if (runId !== runSeq) return;
      if (template !== null && editor.getQuery() !== template) editor.setQuery(template);
      if (runEngine === "overpass") {
        const timeout = query.match(/\[\s*timeout\s*:\s*(\d+)\s*\]/i);
        if (timeout) timer = setTimeout(() => active.abort(abortError("Tiempo de espera agotado")), Number(timeout[1]) * 1000);
      }
      ui.log(`Consulta ${runEngine === "postpass" ? "Postpass" : "Overpass"} preparada\nEnviando consulta…`);
      const body = new URLSearchParams({ data: query });
      if (postpassTextOnly) body.set("options[geojson]", "false");
      bookmarkRun = { query: sharedQuery, endpoint: url };
      updateBookmark(0);
      cooldown.start(queryText, url, runMode, areaName);
      const response = await overpassRequester.read(url, body, active.signal);
      const { text, contentType } = response;
      if (runId !== runSeq) return;
      ui.log(`Respuesta recibida: HTTP ${response.status}${response.cached ? " (caché)" : ""}`);
      const decoded = readResponseJson(text, contentType);
      const queryError = responseError(text, contentType, response.status, response.statusText, decoded);
      if (queryError) {
        const error = new Error(queryError.title);
        error.overpass = queryError;
        throw error;
      }
      const result = parseResponse(text, contentType, runEngine, query, postpassTextOnly, decoded, runMode === "simple");
      if (!result.textOnly && !Array.isArray(result.geo?.features)) throw Error("GeoJSON no válido");
      overpassRequester.remember(url, body, response);
      map.getView().cancelAnimations();
      mapController.clear();
      currentGeo = null;
      currentResult = null;
      selectedResultIndex = null;
      idsToPod.setData(false);
      josm.reset();
      analysis.clear();
      resultsList.clear();
      ui.resetData();
      ui.data.query = query;
      ui.setOriginal(result.raw);
      if (result.textOnly) {
        textResult(result, start);
        return;
      }
      const rebase = cooldown.locked();
      geoResult(result, start, runEngine === "postpass");
      cooldown.rebaseAfterFit(queryText, url, rebase, runMode, areaName);
    } catch (error) {
      if (runId !== runSeq) return;
      ui.overlayClose();
      if (error?.name === "AbortError") {
        const message = error.message || "Consulta cancelada";
        ui.setStatus(`<strong>Consulta cancelada</strong><br>${esc(message)}`, "err");
        ui.log("ERROR: " + message);
      } else {
        const info = error?.overpass;
        const message = error?.message || String(error);
        ui.setStatus(info ? errorStatusHtml(info, message) : `<strong>Error</strong><br>${esc(message).replace(/\n/g, "<br>")}`, "err");
        ui.log("ERROR: " + (info?.raw || message));
      }
      showTab("status");
    } finally {
      if (runId === runSeq) {
        clearTimeout(timer);
        if (controller === active) controller = null;
        busy = false;
        setOverlayButton(false);
        cooldown.sync();
      }
    }
  };
  endpoint.onchange = () => {
    endpoints.includes(endpoint.value) ? storage.setItem(STORE.endpoint, endpoint.value) : storage.removeItem(STORE.endpoint);
    if (busy) stop("Consulta cancelada al cambiar de servidor");
    const next = getEngine();
    if (next !== editor.getEngine()) {
      editor.setMode(next);
      renderPresets();
      ui.setStatus(`Modo <strong>${next === "postpass" ? "Postpass SQL" : "Overpass QL"}</strong> listo para ejecutar.`);
      showTab("status");
    }
    cooldown.sync();
  };
  wrapLines.onchange = () => {
    const value = wrapLines.value === "wrap" ? "wrap" : "scroll";
    storage.setItem(STORE.wrap, value);
    editor.setWrap(value);
  };
  renderMode.onchange = () => {
    const value = renderMode.value === "heat" ? "heat" : "normal";
    storage.setItem(STORE.mode, value);
    mapController.heatUI();
    if (mapController.hasGeo()) mapController.render();
    updateBookmark();
  };
  overlayButton.onclick = () => busy ? stop("Consulta cancelada por el usuario") : ui.overlayClose();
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
  dataView.onchange = ui.show;
  copyButton.onclick = ui.copy;
  runButton.onclick = run;
  document.addEventListener("keydown", (event) => {
    if (!overlay.hidden && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (busy) stop("Consulta cancelada por el usuario");
      else ui.overlayClose();
      return;
    }
    if (((event.ctrlKey || event.metaKey) || $("simpleQueryRow").contains(event.target)) && event.key === "Enter" && !event.isComposing && !document.querySelector("dialog[open]")) {
      event.preventDefault();
      event.stopPropagation();
      run();
    }
  }, true);
  addEventListener("resize", () => { applyWidth(); syncPanelHeight(); });
  ui.show();
  const restoreShared = async () => {
    const fragment = sharedFragment();
    if (!fragment) return;
    try {
      const shared = await decodeShare(fragment);
      if (!endpoints.includes(shared.endpoint)) throw Error("El servidor compartido no está disponible en esta versión");
      endpoint.value = shared.endpoint;
      const engine = getEngine();
      if (engine !== editor.getEngine()) {
        editor.setMode(engine);
        renderPresets();
      }
      editor.setQuery(shared.query);
      simpleEditor.setQuery("");
      simpleArea.value = "";
      setQueryMode("advanced");
      mapController.setHeat(shared.heat);
      renderMode.value = shared.heatMode ? "heat" : "normal";
      mapController.heatUI();
      mapController.render();
      map.getView().setCenter(deps.ol.proj.fromLonLat([shared.longitude, shared.latitude]));
      map.getView().setZoom(shared.zoom);
      mapController.bboxTool.clear();
      map.updateSize();
      josm.setEngine(engine);
      syncPreset();
      ui.setStatus(`<strong>Consulta compartida restaurada</strong><br>${shared.autoRun ? "Ejecutando automáticamente…" : "Preparada para ejecutar"}`, "ok");
      showTab("status");
      if (shared.autoRun) requestAnimationFrame(() => run());
    } catch (error) {
      ui.setStatus(`<strong>Enlace compartido inválido</strong><br>${esc(error.message || String(error))}`, "err");
      showTab("status");
    }
  };
  void restoreShared();
};
const boot = async () => {
  const button = $("runBtn");
  const status = $("status");
  const query = $("query");
  const fallback = query.querySelector("textarea");
  if (fallback) fallback.value = fallback.value.trim().replace(/^[ \t]+/gm, "");
  button.disabled = true;
  status.textContent = "Cargando editor y mapa…";
  try {
    const deps = await loadDependencies();
    initializeApp(deps);
    button.disabled = false;
    status.textContent = "Pulsa Ejecutar o Ctrl+Intro para ejecutar la consulta.";
  } catch (error) {
    if (fallback && !query.querySelector(".cm-editor")) query.replaceChildren(fallback);
    status.className = "status err";
    status.textContent = "No se pudo iniciar la aplicación: " + (error.message || String(error));
    console.error(error);
  }
};
document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", boot, { once: true }) : boot();
