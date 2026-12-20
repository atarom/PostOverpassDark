import { createVirtualValues } from "./virtual-values.js";
import { createKeyPurge } from "./purge-controls.js";
import { createCountCopier } from "./copy-values.js";
import { createNumericHistogram } from "./numeric-histogram.js";
import { createGeometryAnalysis } from "./geometry-analysis.js";
import { createSpatialIsolation } from "./spatial-isolation.js";
import { createOutlierAnalysis } from "./outlier-analysis.js";
import { runRegex } from "./regex-job.js";
const PALETTE = ["#e6194b","#3cb44b","#ffe119","#4363d8","#f58231","#911eb4","#46f0f0","#f032e6","#bcf60c","#fabebe","#008080","#e6beff","#9a6324","#fffac8","#800000","#aaffc3","#808000","#ffd8b1","#000075","#808080","#ffffff","#000000"];
const RESERVED = new Set(["id","type","relations","meta","osm_id","osm_type","osm_url"]);
const isObject = (value) => value && typeof value === "object" && !Array.isArray(value);
export const featureTags = (feature) => {
  const properties = feature?.properties || {};
  if (isObject(properties.tags)) return properties.tags;
  if (!Object.keys(properties).some((key) => key.startsWith("@"))) return {};
  return Object.fromEntries(Object.entries(properties).filter(([key, value]) => value != null && !key.startsWith("@") && !RESERVED.has(key)));
};
const textValue = (value) => typeof value === "string" ? value.trim() : value == null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
export const numericValue = (value) => {
  const text = textValue(value).replace(",", ".");
  if (!text) return NaN;
  const number = Number(text);
  return Number.isFinite(number) ? number : NaN;
};
const own = (value, key) => Boolean(key) && Object.hasOwn(value, key);
const tagValueParts = (value, mode = "value") => {
  const raw = textValue(value);
  return mode === "word" ? raw.normalize("NFC").match(/\p{L}[\p{L}\p{M}\p{N}]*/gu) || [] : mode === "semicolon" ? raw.split(";").map((item) => item.trim()).filter(Boolean) : [raw];
};
export const matchesTagValue = (tags, key, selectedValue, mode = "value") => own(tags, key) && tagValueParts(tags[key], mode).includes(selectedValue);
const byCount = (a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "es");
export const countTagValues = (collection, selected, mode = "value") => {
  const counts = new Map();
  for (const feature of collection?.features || []) {
    const tags = featureTags(feature);
    if (!own(tags, selected)) continue;
    for (const item of tagValueParts(tags[selected], mode)) counts.set(item, (counts.get(item) || 0) + 1);
  }
  return [...counts].sort(byCount);
};
const analyzeCollection = (collection) => {
  const counts = new Map();
  const numeric = new Map();
  for (const feature of collection?.features || []) {
    const tags = featureTags(feature);
    for (const [key, value] of Object.entries(tags)) {
      counts.set(key, (counts.get(key) || 0) + 1);
      const number = numericValue(value);
      if (Number.isFinite(number)) {
        const stat = numeric.get(key);
        if (stat) { stat.min = Math.min(stat.min, number); stat.max = Math.max(stat.max, number); stat.count++; }
        else numeric.set(key, { min: number, max: number, count: 1 });
      }
    }
  }
  const keys = [...counts].sort(byCount);
  const numericKeys = [...numeric].sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0], "es")).map(([key, stat]) => [key, stat.min, stat.max, stat.count]);
  return { keys, numericKeys };
};
const splitRegexPatterns = (raw) => String(raw).split(/\r\n?|\n/).map((value) => value.trim()).filter(Boolean);
export const createAnalysis = ({ elements, onChange, onPurge, getShapeReference }) => {
  const { key, onlyKey, countMode, values, valueTools, valueSelectedColor, valueOtherColor, valueHideOthers, summary, numericEnable, numericKey, numericErrors, numericMin, numericMax, numericMinValue, numericMaxValue, regexEnable, regexText, regexInsensitive, regexOnly, regexColors, reset } = elements;
  createKeyPurge({ select: key, onPurge: (name) => onPurge?.({ key: name }) });
  const compactLabel = (input, value) => {
    const label = input.closest("label");
    const text = [...label.childNodes].find((node) => node.nodeType === 3);
    if (text) text.textContent = ` ${value}`;
  };
  const compactSection = (input, title) => {
    const label = input.closest("label");
    const head = label.closest("details").querySelector("summary");
    head.textContent = title;
    head.classList.add("pod-filter-summary");
    input.setAttribute("aria-label", `Activar ${title}`);
    head.prepend(input);
    label.remove();
  };
  compactSection(regexEnable, "Regex");
  compactSection(numericEnable, "Numérico");
  compactLabel(onlyKey, "Solo key");
  compactLabel(valueHideOthers, "Ocultar otros");
  compactLabel(regexInsensitive, "Ignorar mayús.");
  compactLabel(regexOnly, "Solo coincid.");
  compactLabel(numericErrors, "Mostrar fuera");
  const regexElement = (tag, name, props = {}, label) => {
    const node = Object.assign(document.createElement(tag), { className: `pod-regex-${name}`, ...props });
    if (label) node.setAttribute("aria-label", label);
    return node;
  };
  regexColors.before(regexElement("div", "head", { innerHTML: "<span>Expresión regular</span><span>Color</span>" }));
  const regexAdd = regexElement("button", "add", { type: "button", textContent: "+ Añadir regex" });
  const regexAction = regexElement("button", "add", { type: "button", hidden: true });
  const regexStatus = regexElement("div", "count", { hidden: true });
  regexStatus.setAttribute("role", "status");
  regexColors.after(regexAdd, regexAction, regexStatus);
  const regexField = (row) => row.querySelector(".pod-regex-input");
  const regexColor = (row) => row.querySelector("input[type=color]");
  const usedColors = () => new Set([...regexColors.querySelectorAll("input[type=color]")].map((item) => item.value));
  const valuesLabel = values.previousElementSibling;
  valuesLabel.textContent = "Valores únicos";
  valuesLabel.classList.add("analysis-box");
  let collection = { type: "FeatureCollection", features: [] };
  let info = { keys: [], numericKeys: [] };
  const keyCopier = createCountCopier({ label: key.previousElementSibling, keys: true, getContext: () => ({ total: collection.features.length }) });
  const valueCopier = createCountCopier({ label: valuesLabel, getContext: () => ({ key: key.value, total: info.keys.find(([name]) => name === key.value)?.[1] || 0, mode: countMode.value }) });
  let colors = Object.create(null);
  let selectedValue = null;
  let timer;
  let frame;
  const colorFor = (source, used) => {
    const color = colors[source] || PALETTE.find((item) => !used.has(item)) || PALETTE[used.size % PALETTE.length];
    if (source) colors[source] = color;
    used.add(color);
    return color;
  };
  const virtualValues = createVirtualValues({ root: values, onPurge: (value) => onPurge?.({ key: key.value, value, mode: countMode.value }), onSelect: (next) => {
    selectedValue = next;
    if (selectedValue !== null) regexEnable.checked = false;
    valueTools.hidden = selectedValue === null;
    emit();
  } });
  const renderValues = () => {
    const counts = countTagValues(collection, key.value, countMode.value);
    const words = countMode.value === "word";
    if (selectedValue !== null && !counts.some(([value]) => value === selectedValue)) selectedValue = null;
    valuesLabel.textContent = words ? "Palabras únicas" : "Valores únicos";
    virtualValues.setData(counts, selectedValue, words ? "Sin palabras." : "Sin valores.");
    valueCopier.setRows(counts);
    valueTools.hidden = selectedValue === null;
    summary.textContent = `${collection.features.length.toLocaleString("es-ES")} entidades · ${info.keys.length.toLocaleString("es-ES")} keys · ${counts.length.toLocaleString("es-ES")} ${words ? "palabras" : "valores"}`;
  };
  let regexCache = null;
  const invalidateRegex = () => {
    const previous = regexCache;
    regexCache = null;
    previous?.controller?.abort();
  };
  const renderRegexCounts = () => {
    const seen = new Set();
    for (const row of regexColors.children) {
      const input = regexField(row);
      const label = row.querySelector(".pod-regex-count");
      const source = input.value.trim();
      const index = regexCache?.sources.indexOf(source) ?? -1;
      const ready = regexCache?.status === "ready";
      const error = ready && index >= 0 && !regexCache.valid[index] ? "Expresión no válida" : source && seen.has(source) ? "Regex duplicada" : "";
      if (source) seen.add(source);
      const count = ready && index >= 0 ? regexCache.counts[index] : 0;
      input.setAttribute("aria-invalid", String(Boolean(error)));
      label.classList.toggle("is-error", Boolean(error));
      label.textContent = error || (!source ? "Escribe una regex" : ready ? `${count.toLocaleString("es-ES")} coincidencia${count === 1 ? "" : "s"}` : regexCache?.status === "failed" ? "Sin calcular" : "Pendiente…");
    }
    const pending = regexCache?.status === "pending";
    const failed = regexCache?.status === "failed";
    regexAction.hidden = regexStatus.hidden = !pending && !failed;
    regexAction.textContent = pending ? "Cancelar Regex" : "Reintentar Regex";
    regexStatus.classList.toggle("is-error", failed);
    regexStatus.textContent = pending ? "Calculando Regex…" : failed ? `${regexCache.error} · filtro inactivo` : "";
  };
  const updateRegexCounts = () => {
    const sources = [...new Set(splitRegexPatterns(regexText.value))];
    const name = key.value;
    const insensitive = regexInsensitive.checked;
    const signature = JSON.stringify([name, insensitive, sources]);
    if (regexCache?.collection === collection && regexCache.signature === signature) { renderRegexCounts(); return; }
    invalidateRegex();
    const data = collection;
    const job = { collection: data, signature, sources, status: sources.length ? "pending" : "ready", valid: [], counts: [], matches: null };
    regexCache = job;
    renderRegexCounts();
    if (!sources.length) return;
    const controller = new AbortController();
    job.controller = controller;
    let lastProgress = 0;
    const finish = (result) => {
      if (regexCache !== job) return;
      Object.assign(job, result, { controller: null });
      renderRegexCounts();
      if (regexEnable.checked) emit();
    };
    runRegex({ sources, insensitive, length: data.features.length, readValue: (i) => textValue(featureTags(data.features[i])[name]), signal: controller.signal, onProgress: (position, total) => {
      if (regexCache !== job || performance.now() - lastProgress < 200) return;
      lastProgress = performance.now();
      regexStatus.textContent = `Calculando Regex… ${position.toLocaleString("es-ES")} / ${total.toLocaleString("es-ES")}`;
    } }).then(
      (result) => finish({ ...result, status: "ready" }),
      (error) => { if (regexCache === job) finish({ status: "failed", error: error?.name === "AbortError" ? "Regex cancelada" : error?.message || String(error) }); }
    );
  };
  regexAction.onclick = () => {
    if (regexCache?.status === "pending") regexCache.controller?.abort();
    else { invalidateRegex(); updateRegexCounts(); emit(); }
  };
  const syncRegexRules = () => {
    const next = Object.create(null);
    const sources = [];
    for (const row of regexColors.children) {
      const source = regexField(row).value.trim();
      if (!source) continue;
      sources.push(source);
      if (!Object.hasOwn(next, source)) next[source] = regexColor(row).value;
    }
    colors = next;
    regexText.value = sources.join("\n");
  };
  const addRegexRule = (source = "", used = new Set(Object.values(colors)), before = null) => {
    const row = regexElement("div", "rule");
    const main = regexElement("div", "main");
    const input = regexElement("input", "input", { type: "text", value: source, placeholder: "^Carrer.*", spellcheck: false }, "Expresión regular");
    const remove = regexElement("button", "delete", { type: "button", textContent: "×" }, "Eliminar expresión regular");
    main.append(input, remove, regexElement("span", "count"));
    const picker = regexElement("label", "picker");
    const color = document.createElement("input");
    color.type = "color";
    color.value = colorFor(source, used);
    color.setAttribute("aria-label", "Color de la expresión regular");
    picker.append(color);
    row.append(main, picker);
    regexColors.insertBefore(row, before);
    input.oninput = () => { syncRegexRules(); delayedRegex(); };
    input.onpaste = (event) => {
      const pasted = event.clipboardData?.getData("text/plain") || "";
      if (!/[\r\n]/.test(pasted)) return;
      event.preventDefault();
      const lines = splitRegexPatterns(pasted);
      if (!lines.length) return;
      const start = input.selectionStart ?? input.value.length;
      const end = input.selectionEnd ?? start;
      input.value = input.value.slice(0, start) + lines[0] + input.value.slice(end);
      const sibling = row.nextElementSibling;
      for (const line of lines.slice(1)) addRegexRule(line, usedColors(), sibling);
      syncRegexRules();
      updateRegexCounts();
      emit();
    };
    input.onkeydown = (event) => {
      if (event.key !== "Enter" || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      event.preventDefault();
      const added = addRegexRule("", usedColors(), row.nextElementSibling);
      updateRegexCounts();
      added.focus();
    };
    remove.onclick = () => {
      const focus = row.nextElementSibling || row.previousElementSibling;
      row.remove();
      if (!regexColors.children.length) addRegexRule();
      syncRegexRules();
      updateRegexCounts();
      emit();
      (focus || regexColors.firstElementChild)?.querySelector(".pod-regex-input").focus();
    };
    color.oninput = () => {
      const source = input.value.trim();
      for (const other of regexColors.children) if (other !== row && regexField(other).value.trim() === source) regexColor(other).value = color.value;
      syncRegexRules();
      emit();
    };
    return input;
  };
  const renderRegex = () => {
    const sources = splitRegexPatterns(regexText.value);
    const used = new Set(Object.values(colors));
    regexColors.replaceChildren();
    for (const source of sources.length ? sources : [""]) addRegexRule(source, used);
    updateRegexCounts();
  };
  const syncNumericOutputs = () => {
    numericMinValue.value = numericMin.value;
    numericMaxValue.value = numericMax.value;
  };
  const numericSource = { getCollection: () => collection, getValue: (feature, name) => numericValue(featureTags(feature)[name]) };
  const histogram = createNumericHistogram({ anchor: numericKey, minInput: numericMin, maxInput: numericMax, ...numericSource, onRange: () => { syncNumericOutputs(); emitFrame(); } });
  const numericRange = (range) => {
    const item = info.numericKeys.find(([name]) => name === numericKey.value);
    const min = item?.[1] ?? 0;
    const max = item?.[2] ?? 1000;
    const spread = Math.max(Math.abs(max - min), 0.01);
    const baseStep = spread <= 1 ? 0.001 : spread <= 10 ? 0.01 : spread <= 100 ? 0.1 : 1;
    const decimals = (value) => {
      const [number, exponent] = String(value).toLowerCase().split("e");
      return Math.max(0, (number.split(".")[1]?.length || 0) - (Number(exponent) || 0));
    };
    const step = Math.min(baseStep, 10 ** -Math.min(15, Math.max(decimals(min), decimals(max))));
    for (const input of [numericMin, numericMax]) {
      input.min = String(min);
      input.max = String(max);
      input.step = String(step);
      input.disabled = !numericEnable.checked || !item;
    }
    const clamp = (value, fallback) => Number.isFinite(Number(value)) ? Math.max(min, Math.min(max, Number(value))) : fallback;
    numericMin.value = String(range ? clamp(range[0], min) : min);
    numericMax.value = String(range ? clamp(range[1], max) : max);
    syncNumericOutputs();
  };
  const emit = () => onChange?.(options());
  const outliers = createOutlierAnalysis({ anchor: numericKey, numericEnable, ...numericSource, onChange: emit });
  const geometry = createGeometryAnalysis({ anchor: numericKey, onChange: emit, getShapeReference });
  const spatial = createSpatialIsolation({ anchor: document.querySelector(".pod-geometry"), onChange: emit });
  const options = () => ({ ...geometry.options(), ...spatial.options(), ...outliers.options(), selectedKey: key.value, onlySelectedKey: onlyKey.checked, selectedValue, countMode: countMode.value, selectedValueColor: valueSelectedColor.value, otherValueColor: valueOtherColor.value, hideOtherValues: valueHideOthers.checked, regexEnabled: regexEnable.checked && regexCache?.status === "ready", regexMatches: regexCache?.matches, regexSources: regexCache?.sources, regexText: regexText.value, regexInsensitive: regexInsensitive.checked, regexOnly: regexOnly.checked, regexColors: colors, numericEnabled: numericEnable.checked, numericKey: numericKey.value, numericMin: numericMin.value, numericMax: numericMax.value, numericShowErrors: numericErrors.checked });
  const emitFrame = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(emit);
  };
  const keyChanged = () => {
    selectedValue = null;
    renderValues();
    renderRegex();
    emit();
  };
  const numericChanged = () => {
    numericRange();
    histogram.refresh();
    outliers.refresh();
    emit();
  };
  const delayedRegex = () => {
    clearTimeout(timer);
    const active = regexEnable.checked && regexCache?.status === "ready";
    invalidateRegex();
    renderRegexCounts();
    if (active) emit();
    timer = setTimeout(() => {
      updateRegexCounts();
      emit();
    }, 250);
  };
  const resetControls = () => {
    clearTimeout(timer);
    for (const input of [onlyKey, valueHideOthers, numericEnable, numericErrors, regexEnable, regexInsensitive, regexOnly]) input.checked = false;
    selectedValue = null;
    valueSelectedColor.value = "#4abde1";
    valueOtherColor.value = "#708b7a";
    countMode.value = "value";
    regexText.value = "";
    colors = Object.create(null);
    numericRange();
    histogram.refresh();
    outliers.reset();
    geometry.reset();
    spatial.reset();
    renderValues();
    renderRegex();
    emit();
  };
  key.onchange = keyChanged;
  onlyKey.onchange = emit;
  countMode.onchange = () => {
    selectedValue = null;
    renderValues();
    emit();
  };
  valueSelectedColor.oninput = emit;
  valueOtherColor.oninput = emit;
  valueHideOthers.onchange = emit;
  numericEnable.onchange = () => {
    for (const input of [numericMin, numericMax]) input.disabled = !numericEnable.checked || !numericKey.value;
    histogram.refresh();
    outliers.refresh();
    emit();
  };
  numericKey.onchange = numericChanged;
  numericErrors.onchange = emit;
  const sliderInput = (input, other) => {
    if (+numericMin.value > +numericMax.value) other.value = input.value;
    syncNumericOutputs();
    histogram.redraw();
    emitFrame();
  };
  numericMin.oninput = () => sliderInput(numericMin, numericMax);
  numericMax.oninput = () => sliderInput(numericMax, numericMin);
  regexEnable.onchange = () => {
    if (regexEnable.checked && regexCache?.status === "failed") invalidateRegex();
    if (regexEnable.checked && selectedValue !== null) {
      selectedValue = null;
      renderValues();
    }
    renderRegex();
    emit();
  };
  regexInsensitive.onchange = () => {
    renderRegex();
    emit();
  };
  regexOnly.onchange = emit;
  regexAdd.onclick = () => {
    addRegexRule("", usedColors()).focus();
    updateRegexCounts();
  };
  reset.onclick = resetControls;
  const cancelPending = () => {
    clearTimeout(timer);
    cancelAnimationFrame(frame);
  };
  const populateKeys = (select, items) => {
    const previous = select.value;
    select.replaceChildren(...items.map(([name, ...stats]) => {
      const option = document.createElement("option");
      option.value = name;
      option.textContent = `${name} (${stats.at(-1)})`;
      return option;
    }));
    if (items.some(([name]) => name === previous)) select.value = previous;
    return Boolean(previous && select.value === previous);
  };
  const setData = (next, { silent = false, preserveFilters = false } = {}) => {
    cancelPending();
    const previousValue = selectedValue;
    const previousRange = [numericMin.value, numericMax.value];
    collection = next?.type === "FeatureCollection" && Array.isArray(next.features) ? next : { type: "FeatureCollection", features: [] };
    invalidateRegex();
    info = analyzeCollection(collection);
    keyCopier.setRows(info.keys);
    const sameKey = populateKeys(key, info.keys);
    const sameNumericKey = populateKeys(numericKey, info.numericKeys);
    if (preserveFilters && !sameKey) {
      onlyKey.checked = false;
      regexEnable.checked = false;
    }
    if (preserveFilters && !sameNumericKey) numericEnable.checked = false;
    selectedValue = preserveFilters && sameKey ? previousValue : null;
    numericRange(preserveFilters && sameNumericKey ? previousRange : undefined);
    histogram.clear();
    histogram.refresh();
    outliers.refresh();
    geometry.setData(collection, { preserveFilters });
    spatial.setData(collection);
    renderValues();
    renderRegex();
    if (!silent) emit();
  };
  const clear = () => {
    cancelPending();
    collection = { type: "FeatureCollection", features: [] };
    info = { keys: [], numericKeys: [] };
    invalidateRegex();
    selectedValue = null;
    for (const input of [onlyKey, valueHideOthers, numericErrors, regexOnly]) input.checked = false;
    valueTools.hidden = true;
    key.replaceChildren();
    numericKey.replaceChildren();
    virtualValues.setData([], null, "Sin datos.");
    keyCopier.setRows([]);
    valueCopier.setRows([]);
    summary.textContent = "Ejecuta una consulta para analizar sus tags.";
    renderRegex();
    numericEnable.checked = regexEnable.checked = false;
    numericMin.disabled = numericMax.disabled = true;
    histogram.clear();
    outliers.reset();
    geometry.setData(null);
    spatial.setData(null);
  };
  clear();
  return { setData, clear, options, refreshShapeReference: geometry.refreshReference };
};
