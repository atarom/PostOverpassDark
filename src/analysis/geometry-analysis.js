import { createNumericHistogram } from "./numeric-histogram.js";
import { shapeDescriptors } from "./shape-analysis.js";
const R = 6371008.8;
const RAD = Math.PI / 180;
const MODES = [{ key: "length", label: "Longitud", unit: "m" }, { key: "area", label: "Superficie", unit: "m²" }, { key: "perimeter", label: "Perímetro", unit: "m" }, { key: "vertices", label: "Vértices", unit: "" }, { key: "shape", label: "Forma", unit: "" }];
const BASIC_MODES = MODES.slice(0, 4);
const format = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 2 });
const validPoint = (point) => Array.isArray(point) && point.length >= 2 && Number.isFinite(point[0]) && Number.isFinite(point[1]) && Math.abs(point[1]) <= 90;
const distance = (a, b) => {
  if (!validPoint(a) || !validPoint(b)) return NaN;
  const latA = a[1] * RAD;
  const latB = b[1] * RAD;
  const dLat = latB - latA;
  const dLon = (b[0] - a[0]) * RAD;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(latA) * Math.cos(latB) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(Math.max(0, h))));
};
const samePoint = (a, b) => a[0] === b[0] && a[1] === b[1];
const pathLength = (points, closed = false) => {
  if (!Array.isArray(points) || points.length < 2) return NaN;
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const d = distance(points[i - 1], points[i]);
    if (!Number.isFinite(d)) return NaN;
    total += d;
  }
  if (closed && !samePoint(points[0], points.at(-1))) {
    const last = distance(points.at(-1), points[0]);
    if (!Number.isFinite(last)) return NaN;
    total += last;
  }
  return total;
};
const ringArea = (ring) => {
  if (!Array.isArray(ring) || ring.length < 3) return NaN;
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    if (!validPoint(a) || !validPoint(b)) return NaN;
    let lon = (b[0] - a[0]) * RAD;
    lon = ((lon + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
    sum += lon * (2 + Math.sin(a[1] * RAD) + Math.sin(b[1] * RAD));
  }
  return Math.abs(sum * R * R / 2);
};
const ringVertices = (points) => Array.isArray(points) && points.length ? points.length - (points.length > 1 && samePoint(points[0], points.at(-1)) ? 1 : 0) : 0;
const polygonMetrics = (rings) => {
  if (!Array.isArray(rings) || !rings.length) return null;
  let area = 0;
  let perimeter = 0;
  let vertices = 0;
  for (let i = 0; i < rings.length; i++) {
    const a = ringArea(rings[i]);
    const p = pathLength(rings[i], true);
    const v = ringVertices(rings[i]);
    if (!Number.isFinite(a) || !Number.isFinite(p) || v < 3) return null;
    area += i === 0 ? a : -a;
    perimeter += p;
    vertices += v;
  }
  return { area: Math.max(0, area), perimeter, vertices };
};
const geometryMetrics = (geometry) => {
  const result = { length: NaN, area: NaN, perimeter: NaN, vertices: NaN };
  if (!geometry || typeof geometry !== "object") return result;
  const { type, coordinates } = geometry;
  if (type === "Point" && validPoint(coordinates)) result.vertices = 1;
  if (type === "MultiPoint" && Array.isArray(coordinates) && coordinates.length && coordinates.every(validPoint)) result.vertices = coordinates.length;
  if (type === "LineString" || type === "MultiLineString") {
    const lines = type === "LineString" ? [coordinates] : coordinates;
    if (!Array.isArray(lines) || !lines.length) return result;
    let length = 0;
    let vertices = 0;
    for (const line of lines) {
      const value = pathLength(line);
      if (!Number.isFinite(value)) return result;
      length += value;
      vertices += ringVertices(line);
    }
    result.length = length;
    result.vertices = vertices;
  }
  if (type === "Polygon" || type === "MultiPolygon") {
    const polygons = type === "Polygon" ? [coordinates] : coordinates;
    if (!Array.isArray(polygons) || !polygons.length) return result;
    let area = 0;
    let perimeter = 0;
    let vertices = 0;
    for (const polygon of polygons) {
      const item = polygonMetrics(polygon);
      if (!item || !Number.isFinite(item.area) || !Number.isFinite(item.perimeter)) return result;
      area += item.area;
      perimeter += item.perimeter;
      vertices += item.vertices;
    }
    result.area = area;
    result.perimeter = perimeter;
    result.vertices = vertices;
  }
  if (type === "GeometryCollection" && Array.isArray(geometry.geometries)) {
    for (const part of geometry.geometries) {
      const item = geometryMetrics(part);
      for (const { key } of BASIC_MODES) if (Number.isFinite(item[key])) result[key] = (Number.isNaN(result[key]) ? 0 : result[key]) + item[key];
    }
  }
  return result;
};
const bound = (list, target, inclusive = false) => {
  let low = 0;
  let high = list.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (list[mid] < target || inclusive && list[mid] === target) low = mid + 1;
    else high = mid;
  }
  return low;
};
const element = (tag, properties = {}, attributes = {}) => {
  const node = Object.assign(document.createElement(tag), properties);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
};
const rangeControls = (text) => {
  const label = element("label");
  const output = element("output");
  const input = element("input", { type: "range" });
  label.append(text, output);
  return [label, output, input];
};
const selectControls = (text, choices) => {
  const label = element("label", { textContent: text });
  const select = element("select");
  for (const [value, textContent] of choices) select.append(element("option", { value, textContent }));
  label.append(select);
  return [label, select];
};
export const createGeometryAnalysis = ({ anchor, onChange, getShapeReference }) => {
  const details = element("details", { className: "analysis-box pod-geometry" });
  const summary = element("summary", { textContent: "Geometría", className: "pod-filter-summary" });
  const body = element("div", { className: "analysis-body" });
  const tabs = element("div", { className: "pod-geometry-tabs" }, { role: "tablist", "aria-label": "Tipo de medida geométrica" });
  const panel = element("div", { id: "podGeometryPanel" }, { role: "tabpanel", "aria-label": "Distribución geométrica" });
  const enabled = element("input", { type: "checkbox" }, { "aria-label": "Activar Geometría" });
  summary.prepend(enabled);
  const resetButton = element("button", { type: "button", textContent: "Restablecer" });
  const status = element("div", { className: "pod-geometry-status" });
  const statusLine = element("div", { className: "pod-geometry-statusline" });
  statusLine.append(status, resetButton);
  const hiddenAnchor = element("input", { type: "hidden", value: "length" });
  const [minLabel, minOutput, minInput] = rangeControls("Mínimo ");
  const [maxLabel, maxOutput, maxInput] = rangeControls("Máximo ");
  const shapeTools = element("div", { className: "pod-shape-tools", hidden: true });
  const [shapeTypeLabel, shapeType] = selectControls("Índice de forma", [["anomaly", "Anomalías adaptativas"], ["compactness", "Compacidad"], ["irregularity", "Irregularidad"]]);
  const [scopeLabel, scope] = selectControls("Comparar con", [["all", "Todos los polígonos"], ["filtered", "Otros filtros activos"]]);
  const [sensitivityLabel, sensitivity] = selectControls("Sensibilidad", [1, 5, 10, 20].map((value) => [String(value), `Hasta el ${value} % más atípico`]));
  sensitivity.value = "5";
  const shapeHint = element("div", { className: "pod-shape-hint", textContent: "Se comparan las formas del conjunto cargado. Una forma atípica no implica un error OSM." });
  shapeTools.append(shapeTypeLabel, scopeLabel, sensitivityLabel, shapeHint);
  panel.append(shapeTools, statusLine, hiddenAnchor, minLabel, minInput, maxLabel, maxInput);
  body.append(tabs, panel);
  details.append(summary, body);
  anchor.closest("details").after(details);
  let collection = { features: [] };
  let metrics = null;
  let histogramSource = { features: [] };
  let sorted = {};
  let rangeState = {};
  let pendingShapeRange = null;
  let mode = "length";
  const isAnomaly = () => mode === "shape" && shapeType.value === "anomaly";
  let frame = 0;
  let shapeFrame = 0;
  let shapeTimer = 0;
  let shapeWorker = null;
  let shapeVersion = 0;
  let packedShapes = null;
  let shapeComputed = false;
  let shapeBuilding = false;
  let shapeScores = null;
  let shapeReasons = null;
  let shapeCount = 0;
  let shapeReferenceCount = 0;
  let shapeReferenceSignature = null;
  let startingShapeModel = false;
  const stopModel = () => {
    clearTimeout(shapeTimer);
    shapeTimer = 0;
    shapeWorker?.terminate();
    shapeWorker = null;
  };
  const cancelShape = () => {
    cancelAnimationFrame(shapeFrame);
    shapeFrame = 0;
    stopModel();
    shapeVersion++;
  };
  const buildShape = () => {
    if (shapeComputed || shapeBuilding) return;
    ensureMetrics();
    shapeBuilding = true;
    const features = collection.features || [];
    packedShapes = new Float64Array(features.length * 4).fill(NaN);
    const compact = new Float64Array(features.length).fill(NaN);
    const irregular = new Float64Array(features.length).fill(NaN);
    let index = 0;
    let completed = 0;
    const version = shapeVersion;
    const step = () => {
      if (version !== shapeVersion) return;
      const start = performance.now();
      while (index < features.length && performance.now() - start < 9) {
        const i = index++;
        const item = shapeDescriptors(features[i]?.geometry, metrics.area[i], metrics.perimeter[i], metrics.vertices[i]);
        if (!item) continue;
        packedShapes.set(item, i * 4);
        compact[i] = Math.exp(item[0]);
        irregular[i] = Math.exp(item[1]);
        completed++;
      }
      status.textContent = `Analizando formas… ${format.format(index)} / ${format.format(features.length)}`;
      if (index < features.length) shapeFrame = requestAnimationFrame(step);
      else {
        shapeFrame = 0;
        shapeBuilding = false;
        shapeComputed = true;
        shapeCount = completed;
        shapeValues.compactness = compact;
        shapeValues.irregularity = irregular;
        if (isAnomaly()) requestModel();
        else updateShapeView();
      }
    };
    shapeFrame = requestAnimationFrame(step);
  };
  const shapeValues = {};
  const requestModel = () => {
    if (!shapeComputed || !packedShapes || !collection.features.length) return;
    stopModel();
    const version = ++shapeVersion;
    const reference = scope.value === "filtered" ? getShapeReference?.() || null : null;
    shapeValues.anomaly = null;
    shapeScores = null;
    shapeReasons = null;
    if (isAnomaly()) {
      metrics.shape = null;
      sorted.shape = null;
      histogram.clear();
      syncMode();
      startingShapeModel = true;
      try { emit(); } finally { startingShapeModel = false; }
    }
    status.textContent = "Calculando patrones habituales…";
    let worker;
    try { worker = new Worker(new URL("./shape-worker.js", import.meta.url), { type: "module" }); }
    catch { status.textContent = "El navegador no permite calcular anomalías."; return; }
    shapeWorker = worker;
    worker.onmessage = ({ data }) => {
      if (version !== shapeVersion) return;
      worker.terminate();
      shapeWorker = null;
      if (data.error) { status.textContent = `Error al calcular formas: ${data.error}`; return; }
      shapeScores = data.scores;
      shapeReasons = data.reasons;
      shapeReferenceCount = data.size;
      shapeValues.anomaly = shapeScores;
      if (isAnomaly()) updateShapeView();
    };
    worker.onerror = () => {
      if (version !== shapeVersion) return;
      worker.terminate();
      shapeWorker = null;
      status.textContent = "No se pudieron calcular las anomalías.";
    };
    worker.postMessage({ id: version, values: packedShapes, reference });
  };
  const updateShapeView = () => {
    if (mode !== "shape" || !shapeComputed) return;
    const source = shapeValues[shapeType.value];
    if (!source) { status.textContent = "Calculando patrones habituales…"; return; }
    metrics.shape = source;
    sorted.shape = null;
    delete rangeState.shape;
    histogram.clear();
    const restored = pendingShapeRange?.type === shapeType.value ? pendingShapeRange.range : undefined;
    pendingShapeRange = null;
    syncMode(restored);
    emit();
  };
  const buttons = MODES.map((entry, index) => {
    const button = element("button", { type: "button", className: "pod-geometry-tab", id: `podGeomTab${index}`, textContent: ["Long.", "Sup.", "Perím.", "Vért.", "Forma"][index], title: entry.label }, { role: "tab", "aria-controls": panel.id, "aria-label": entry.label });
    tabs.append(button);
    return button;
  });
  const ensureMetrics = () => {
    if (metrics) return;
    const features = collection.features || [];
    metrics = Object.fromEntries(BASIC_MODES.map(({ key }) => [key, new Float64Array(features.length).fill(NaN)]));
    for (let i = 0; i < features.length; i++) {
      const item = geometryMetrics(features[i]?.geometry);
      for (const entry of BASIC_MODES) metrics[entry.key][i] = item[entry.key];
    }
    histogramSource = { features: Array.from({ length: features.length }, (_, i) => i) };
  };
  const getSorted = () => {
    ensureMetrics();
    if (!metrics[mode]) return [];
    if (!sorted[mode]) sorted[mode] = Array.from(metrics[mode]).filter(Number.isFinite).sort((a, b) => a - b);
    return sorted[mode];
  };
  const histogram = createNumericHistogram({ anchor: hiddenAnchor, minInput, maxInput, getCollection: () => histogramSource, getValue: (index, key) => metrics?.[key]?.[index] ?? NaN, formatter: format, onRange: () => { updateOutputs(); updateStatus(); emitFrame(); } });
  const options = () => ({ geometryEnabled: Boolean(enabled.checked && metrics?.[mode] && getSorted().length), geometryValues: metrics?.[mode] || null, geometryMode: mode, geometryShapeType: mode === "shape" ? shapeType.value : "", geometryReasons: isAnomaly() ? shapeReasons : null, geometryMin: Number(minInput.value), geometryMax: Number(maxInput.value) });
  const emit = () => onChange?.();
  const emitFrame = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(emit); };
  const display = (value) => {
    const unit = isAnomaly() ? "%" : MODES.find((entry) => entry.key === mode).unit;
    return `${format.format(value)}${unit ? " " + unit : ""}`;
  };
  const updateOutputs = () => {
    const range = [Number(minInput.value), Number(maxInput.value)];
    minOutput.textContent = display(range[0]);
    maxOutput.textContent = display(range[1]);
    if (metrics) rangeState[mode] = range;
  };
  const updateStatus = () => {
    if (mode === "shape" && (!shapeComputed || shapeType.value === "anomaly" && !shapeScores)) return;
    const list = getSorted();
    if (isAnomaly() && shapeReferenceCount < 30) {
      status.textContent = `Se necesitan 30 polígonos de referencia como mínimo (${format.format(shapeReferenceCount)}).`;
      return;
    }
    const inside = bound(list, Number(maxInput.value), true) - bound(list, Number(minInput.value));
    status.textContent = mode === "shape" ? `${format.format(shapeCount)} polígonos · ${shapeType.value === "anomaly" ? `${format.format(shapeReferenceCount)} referencia · ` : ""}${format.format(inside)} en rango` : `${format.format(list.length)} geometrías medibles · ${format.format(inside)} en el rango`;
  };
  const syncMode = (restored) => {
    buttons.forEach((button, i) => {
      const active = MODES[i].key === mode;
      button.classList.toggle("on", active);
      button.setAttribute("aria-selected", String(active));
      button.tabIndex = active ? 0 : -1;
    });
    hiddenAnchor.value = mode;
    shapeTools.hidden = mode !== "shape";
    scopeLabel.hidden = sensitivityLabel.hidden = !isAnomaly();
    const list = getSorted();
    const min = isAnomaly() ? 0 : list[0] ?? 0;
    const max = isAnomaly() ? 100 : list.at(-1) ?? 0;
    const range = restored || (isAnomaly() ? [Math.max(min, 100 - Number(sensitivity.value)), 100] : rangeState[mode] || [min, max]);
    for (const input of [minInput, maxInput]) {
      input.min = String(min);
      input.max = String(max);
      input.step = mode === "vertices" ? "1" : "any";
      input.disabled = !list.length || max === min;
    }
    minInput.value = String(Math.max(min, Math.min(max, range[0])));
    maxInput.value = String(Math.max(min, Math.min(max, range[1])));
    if (Number(minInput.value) > Number(maxInput.value)) maxInput.value = minInput.value;
    enabled.disabled = !list.length;
    updateOutputs();
    updateStatus();
    histogram.refresh();
  };
  buttons.forEach((button, i) => {
    button.onclick = () => {
      mode = MODES[i].key;
      ensureMetrics();
      if (mode === "shape") {
        if (!shapeComputed) buildShape();
        else if (shapeType.value === "anomaly" && !shapeScores) requestModel();
      }
      syncMode();
      emit();
    };
    button.onkeydown = (event) => {
      let next;
      if (event.key === "ArrowRight") next = (i + 1) % buttons.length;
      else if (event.key === "ArrowLeft") next = (i + buttons.length - 1) % buttons.length;
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = buttons.length - 1;
      else return;
      event.preventDefault();
      buttons[next].click();
      buttons[next].focus();
    };
  });
  details.addEventListener("toggle", () => {
    if (!details.open) return;
    ensureMetrics();
    if (mode === "shape") buildShape();
    syncMode();
    emit();
  });
  shapeType.onchange = () => {
    pendingShapeRange = null;
    if (shapeType.value === "anomaly" && shapeComputed && !shapeScores) requestModel();
    else updateShapeView();
    syncMode();
  };
  scope.onchange = () => {
    shapeReferenceSignature = null;
    if (isAnomaly() && shapeComputed) requestModel();
  };
  sensitivity.onchange = () => { pendingShapeRange = null; if (isAnomaly() && shapeScores) { syncMode(); emit(); } };
  enabled.onchange = emit;
  const sliderInput = (left) => {
    if (Number(minInput.value) > Number(maxInput.value)) {
      if (left) maxInput.value = minInput.value;
      else minInput.value = maxInput.value;
    }
    updateOutputs();
    updateStatus();
    histogram.redraw();
    emitFrame();
  };
  minInput.oninput = () => sliderInput(true);
  maxInput.oninput = () => sliderInput(false);
  const reset = (notify = false) => {
    cancelAnimationFrame(frame);
    enabled.checked = false;
    rangeState = {};
    pendingShapeRange = null;
    if (metrics && details.open) syncMode();
    if (notify) emit();
  };
  resetButton.onclick = () => reset(true);
  const setData = (next, { preserveFilters = false } = {}) => {
    const wasEnabled = preserveFilters && enabled.checked;
    pendingShapeRange = preserveFilters && mode === "shape" && rangeState.shape ? { type: shapeType.value, range: rangeState.shape.slice() } : null;
    cancelAnimationFrame(frame);
    cancelShape();
    packedShapes = null;
    shapeScores = null;
    shapeReasons = null;
    shapeComputed = false;
    shapeBuilding = false;
    shapeCount = 0;
    shapeReferenceCount = 0;
    shapeReferenceSignature = null;
    Object.keys(shapeValues).forEach((key) => delete shapeValues[key]);
    collection = next?.type === "FeatureCollection" && Array.isArray(next.features) ? next : { features: [] };
    metrics = null;
    sorted = {};
    rangeState = preserveFilters ? { ...rangeState } : {};
    enabled.checked = wasEnabled;
    histogram.clear();
    if (details.open || wasEnabled) { ensureMetrics(); if (mode === "shape") buildShape(); syncMode(); }
    else status.textContent = "Abre el grupo para calcular las medidas.";
  };
  setData(null);
  const invalidateShapeReference = () => {
    if (shapeScores && metrics?.shape === shapeScores) {
      metrics.shape = null;
      sorted.shape = null;
    }
    shapeValues.anomaly = null;
    shapeScores = null;
    shapeReasons = null;
    shapeReferenceCount = 0;
  };
  const refreshReference = (opts = {}, force = false) => {
    if (scope.value !== "filtered" || !shapeComputed) return;
    const selected = opts.selectedValue !== null && opts.selectedValue !== undefined;
    const onlyValue = selected && opts.hideOtherValues;
    const onlyRegex = !selected && opts.regexEnabled && opts.regexOnly;
    const numeric = opts.numericEnabled && opts.numericKey && !opts.numericShowErrors;
    const outliers = opts.outlierMode === "only";
    const spatial = opts.spatialEnabled && (opts.spatialDisplay === "isolated" || opts.spatialDisplay === "normal");
    const signature = [opts.onlySelectedKey && opts.selectedKey || null, onlyValue ? opts.selectedKey : null, onlyValue ? opts.selectedValue : null, onlyValue ? opts.countMode : null, onlyRegex ? opts.selectedKey : null, Boolean(onlyRegex), onlyRegex ? opts.regexMatches : null, numeric || outliers ? opts.numericKey : null, numeric ? Number(opts.numericMin) || 0 : null, numeric ? Number(opts.numericMax) || 0 : null, outliers ? Number(opts.outlierMin) || 0 : null, outliers ? Number(opts.outlierMax) || 0 : null, spatial ? opts.spatialDisplay : null, spatial ? Number(opts.spatialThreshold) || 0 : null, spatial ? opts.spatialScores : null];
    if (startingShapeModel) { shapeReferenceSignature = signature; return; }
    if (!force && shapeReferenceSignature && signature.every((value, index) => value === shapeReferenceSignature[index])) return;
    shapeReferenceSignature = signature;
    if (shapeWorker) shapeVersion++;
    stopModel();
    if (isAnomaly()) {
      shapeTimer = setTimeout(() => {
        shapeTimer = 0;
        if (isAnomaly() && scope.value === "filtered") requestModel();
        else invalidateShapeReference();
      }, 300);
    } else invalidateShapeReference();
  };
  return { options, reset, setData, refreshReference };
};
