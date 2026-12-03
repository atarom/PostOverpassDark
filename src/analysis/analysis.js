import { createVirtualValues } from "./virtual-values.js";
import { createKeyPurge } from "./purge-controls.js";
import { createValueCopier } from "./copy-values.js";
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
const own = (value, key) => Boolean(key) && Object.prototype.hasOwnProperty.call(value, key);
const tagValueParts = (value, mode = "value") => {
  const raw = textValue(value);
  return mode === "word" ? raw.normalize("NFC").match(/\p{L}[\p{L}\p{M}\p{N}]*/gu) || [] : mode === "semicolon" ? raw.split(";").map((item) => item.trim()).filter(Boolean) : [raw];
};
export const matchesTagValue = (tags, key, selectedValue, mode = "value") => own(tags, key) && tagValueParts(tags[key], mode).includes(selectedValue);
export const countTagValues = (collection, selected, mode = "value") => {
  const counts = new Map();
  for (const feature of collection?.features || []) {
    const tags = featureTags(feature);
    if (!own(tags, selected)) continue;
    for (const item of tagValueParts(tags[selected], mode)) counts.set(item, (counts.get(item) || 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "es"));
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
  const keys = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "es"));
  const numericKeys = [...numeric].sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0], "es")).map(([key, stat]) => [key, stat.min, stat.max, stat.count]);
  return { keys, numericKeys };
};
const splitRegexPatterns = (raw) => String(raw).split(/\r\n?|\n/).map((value) => value.trim()).filter(Boolean);
export const createAnalysis = ({ elements, onChange, onPurge, getShapeReference }) => {
  const { key, onlyKey, countMode, values, valueTools, valueSelectedColor, valueOtherColor, valueHideOthers, summary, numericEnable, numericKey, numericErrors, numericMin, numericMax, numericMinValue, numericMaxValue, regexEnable, regexText: regexInput, regexInsensitive, regexOnly, regexColors, reset } = elements;
  const regexText = regexInput;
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
  const regexHead = document.createElement("div");
  regexHead.className = "pod-regex-head";
  regexHead.innerHTML = "<span>Expresión regular</span><span>Color</span>";
  regexColors.before(regexHead);
  const regexAdd = document.createElement("button");
  regexAdd.type = "button";
  regexAdd.className = "pod-regex-add";
  regexAdd.textContent = "+ Añadir regex";
  regexColors.after(regexAdd);
  const regexAction = document.createElement("button");
  regexAction.type = "button";
  regexAction.className = "pod-regex-add";
  regexAction.hidden = true;
  const regexStatus = document.createElement("div");
  regexStatus.className = "pod-regex-count";
  regexStatus.setAttribute("role", "status");
  regexStatus.hidden = true;
  regexAdd.after(regexAction, regexStatus);
  const valuesLabel = values.previousElementSibling;
  valuesLabel.textContent = "Valores únicos";
  valuesLabel.classList.add("analysis-box");
  let collection = { type: "FeatureCollection", features: [] };
  let info = { keys: [], numericKeys: [] };
  const valueCopier = createValueCopier({ label: valuesLabel, getContext: () => ({ key: key.value, total: info.keys.find(([name]) => name === key.value)?.[1] || 0, mode: countMode.value }) });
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
    if (selectedValue !== null && !counts.some(([value]) => value === selectedValue)) selectedValue = null;
    valuesLabel.textContent = countMode.value === "word" ? "Palabras únicas" : "Valores únicos";
    virtualValues.setData(counts, selectedValue, countMode.value === "word" ? "Sin palabras." : "Sin valores.");
    valueCopier.setRows(counts);
    valueTools.hidden = selectedValue === null;
    summary.textContent = `${collection.features.length.toLocaleString("es-ES")} entidades · ${info.keys.length.toLocaleString("es-ES")} keys · ${counts.length.toLocaleString("es-ES")} ${countMode.value === "word" ? "palabras" : "valores"}`;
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
      const input = row.querySelector(".pod-regex-input");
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
    regexAction.hidden = !pending && !failed;
    regexAction.textContent = pending ? "Cancelar Regex" : "Reintentar Regex";
    regexStatus.hidden = !pending && !failed;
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
    runRegex({ sources, insensitive, length: data.features.length, readValue: (i) => textValue(featureTags(data.features[i])[name]), signal: controller.signal, onProgress: (position, total) => {
      if (regexCache !== job || performance.now() - lastProgress < 200) return;
      lastProgress = performance.now();
      regexStatus.textContent = `Calculando Regex… ${position.toLocaleString("es-ES")} / ${total.toLocaleString("es-ES")}`;
    } }).then((result) => {
      if (regexCache !== job) return;
      Object.assign(job, result, { status: "ready", controller: null });
      renderRegexCounts();
      if (regexEnable.checked) emit();
    }, (error) => {
      if (regexCache !== job) return;
      Object.assign(job, { status: "failed", controller: null, error: error?.name === "AbortError" ? "Regex cancelada" : error?.message || String(error) });
      renderRegexCounts();
      if (regexEnable.checked) emit();
    });
  };
  regexAction.onclick = () => {
    if (regexCache?.status === "pending") regexCache.controller?.abort();
    else { invalidateRegex(); updateRegexCounts(); emit(); }
  };
  const syncRegexRules = () => {
    const next = Object.create(null);
    const sources = [];
    for (const row of regexColors.children) {
      const source = row.querySelector(".pod-regex-input").value.trim();
      if (!source) continue;
      sources.push(source);
      if (!Object.hasOwn(next, source)) next[source] = row.querySelector("input[type=color]").value;
    }
    colors = next;
    regexText.value = sources.join("\n");
  };
  const addRegexRule = (source = "", used = new Set(Object.values(colors)), before = null) => {
    const row = document.createElement("div");
    row.className = "pod-regex-rule";
    const main = document.createElement("div");
    main.className = "pod-regex-main";
    const input = document.createElement("input");
    input.type = "text";
    input.className = "pod-regex-input";
    input.value = source;
    input.placeholder = "^Carrer.*";
    input.spellcheck = false;
    input.setAttribute("aria-label", "Expresión regular");
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "pod-regex-delete";
    remove.textContent = "×";
    remove.setAttribute("aria-label", "Eliminar expresión regular");
    const count = document.createElement("span");
    count.className = "pod-regex-count";
    main.append(input, remove, count);
    const picker = document.createElement("label");
    picker.className = "pod-regex-picker";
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
      for (const line of lines.slice(1)) {
        const used = new Set([...regexColors.querySelectorAll("input[type=color]")].map((item) => item.value));
        addRegexRule(line, used, sibling);
      }
      syncRegexRules();
      updateRegexCounts();
      emit();
    };
    input.onkeydown = (event) => {
      if (event.key !== "Enter" || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      event.preventDefault();
      const added = addRegexRule("", new Set([...regexColors.querySelectorAll("input[type=color]")].map((item) => item.value)), row.nextElementSibling);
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
      for (const other of regexColors.children) if (other !== row && other.querySelector(".pod-regex-input").value.trim() === source) other.querySelector("input[type=color]").value = color.value;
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
  const histogram = createNumericHistogram({ anchor: numericKey, minInput: numericMin, maxInput: numericMax, getCollection: () => collection, getValue: (feature, name) => numericValue(featureTags(feature)[name]), onRange: () => { numericMinValue.value = numericMin.value; numericMaxValue.value = numericMax.value; emitFrame(); } });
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
    numericMinValue.value = numericMin.value;
    numericMaxValue.value = numericMax.value;
  };
  const outliers = createOutlierAnalysis({ anchor: numericKey, numericEnable, getCollection: () => collection, getValue: (feature, name) => numericValue(featureTags(feature)[name]), onChange: () => onChange?.(options()) });
  const geometry = createGeometryAnalysis({ anchor: numericKey, onChange: () => onChange?.(options()), getShapeReference });
  const spatial = createSpatialIsolation({ anchor: document.querySelector(".pod-geometry"), onChange: () => onChange?.(options()) });
  const options = () => ({ ...geometry.options(), ...spatial.options(), ...outliers.options(), selectedKey: key.value, onlySelectedKey: onlyKey.checked, selectedValue, countMode: countMode.value, selectedValueColor: valueSelectedColor.value, otherValueColor: valueOtherColor.value, hideOtherValues: valueHideOthers.checked, regexEnabled: regexEnable.checked && regexCache?.status === "ready", regexMatches: regexCache?.matches, regexSources: regexCache?.sources, regexText: regexText.value, regexInsensitive: regexInsensitive.checked, regexOnly: regexOnly.checked, regexColors: colors, numericEnabled: numericEnable.checked, numericKey: numericKey.value, numericMin: numericMin.value, numericMax: numericMax.value, numericShowErrors: numericErrors.checked });
  const emit = () => onChange?.(options());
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
    onlyKey.checked = false;
    selectedValue = null;
    valueSelectedColor.value = "#4abde1";
    valueOtherColor.value = "#708b7a";
    valueHideOthers.checked = false;
    countMode.value = "value";
    numericEnable.checked = false;
    numericErrors.checked = false;
    regexEnable.checked = false;
    regexInsensitive.checked = false;
    regexOnly.checked = false;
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
  numericMin.oninput = () => {
    if (+numericMin.value > +numericMax.value) numericMax.value = numericMin.value;
    numericMinValue.value = numericMin.value;
    numericMaxValue.value = numericMax.value;
    histogram.redraw();
    emitFrame();
  };
  numericMax.oninput = () => {
    if (+numericMax.value < +numericMin.value) numericMin.value = numericMax.value;
    numericMinValue.value = numericMin.value;
    numericMaxValue.value = numericMax.value;
    histogram.redraw();
    emitFrame();
  };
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
    const used = new Set([...regexColors.querySelectorAll("input[type=color]")].map((item) => item.value));
    addRegexRule("", used).focus();
    updateRegexCounts();
  };
  reset.onclick = resetControls;
  const setData = (next, { silent = false, preserveFilters = false } = {}) => {
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    const previousValue = selectedValue;
    const previousRange = [numericMin.value, numericMax.value];
    collection = next?.type === "FeatureCollection" && Array.isArray(next.features) ? next : { type: "FeatureCollection", features: [] };
    invalidateRegex();
    info = analyzeCollection(collection);
    const oldKey = key.value;
    key.replaceChildren(...info.keys.map(([name, count]) => {
      const option = document.createElement("option");
      option.value = name;
      option.textContent = `${name} (${count})`;
      return option;
    }));
    if (info.keys.some(([name]) => name === oldKey)) key.value = oldKey;
    const oldNumeric = numericKey.value;
    numericKey.replaceChildren(...info.numericKeys.map(([name, , , count]) => {
      const option = document.createElement("option");
      option.value = name;
      option.textContent = `${name} (${count})`;
      return option;
    }));
    if (info.numericKeys.some(([name]) => name === oldNumeric)) numericKey.value = oldNumeric;
    const sameKey = Boolean(oldKey && key.value === oldKey);
    const sameNumericKey = Boolean(oldNumeric && numericKey.value === oldNumeric);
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
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    collection = { type: "FeatureCollection", features: [] };
    info = { keys: [], numericKeys: [] };
    invalidateRegex();
    selectedValue = null;
    onlyKey.checked = false;
    valueHideOthers.checked = false;
    numericErrors.checked = false;
    regexOnly.checked = false;
    valueTools.hidden = true;
    key.replaceChildren();
    numericKey.replaceChildren();
    virtualValues.setData([], null, "Sin datos.");
    valueCopier.setRows([]);
    summary.textContent = "Ejecuta una consulta para analizar sus tags.";
    renderRegex();
    numericEnable.checked = false;
    regexEnable.checked = false;
    numericMin.disabled = true;
    numericMax.disabled = true;
    histogram.clear();
    outliers.reset();
    geometry.setData(null);
    spatial.setData(null);
  };
  clear();
  return { setData, clear, options, refreshShapeReference: geometry.refreshReference };
};
