import { bboxBounds, visibleBBox } from "../map/query-bbox.js";
import { loadDependencies } from "./deps.js";
import { createQueryCooldown } from "./query-cooldown.js";
import { storage } from "./storage.js";
import { createOverpassRequester } from "../query/overpass-de-request.js";
import { createSimpleEditor, createSimpleTypes, buildSimpleQuery, buildSimpleTemplate } from "../query/simple-query.js";
import { createSimpleAreaInput, applySimpleArea, createSimpleAreaOutline } from "../query/simple-area.js";
import { QLEVER_PRESETS } from "../query/qlever-ui.js";
import { createEditor } from "../query/editor.js";
import { createQueryPreparer, isTextOnlyQuery, freezeSpatial } from "../query/query.js";
import { normalizeIdLists } from "../query/id-lists.js";
import { processResponseAsync, errorStatusHtml, OSM_TYPES } from "../query/response.js";
import { purgeResult } from "../query/purge-batch.js";
import { createMapController } from "../map/map.js";
import { createUI } from "../ui/ui.js";
import { createLayout } from "../ui/layout.js";
import { createAnalysis, featureTags, matchesTagValue } from "../analysis/analysis.js";
import { createResultsList } from "../ui/results-list.js";
import { createJosmExporter } from "../export/josm-export.js";
import { createIdsToPod } from "../export/ids-to-pod.js";
import { collectOsmIds, getIdentifier } from "../export/osm-identifiers.js";
import { encodeShare, decodeShare, sharedFragment } from "../share/share.js";
import { createShareDialog } from "../share/share-dialog.js";
import { $, esc, abortError, loadStylesheet } from "./utils.js";
import { OVERPASS_PRESETS } from "../query/presets-overpass.js";
import { POSTPASS_PRESETS } from "../query/presets-postpass.js";
loadStylesheet(new URL("../ui/config-panel.css", import.meta.url).href);
loadStylesheet(new URL("../query/simple-area.css", import.meta.url).href);
const STORE = { wrap: "postoverpassdark:wrap", mode: "postoverpassdark:render", heat: "postoverpassdark:heat", areas: "postoverpassdark:geocode-areas" };
const PRESETS = { overpass: OVERPASS_PRESETS, postpass: POSTPASS_PRESETS, qlever: QLEVER_PRESETS };
const queryStoreKey = (engine) => `postoverpassdark:query:${engine}`;
const MODE_LABELS = { overpass: "Overpass QL", postpass: "Postpass SQL", qlever: "QLever SPARQL" };
const initializeApp = (deps) => {
  const [status, dataOutput, dataView, runButton, endpoint, overlay, overlayLog, copyButton, queryNode, wrapLines, renderMode, presetToggle, presetPanel, presetList] = "status dataOutput dataView runBtn endpoint ov ovLog copyDataBtn query wrapLines renderMode presetToggle presetPanel presetList".split(" ").map($);
  const wrap = wrapLines.value = storage.getItem(STORE.wrap) === "wrap" ? "wrap" : "scroll";
  renderMode.value = storage.getItem(STORE.mode) === "heat" ? "heat" : "normal";
  const getEngine = () => {
    const engine = endpoint.selectedOptions[0]?.dataset.engine;
    return Object.hasOwn(PRESETS, engine) ? engine : "overpass";
  };
  const defaults = Object.fromEntries(Object.entries(PRESETS).map(([engine, presets]) => [engine, storage.getItem(queryStoreKey(engine)) ?? presets[0]?.query ?? ""]));
  let editor;
  let restoringQuery = false;
  const restoreQuery = (restore) => {
    restoringQuery = true;
    try { restore(); } finally { restoringQuery = false; }
  };
  const markLocalFragment = (fragment, url = location.href) => {
    try { history.replaceState({ ...history.state, podLocalFragment: fragment, podLocalEndpoint: fragment ? endpoint.value : null }, "", url); } catch {}
  };
  let busy = false;
  let cooldown;
  let queryMode = "advanced";
  let searchOutline;
  let areaRevision = 0;
  const clearSearchOutline = () => {
    areaRevision++;
    searchOutline?.clear();
  };
  const setQueryMode = (next) => {
    if (next !== queryMode && next !== "simple") clearSearchOutline();
    queryMode = next;
    queryNode.parentElement.dataset.queryMode = next;
    cooldown?.sync();
  };
  const cfgToggle = $("cfgToggle");
  const presetMenu = { panel: presetPanel, toggle: presetToggle };
  const configMenu = { panel: $("cfg"), toggle: cfgToggle };
  const panels = [presetMenu, configMenu];
  const setPanel = ({ panel, toggle }, open = false) => {
    panel.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
  };
  const togglePanel = (target) => {
    const opening = target.panel.hidden;
    for (const item of panels) setPanel(item);
    if (opening) setPanel(target, true);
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
      for (const key of ["title", "description"]) {
        const span = document.createElement("span");
        span.className = `preset-item-${key}`;
        span.textContent = preset[key];
        button.append(span);
      }
      button.onclick = () => {
        editor.setQuery(preset.query);
        syncPreset();
        setPanel(presetMenu);
        presetToggle.focus();
      };
      presetList.append(button);
    });
    syncPreset();
  };
  editor = createEditor({ deps, queryNode, wrapMode: wrap, engine: getEngine(), defaults, onChange: (query, engine) => {
    if (!restoringQuery && storage.setItem(queryStoreKey(engine), query)) {
      const fragment = sharedFragment();
      if (fragment && (history.state?.podLocalFragment !== fragment || history.state?.podLocalEndpoint !== endpoint.value)) markLocalFragment(fragment);
    }
    syncPreset();
    cooldown?.sync();
  } });
  const simpleEvents = { onChange: () => cooldown?.sync(), onActivate: () => setQueryMode("simple") };
  const simpleEditor = createSimpleEditor({ deps, parent: $("simpleQuery"), ...simpleEvents });
  const simpleArea = createSimpleAreaInput({ parent: $("simpleQueryRow"), ...simpleEvents, onChange: () => { if (bboxTool.hasSelection()) bboxTool.clear(); else { clearSearchOutline(); cooldown?.sync(); } } });
  $("simpleQueryRow").insertBefore(simpleArea, $("queryAreaControls"));
  const getSimpleTypes = createSimpleTypes({ parent: $("simpleTypes"), ...simpleEvents });
  const getSimpleArea = () => bboxTool.hasSelection() ? "" : simpleArea.value.trim();
  const namedSimpleQuery = async (text, engine, name, signal, log = () => {}, includeOutline = false, types = getSimpleTypes()) => {
    const template = buildSimpleTemplate(text, engine, types);
    const area = includeOutline ? await preparer.relationArea(name, signal, log) : { id: await preparer.relationId(name, signal, log) };
    return { query: applySimpleArea(template, engine, area.id), geometry: area.geometry };
  };
  const getActiveQuery = () => queryMode === "simple" ? simpleEditor.getQuery() : editor.getQuery();
  for (const event of ["pointerdown", "focusin"]) queryNode.addEventListener(event, () => setQueryMode("advanced"));
  presetList.addEventListener("click", (event) => { if (event.target.closest(".preset-item")) setQueryMode("advanced"); }, true);
  renderPresets();
  const toggleWithFocus = (menu, first) => {
    if (togglePanel(menu)) first()?.focus();
    else menu.toggle.focus();
  };
  presetToggle.onclick = () => toggleWithFocus(presetMenu, () => presetList.querySelector('[aria-pressed="true"]') || presetList.firstElementChild);
  const groupNodes = (names, prefix = "") => Object.fromEntries(names.split(" ").map((name) => [name, $(prefix ? prefix + name[0].toUpperCase() + name.slice(1) : name)]));
  const heatElements = { ...groupNodes("radius intensity opacity weight palette reset", "heat"), config: $("heatCfg") };
  for (const key of ["radius", "intensity", "opacity", "weight"]) heatElements[key + "Value"] = $("heat" + key[0].toUpperCase() + key.slice(1) + "Val");
  const mapController = createMapController({ ol: deps.ol, storage, heatStoreKey: STORE.heat, renderMode, heatElements, queryAreaControls: $("queryAreaControls") });
  const map = mapController.map;
  searchOutline = createSimpleAreaOutline({ map, ol: deps.ol });
  const bboxTool = mapController.bboxTool;
  const { get: getCustomBBox, getPolygon, isWorld } = bboxTool;
  const areaTitle = simpleArea.title;
  const searchBounds = () => bboxBounds(getCustomBBox() ?? visibleBBox(map, deps.ol));
  cooldown = createQueryCooldown({ editor: { getQuery: getActiveQuery }, endpoint, map, ol: deps.ol, button: runButton, isBusy: () => busy, getMode: () => queryMode, getCustomBBox, getPolygon, getArea: getSimpleArea, getTypes: getSimpleTypes });
  cfgToggle.onclick = () => togglePanel(configMenu);
  document.addEventListener("pointerdown", (event) => {
    for (const item of panels) if (!item.panel.hidden && !item.panel.contains(event.target) && !item.toggle.contains(event.target)) setPanel(item);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    for (const item of panels) if (!item.panel.hidden) {
      setPanel(item);
      item.toggle.focus();
    }
  });
  const sharedAdvancedQuery = (text, engine) => getCustomBBox() || /\{\{\s*pod:searchArea\s*\}\}/i.test(text) || engine === "postpass" && /\{\{\s*bbox\s*\}\}/i.test(text) ? freezeSpatial(text, engine, searchBounds(), getPolygon(), !getCustomBBox(), isWorld()) : text;
  const simpleQuery = (text, engine, types = getSimpleTypes()) => buildSimpleQuery(text, engine, searchBounds(), getPolygon(), isWorld(), types);
  const getPosition = () => {
    const view = map.getView();
    const [longitude, latitude] = deps.ol.proj.toLonLat(view.getCenter());
    return { longitude, latitude, zoom: view.getZoom() };
  };
  const setPosition = ({ longitude, latitude, zoom }) => {
    map.getView().setCenter(deps.ol.proj.fromLonLat([longitude, latitude]));
    map.getView().setZoom(zoom);
  };
  const shareState = (query, autoRun = true) => {
    const { longitude, latitude, zoom } = getPosition();
    return { query: query ?? (queryMode === "simple" ? simpleQuery(getActiveQuery(), editor.getEngine()) : sharedAdvancedQuery(getActiveQuery(), editor.getEngine())), longitude: ((longitude + 180) % 360 + 360) % 360 - 180, latitude, zoom, endpoint: endpoint.value, heatMode: renderMode.value === "heat", heat: mapController.getHeat(), autoRun };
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
        if (revision === bookmarkRevision) {
          const fragment = sharedFragment();
          const localDraft = storage.getItem(queryStoreKey(editor.getEngine())) === editor.getQuery() || !!fragment && history.state?.podLocalFragment === fragment;
          markLocalFragment(localDraft ? encoded : null, `#s=${encoded}`);
        }
      } catch (error) {
        console.warn("No se pudo actualizar el enlace del marcador", error);
      }
    }, delay);
  };
  map.on("moveend", () => updateBookmark(0));
  map.on("pod:bboxchange", () => { cooldown.sync(); updateBookmark(0); });
  map.on("pod:bboxselectionchange", () => {
    const selected = bboxTool.hasSelection();
    simpleArea.toggleAttribute("data-spatial-override", selected);
    simpleArea.title = selected ? "Zona ignorada mientras BBox, Poly o ALL esté seleccionado. Edita el texto para volver a usar Nominatim." : areaTitle;
    if (selected) simpleArea.setAttribute("aria-description", simpleArea.title);
    else simpleArea.removeAttribute("aria-description");
    clearSearchOutline();
    cooldown.sync();
  });
  for (const name of ["input", "change"]) $("heatCfg").addEventListener(name, () => updateBookmark());
  $("heatReset").addEventListener("click", () => updateBookmark());
  const ui = createUI({ map, status, dataOutput, dataView, overlay, overlayLog, copyButton });
  createShareDialog({ getState: shareState, notify: ui.operation("Compartir"), resolveQuery: (signal) => {
    const areaName = queryMode === "simple" ? getSimpleArea() : "";
    return areaName ? namedSimpleQuery(getActiveQuery(), editor.getEngine(), areaName, signal).then((area) => area.query) : undefined;
  } });
  const { showTab } = createLayout({ map, ol: deps.ol, storage, onTab: ui.tab });
  const showStatus = (...args) => { ui.setStatus(...args); showTab("status"); };
  map.on("pod:bboxerror", (event) => showStatus(`<strong>Zona de búsqueda no válida</strong><br>${esc(event.message)}`, "err"));
  const analysisElements = { ...groupNodes("key onlyKey countMode values valueTools valueSelectedColor valueOtherColor valueHideOthers summary", "analysis"), ...groupNodes("numericEnable numericKey numericErrors numericMin numericMax numericMinValue numericMaxValue regexEnable regexText regexInsensitive regexOnly regexColors"), reset: $("analysisReset") };
  let resultsList = null;
  const analysis = createAnalysis({ elements: analysisElements, getShapeReference: () => mapController.getShapeReference(), onPurge: ({ key, value, mode }) => purgeByTag(key, value, mode), onChange: (options) => { mapController.applyFilters(options); resultsList?.refresh(options); analysis.refreshShapeReference(options); } });
  mapController.onResultsChanged(() => { resultsList.refresh(analysis.options()); analysis.refreshShapeReference(analysis.options(), true); });
  let currentResult = null;
  const getExportIds = () => {
    const selectedResultIndex = mapController.getSelectedResultIndex();
    const geo = currentResult?.geo;
    function* filteredFeatures() {
      for (const feature of mapController.getResultSource()) {
        const index = feature.get("podIndex");
        if (selectedResultIndex !== null && selectedResultIndex !== index) continue;
        if (!mapController.isResultMatch(feature)) continue;
        const original = geo?.features[index];
        if (original) yield original;
      }
    }
    return collectOsmIds(filteredFeatures());
  };
  resultsList = createResultsList({ container: $("analysisPanel").querySelector(".analysis-scroll"), controller: mapController, getIds: getExportIds, notify: ui.operation("IDs") });
  const josm = createJosmExporter({ container: $("josmTools"), sendButton: $("josmSend"), notify: ui.operation("JOSM"), getIds: getExportIds });
  josm.setEngine(getEngine());
  const idsToPod = createIdsToPod({
    anchor: $("josmTools"),
    notify: ui.operation("ToPOD"),
    getIds: getExportIds,
    getPosition,
    receive: (query, position) => {
      const option = [...endpoint.options].find((item) => item.dataset.engine === "overpass");
      if (!option) throw Error("No hay servidor Overpass disponible");
      endpoint.value = option.value;
      endpoint.dispatchEvent(new Event("change"));
      setQueryMode("advanced");
      editor.setQuery(query);
      if (Number.isFinite(position?.longitude) && Number.isFinite(position?.latitude) && Number.isFinite(position?.zoom)) {
        setPosition(position);
        map.updateSize();
      }
      syncPreset();
      showStatus("<strong>Consulta IDsToPOD preparada</strong><br>Pulsa Ejecutar para iniciar la consulta.", "ok");
    }
  });
  const idsPanel = Object.assign(document.createElement("div"), { id: "idsPanel", className: "ids-panel", hidden: true });
  idsPanel.setAttribute("role", "region");
  idsPanel.setAttribute("aria-label", "Acciones con IDs");
  const idsToggle = Object.assign(document.createElement("button"), { id: "idsToggle", type: "button", className: "action-button pod-ids-toggle", title: "Acciones con IDs" });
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
  idsToggle.onclick = () => toggleWithFocus(idsMenu, () => idsActions.find((button) => !button.disabled));
  idsPanel.addEventListener("click", (event) => {
    if (idsActions.includes(event.target)) setPanel(idsMenu);
  });
  const syncIdsToggle = () => {
    idsToggle.disabled = idsActions.every((button) => button.disabled);
    if (idsToggle.disabled && !idsPanel.hidden) setPanel(idsMenu);
  };
  const idsObserver = new MutationObserver(syncIdsToggle);
  idsActions.forEach((button) => idsObserver.observe(button, { attributes: true, attributeFilter: ["disabled"] }));
  syncIdsToggle();
  const preparer = createQueryPreparer({ map, ol: deps.ol, storage, areaStoreKey: STORE.areas, log: ui.log, getCustomBBox, getPolygon, isWorld });
  const overpassRequester = createOverpassRequester(storage, deps.ol);
  let controller;
  let timer;
  let runSeq = 0;
  const overlayButton = $("ovX");
  const setOverlayButton = (cancel) => {
    overlayButton.setAttribute("aria-label", overlayButton.title = cancel ? "Cancelar consulta" : "Cerrar");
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
    showStatus(`<strong>Consulta cancelada</strong><br>${esc(message)}`, "err");
  };
  const elapsed = (start) => {
    const ms = performance.now() - start;
    return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toLocaleString("es-ES", { maximumFractionDigits: 2 })} s`;
  };
  const parseTimestamp = (timestamp) => typeof timestamp === "string" ? Date.parse(timestamp) : NaN;
  const dataAge = (timestamp) => {
    const date = parseTimestamp(timestamp);
    if (!Number.isFinite(date) || date > Date.now()) return "";
    const minutes = Math.floor((Date.now() - date) / 60000);
    if (minutes < 1) return "menos de 1 minuto";
    if (minutes < 60) return `${minutes} minuto${minutes === 1 ? "" : "s"}`;
    const hours = Math.floor(minutes / 60);
    const restMinutes = minutes % 60 ? ` y ${minutes % 60} min` : "";
    if (hours < 24) return `${hours} hora${hours === 1 ? "" : "s"}${restMinutes}`;
    const days = Math.floor(hours / 24);
    return `${days} día${days === 1 ? "" : "s"}` + (hours % 24 ? ` y ${hours % 24} h` : "") + restMinutes;
  };
  const agePrefix = "Antigüedad de los datos OSM: ";
  let ageTimer;
  const refreshDataAge = () => {
    clearTimeout(ageTimer);
    const ageNode = status.querySelector(".pod-status-result > .pod-status-details:last-child");
    if (!ageNode?.textContent.startsWith(agePrefix) || !currentResult) return;
    const timestamp = currentResult.timestamp;
    const date = parseTimestamp(timestamp);
    if (!Number.isFinite(date) || date > Date.now()) return;
    const age = agePrefix + dataAge(timestamp);
    if (ageNode.textContent !== age) ageNode.textContent = age;
    ageTimer = setTimeout(refreshDataAge, 60000 - ((Date.now() - date) % 60000) + 35);
  };
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshDataAge(); });
  const textResult = (result, start, engine) => {
    const time = elapsed(start);
    const format = result.format.toUpperCase();
    ui.selectDataView("raw");
    ui.setStatus(`<strong>Respuesta textual recibida</strong><br>Formato: ${esc(format)} · Tiempo: ${time}`, "ok", engine === "qlever");
    showTab("data");
    ui.log(`Respuesta ${format} recibida\nSin representación en el mapa\nTiempo: ${time}`);
    ui.overlayDone();
  };
  const statusForGeo = (result) => {
    const { format } = new Intl.NumberFormat("es-ES");
    const { postpass, time } = result;
    const featureCount = result.geo.features.length;
    const hasOSM = result.cnt.total && (!postpass || featureCount);
    const hasResults = hasOSM || (postpass && featureCount);
    const resultLabel = hasOSM ? "elementos OSM" : "resultados Postpass";
    const resultCount = hasOSM ? result.cnt.total : featureCount;
    const title = hasResults ? `${format(resultCount)} ${resultLabel}` : "Consulta válida sin resultados";
    const counts = ["Nodos", "Vías", "Relaciones"].map((label, index) => [label, result.cnt[OSM_TYPES[index]]]);
    const age = dataAge(result.timestamp);
    const summary = `<strong>${title}</strong><br>` + (hasOSM ? counts.map(([label, count]) => `${label}: ${format(count)}`).join(" · ") + "<br>" : "") + (!postpass && !hasOSM ? "Elementos OSM: 0 · " : "") + `GeoJSON: ${format(featureCount)}` + (!postpass && !hasOSM ? "<br>" : " · ") + `Tiempo: ${time}` + (age ? `<br>Antigüedad OSM: ${age}` : "");
    const done = [hasResults ? "Mapa actualizado" : `Consulta${postpass ? " Postpass" : ""} completada correctamente`, hasResults ? `${resultCount} ${resultLabel}` : `Sin resultados${postpass ? "" : " OSM"}`, ...(hasOSM ? counts.map(([label, count]) => `${label}: ${count}`) : []), ...(!postpass || hasOSM ? [`GeoJSON: ${featureCount}`] : []), `Tiempo: ${time}`].join("\n");
    return { summary, done };
  };
  const geoResult = (result, start) => {
    const { postpass } = result;
    currentResult = { ...result, time: elapsed(start) };
    josm.setData(true);
    analysis.setData(result.geo, { silent: true });
    ui.log(`${postpass ? "GeoJSON recibido" : "Conversión GeoJSON completada"}\nDibujando ${result.geo.features.length} entidades GeoJSON…`);
    mapController.draw(result.geo, { filters: analysis.options() });
    idsToPod.setData(true);
    resultsList.setData(result.geo, analysis.options());
    const { summary, done } = statusForGeo(currentResult);
    ui.setStatus(summary, "ok");
    refreshDataAge();
    showTab("status");
    ui.log(done);
    ui.overlayDone();
  };
  const purgeItems = (selected, description) => {
    if (!currentResult || busy || !selected.length) return;
    try {
      const change = purgeResult(currentResult, selected);
      if (!change) return;
      const { result, indices, removed } = change;
      currentResult = result;
      analysis.setData(result.geo, { silent: true, preserveFilters: true });
      const filters = analysis.options();
      if (indices.length > 100) mapController.draw(result.geo, { fitBounds: false, filters });
      else mapController.purge(indices, result.geo, filters);
      resultsList.replaceData(result.geo, filters);
      analysis.refreshShapeReference(filters, true);
      ui.setResultData(result);
      const loaded = result.geo.features.length > 0;
      josm.setData(loaded);
      idsToPod.setData(loaded);
      overpassRequester.clearCache();
      ui.setStatus(statusForGeo(result).summary, "ok");
      refreshDataAge();
      ui.log(`Purgado de POD: ${description} · ${indices.length} entidades GeoJSON · ${removed} objetos de la respuesta`);
    } catch (error) {
      ui.setStatus(`<strong>No se pudo purgar</strong><br>${esc(error.message || String(error))}`, "err");
    }
  };
  mapController.onPurge((index) => {
    const feature = currentResult?.geo?.features[index];
    const identifier = getIdentifier(feature);
    if (!identifier) return;
    purgeItems([index], `${identifier.type}/${identifier.id}`);
  });
  const purgeByTag = (key, value, mode = "value") => {
    const geo = currentResult?.geo;
    if (!geo || busy || !key) return;
    const indices = [];
    for (let i = 0; i < geo.features.length; i++) {
      const tags = featureTags(geo.features[i]);
      if (value === undefined ? Object.prototype.hasOwnProperty.call(tags, key) : matchesTagValue(tags, key, value, mode)) indices.push(i);
    }
    purgeItems(indices, value === undefined ? `key ${key}` : `${key}=${value || "(vacío)"}`);
  };
  const run = async () => {
    if (busy || cooldown.locked()) return;
    const runId = ++runSeq;
    const runMode = queryMode;
    const runTypes = getSimpleTypes();
    const areaName = runMode === "simple" ? getSimpleArea() : "";
    const outlineRevision = areaRevision;
    const queryText = getActiveQuery();
    const engine = editor.getEngine();
    const textOnly = runMode === "advanced" && isTextOnlyQuery(queryText, engine);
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
      const namedArea = areaName ? await namedSimpleQuery(queryText, engine, areaName, active.signal, ui.log, true, runTypes) : null;
      const namedQuery = namedArea?.query ?? null;
      const template = runMode === "simple" ? namedQuery ?? buildSimpleTemplate(queryText, engine, runTypes) : null;
      const sharedQuery = runMode === "simple" ? namedQuery ?? simpleQuery(queryText, engine, runTypes) : sharedAdvancedQuery(queryText, engine);
      const query = normalizeIdLists(runMode === "simple" ? sharedQuery : await preparer.prep(queryText, active.signal, engine), engine);
      if (runId !== runSeq) return;
      active.signal.throwIfAborted();
      if (namedArea && outlineRevision === areaRevision) {
        if (!searchOutline.show(namedArea.geometry)) ui.log("Contorno de la zona no disponible; la consulta mantiene su relación OSM.");
      }
      if (template !== null && editor.getQuery() !== template) editor.setQuery(template);
      if (engine === "overpass") {
        const timeout = query.match(/\[\s*timeout\s*:\s*(\d+)\s*\]/i);
        if (timeout) timer = setTimeout(() => active.abort(abortError("Tiempo de espera agotado")), Number(timeout[1]) * 1000);
      }
      ui.log(`Consulta ${MODE_LABELS[engine]} preparada\nEnviando consulta…`);
      const body = new URLSearchParams({ data: query });
      if (textOnly) body.set("options[geojson]", "false");
      bookmarkRun = { query: sharedQuery, endpoint: url };
      updateBookmark(0);
      cooldown.start(queryText, url, runMode, areaName, runTypes);
      const response = await overpassRequester.read(url, body, active.signal);
      if (runId !== runSeq) return;
      active.signal.throwIfAborted();
      clearTimeout(timer);
      timer = null;
      ui.log(`Respuesta recibida: HTTP ${response.status}${response.cached ? " (caché)" : ""}\nProcesando respuesta…`);
      const result = await processResponseAsync(response, engine, query, textOnly, runMode === "simple", active.signal, ui.log);
      if (runId !== runSeq) return;
      active.signal.throwIfAborted();
      if (!result.textOnly && !Array.isArray(result.geo?.features)) throw Error("GeoJSON no válido");
      overpassRequester.remember(url, body, response);
      map.getView().cancelAnimations();
      mapController.clear();
      currentResult = null;
      ui.clearOperation();
      idsToPod.setData(false);
      josm.reset();
      analysis.clear();
      resultsList.clear();
      ui.setResultData(result, query);
      if (result.textOnly) {
        textResult(result, start, engine);
        return;
      }
      const rebase = cooldown.locked();
      geoResult(result, start);
      if (namedArea && outlineRevision === areaRevision && !result.geo.features.length) searchOutline.fit();
      cooldown.rebaseAfterFit(queryText, url, rebase, runMode, areaName, runTypes);
    } catch (error) {
      if (runId !== runSeq) return;
      ui.overlayClose();
      const cancelled = error?.name === "AbortError";
      const message = error?.message || (cancelled ? "Consulta cancelada" : String(error));
      const info = cancelled ? null : error?.overpass;
      const html = cancelled ? `<strong>Consulta cancelada</strong><br>${esc(message)}` : info ? errorStatusHtml(info, message) : `<strong>Error</strong><br>${esc(message).replace(/\n/g, "<br>")}`;
      ui.setStatus(html, "err");
      ui.log("ERROR: " + (info?.raw || message));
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
  const syncEngine = (engine) => {
    if (engine === editor.getEngine()) return false;
    restoreQuery(() => editor.setMode(engine));
    renderPresets();
    return true;
  };
  endpoint.onchange = () => {
    if (busy) stop("Consulta cancelada al cambiar de servidor");
    const next = getEngine();
    const fragment = sharedFragment();
    if (fragment) markLocalFragment(fragment);
    if (syncEngine(next)) {
      showStatus(`Modo <strong>${MODE_LABELS[next]}</strong> listo para ejecutar.`);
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
  const dismissOverlay = () => busy ? stop("Consulta cancelada por el usuario") : ui.overlayClose();
  overlayButton.onclick = dismissOverlay;
  copyButton.onclick = ui.copy;
  runButton.onclick = run;
  document.addEventListener("keydown", (event) => {
    if (!overlay.hidden && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      dismissOverlay();
      return;
    }
    if ((event.ctrlKey || event.metaKey || ($("simpleQueryRow").contains(event.target) && !$("simpleTypes").contains(event.target) && !$("queryAreaControls").contains(event.target))) && event.key === "Enter" && !event.isComposing && !document.querySelector("dialog[open]")) {
      event.preventDefault();
      event.stopPropagation();
      run();
    }
  }, true);
  ui.show();
  const restoreShared = async () => {
    const fragment = sharedFragment();
    if (!fragment) return;
    try {
      const shared = await decodeShare(fragment);
      const localEndpoint = history.state?.podLocalFragment === fragment && history.state?.podLocalEndpoint;
      const localBookmark = !!localEndpoint && [...endpoint.options].some((option) => option.value === localEndpoint);
      if (localBookmark && endpoint.value !== localEndpoint) {
        endpoint.value = localEndpoint;
        endpoint.dispatchEvent(new Event("change"));
      }
      const localDraft = localBookmark && (endpoint.value !== shared.endpoint || storage.getItem(queryStoreKey(getEngine())) !== null && editor.getQuery() !== shared.query);
      if (!localDraft) {
        if (![...endpoint.options].some((option) => option.value === shared.endpoint)) throw Error("El servidor compartido no está disponible");
        endpoint.value = shared.endpoint;
        syncEngine(getEngine());
        restoreQuery(() => editor.setQuery(shared.query));
        simpleEditor.setQuery("");
        simpleArea.value = "";
      }
      setQueryMode("advanced");
      mapController.setHeat(shared.heat);
      renderMode.value = shared.heatMode ? "heat" : "normal";
      mapController.heatUI();
      mapController.render();
      setPosition(shared);
      mapController.bboxTool.clear();
      map.updateSize();
      josm.setEngine(editor.getEngine());
      syncPreset();
      if (localDraft) {
        markLocalFragment(null, location.pathname + location.search);
        showStatus("<strong>Consulta personal restaurada</strong><br>Preparada para ejecutar", "ok");
        return;
      }
      showStatus(`<strong>Consulta compartida restaurada</strong><br>${shared.autoRun ? "Ejecutando automáticamente…" : "Preparada para ejecutar"}`, "ok");
      if (shared.autoRun) requestAnimationFrame(() => run());
    } catch (error) {
      showStatus(`<strong>Enlace compartido inválido</strong><br>${esc(error.message || String(error))}`, "err");
    }
  };
  void restoreShared();
};
export const boot = async (signal) => {
  const button = $("runBtn");
  const status = $("status");
  const query = $("query");
  const fallback = query.querySelector("textarea");
  if (fallback) fallback.value = fallback.value.trim().replace(/^[ \t]+/gm, "");
  const deps = await loadDependencies();
  signal.throwIfAborted();
  initializeApp(deps);
  button.disabled = false;
  status.textContent = "Pulsa Ejecutar o Ctrl+Intro para ejecutar la consulta.";
};
