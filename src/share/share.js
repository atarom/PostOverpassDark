import { PUBLIC_SERVERS, DEFAULT_ENDPOINT } from "../core/servers.js";
import { DEFAULT_HEAT, loadStylesheet } from "../core/utils.js";
import { put, get } from "./arithmetic.js";
import { decodeIdLists } from "./ids-codec.js";
import { normalizeIdLists } from "../query/id-lists.js";
import { MAX_SHARE_CHARS, checkShareSize, transformLimited } from "./share-limits.js";
import { decodeContextHeader } from "./context-dictionaries.js";
const PALETTES = ["default", "warm", "cool", "fire"];
const HEAT_FIELDS = [["intensity", 20], ["radius", 20], ["opacity", 100], ["weight", 10]];
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const readVar = (bytes, pos) => {
  try {
    return get(bytes, pos, 6);
  } catch (error) {
    throw Error(error.message === "Datos incompletos" ? "Enlace incompleto" : "Número inválido en el enlace");
  }
};
const writeSigned = (data, number) => put(data, number < 0 ? -number * 2 - 1 : number * 2);
const readSigned = (bytes, pos) => {
  const number = readVar(bytes, pos);
  return number % 2 ? -(number + 1) / 2 : number / 2;
};
const toBase64 = (bytes) => {
  checkShareSize(bytes.length);
  let value = "";
  for (let i = 0; i < bytes.length; i += 16384) value += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return btoa(value).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const fromBase64 = (value) => {
  if (value.length % 4 === 1) throw Error("El enlace compartido no es válido");
  const decoded = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
  checkShareSize(decoded.length);
  const bytes = new Uint8Array(decoded.length);
  for (let i = 0; i < decoded.length; i++) bytes[i] = decoded.charCodeAt(i);
  return bytes;
};
const encodeData = (state) => {
  const heat = { ...DEFAULT_HEAT, ...state.heat };
  const lon = Math.round(Number(state.longitude) * 1e6);
  const lat = Math.round(Number(state.latitude) * 1e6);
  const zoom = Math.round(Number(state.zoom) * 1000);
  if (!Number.isInteger(lon) || Math.abs(lon) > 180000000 || !Number.isInteger(lat) || Math.abs(lat) > 90000000 || !Number.isInteger(zoom) || zoom < 0 || zoom > 19000) throw Error("Centro o zoom del mapa no válido");
  if (typeof state.query !== "string" || !state.query.trim()) throw Error("Escribe una consulta antes de compartir");
  const server = PUBLIC_SERVERS.find(item => item.url === state.endpoint);
  const endpoint = server?.url ?? DEFAULT_ENDPOINT;
  let mask = 0;
  const heatValues = [];
  HEAT_FIELDS.forEach(([key, scale], index) => {
    const value = Math.round(Number(heat[key]) * scale);
    if (!Number.isInteger(value) || value < 0 || value > 255) throw Error("Configuración de calor no válida");
    if (value !== Math.round(DEFAULT_HEAT[key] * scale)) {
      mask |= 1 << index;
      heatValues.push(value);
    }
  });
  const paletteIndex = PALETTES.indexOf(heat.palette);
  if (paletteIndex < 0) throw Error("Paleta de calor no válida");
  if (paletteIndex) {
    mask |= 16;
    heatValues.push(paletteIndex);
  }
  const flags = (state.autoRun === false ? 1 : 0) | (state.heatMode ? 2 : 0) | (endpoint !== DEFAULT_ENDPOINT ? 4 : 0) | (mask ? 8 : 0);
  const bytes = [flags];
  writeSigned(bytes, lon);
  writeSigned(bytes, lat);
  put(bytes, zoom);
  if (flags & 4) bytes.push(server.shareId);
  if (mask) bytes.push(mask, ...heatValues);
  checkShareSize(bytes.length + state.query.length);
  const queryBytes = encoder.encode(state.query);
  checkShareSize(bytes.length + queryBytes.length);
  const result = new Uint8Array(bytes.length + queryBytes.length);
  result.set(bytes);
  result.set(queryBytes, bytes.length);
  return result;
};
const decodeData = (bytes) => {
  checkShareSize(bytes.length);
  if (!bytes.length) throw Error("Enlace compartido vacío");
  const pos = { i: 0 };
  const readByte = () => {
    if (pos.i >= bytes.length) throw Error("Enlace incompleto");
    return bytes[pos.i++];
  };
  const flags = readByte();
  if (flags & 240) throw Error("Formato de enlace inválido");
  const longitude = readSigned(bytes, pos) / 1e6;
  const latitude = readSigned(bytes, pos) / 1e6;
  const zoom = readVar(bytes, pos) / 1000;
  if (Math.abs(longitude) > 180 || Math.abs(latitude) > 90 || zoom > 19) throw Error("Posición del mapa no válida");
  let endpoint = DEFAULT_ENDPOINT;
  if (flags & 4) {
    const index = readByte();
    const server = PUBLIC_SERVERS.find(item => item.shareId === index);
    if (!server || server.url === DEFAULT_ENDPOINT) throw Error("Servidor compartido no válido");
    endpoint = server.url;
  }
  const heat = { ...DEFAULT_HEAT };
  if (flags & 8) {
    const mask = readByte();
    if (mask & 224) throw Error("Configuración de calor no válida");
    HEAT_FIELDS.forEach(([key, scale], index) => {
      if (mask & (1 << index)) heat[key] = readByte() / scale;
    });
    if (mask & 16) {
      heat.palette = PALETTES[readByte()];
      if (!heat.palette) throw Error("Paleta de calor no válida");
    }
  }
  const query = decoder.decode(bytes.subarray(pos.i));
  if (!query.trim()) throw Error("El enlace no contiene una consulta");
  return { query, longitude, latitude, zoom, endpoint, heatMode: Boolean(flags & 2), heat, autoRun: !(flags & 1) };
};
const shareEngine = state => PUBLIC_SERVERS.find(server => server.url === state.endpoint)?.engine ?? "overpass";
const prepareData = (state, engine = shareEngine(state)) => {
  const query = normalizeIdLists(state.query, engine);
  return { query, data: encodeData({ ...state, query }) };
};
const candidate = (name, prefix, bytes) => ({ name, encoded: prefix + toBase64(bytes), compressedBytes: bytes.length });
export const encodeShareDetailed = async (state) => {
  const { data } = prepareData(state);
  const direct = candidate("Directo", "a", data);
  const candidates = [direct];
  let encoded = direct.encoded, compressionStatus = "unavailable";
  const directChars = encoded.length;
  if (typeof CompressionStream === "function" && typeof DecompressionStream === "function") {
    try {
      const compressed = candidate("DEFLATE", "b", await transformLimited(data, new CompressionStream("deflate-raw")));
      candidates.push(compressed);
      compressionStatus = "compared";
      if (compressed.encoded.length < directChars) encoded = compressed.encoded;
    } catch {
      compressionStatus = "failed";
    }
  }
  return { encoded, info: { rawBytes: data.length, directChars, compressionStatus, candidates } };
};
export const encodeShare = async state => (await encodeShareDetailed(state)).encoded;
export const encodeShareContext = (state, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) return reject(new DOMException("Compresión cancelada", "AbortError"));
  if (typeof Worker !== "function") return reject(Error("Este navegador no permite ejecutar compresores en segundo plano"));
  const engine = shareEngine(state), { data, query } = prepareData(state, engine);
  const worker = new Worker(new URL("./share-worker.js", import.meta.url), { type: "module" });
  let finished = false;
  const finish = (error, candidates) => {
    if (finished) return;
    finished = true;
    clearTimeout(timeout);
    signal?.removeEventListener("abort", cancel);
    worker.terminate();
    if (error) reject(error);
    else resolve(candidates);
  };
  const cancel = () => finish(new DOMException("Compresión cancelada", "AbortError"));
  const timeout = setTimeout(() => finish(Error("Se ha superado el límite de 120 segundos")), 120000);
  worker.onerror = event => {
    event.preventDefault();
    finish(Error("No se pudo cargar el compresor"));
  };
  worker.onmessage = ({ data: response }) => {
    if (response?.error) return finish(Error(response.error));
    const bytes = response?.bytes;
    if (!(bytes instanceof Uint8Array) || !bytes.length) return finish(Error("Respuesta inválida del compresor"));
    try {
      if (decodeContextHeader(bytes[0]).engine !== engine) throw Error("Diccionario POD-Context incompatible");
      finish(null, [candidate("POD-Context", "p", bytes)]);
    } catch (error) {
      finish(error);
    }
  };
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    worker.postMessage({ data, query, engine }, [data.buffer]);
  } catch (error) {
    finish(error);
  }
});
export const decodeShare = async (value) => {
  if (typeof value !== "string") throw Error("Formato de enlace compartido desconocido");
  checkShareSize(value.length, MAX_SHARE_CHARS);
  const match = value.match(/^([abp])([A-Za-z0-9_-]+)$/);
  if (!match) throw Error("Formato de enlace compartido desconocido");
  let bytes = fromBase64(match[2]);
  let contextEngine;
  if (match[1] === "b") {
    if (typeof DecompressionStream !== "function") throw Error("Este navegador no permite descomprimir el enlace");
    bytes = await transformLimited(bytes, new DecompressionStream("deflate-raw"));
  } else if (match[1] === "p") {
    const { engine, kind } = decodeContextHeader(bytes[0]);
    contextEngine = engine;
    bytes[0] = kind;
    if (kind === 5 || kind === 6) {
      const { decodeText } = await import("./context-text.js");
      bytes = await decodeText(bytes, engine, kind);
      checkShareSize(bytes.length);
    }
    if (kind !== 5) {
      if (bytes[0] === 7) {
        const { decodeQleverIds } = await import("./qlever-ids.js");
        bytes = decodeQleverIds(bytes);
      } else {
        const { decodeContextIds } = await import("./context-ids.js");
        bytes = decodeIdLists(decodeContextIds(bytes));
      }
    }
  }
  const state = decodeData(bytes);
  if (contextEngine && shareEngine(state) !== contextEngine) throw Error("El diccionario POD-Context no corresponde al motor");
  return state;
};
export const sharedFragment = () => location.hash.startsWith("#s=") ? location.hash.slice(3) : null;
const contextName = "POD-Context";
const methodNames = ["Directo", "DEFLATE", contextName];
const numbers = new Intl.NumberFormat("es-ES");
const decimals = new Intl.NumberFormat("es-ES", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const node = (tag, properties = {}) => Object.assign(document.createElement(tag), properties);
const comparisonNode = (tag, suffix, textContent, properties = {}) => node(tag, { className: `share-comparison${suffix ? `-${suffix}` : ""}`, ...(textContent === undefined ? {} : { textContent }), ...properties });
const setAttributes = (element, attributes) => {
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  return element;
};
const methodParts = (item, name, text, width) => {
  const value = comparisonNode("strong", "value", text);
  const track = comparisonNode("div", "track");
  const bar = comparisonNode("div", "bar");
  if (width === undefined) track.setAttribute("role", "presentation");
  else bar.style.width = `${width}%`;
  track.append(bar);
  const delta = comparisonNode("small", "delta");
  item.append(value, track, comparisonNode("span", "name", name), delta);
  return { value, delta };
};
export const createShareComparison = (onSelect) => {
  const result = document.getElementById("shareMaxResult");
  if (!document.getElementById("shareDialog") || !result) throw Error("No se pudo iniciar la comparativa de compresión");
  loadStylesheet(new URL("./share-choice.css", import.meta.url).href);
  const section = setAttributes(comparisonNode("section", ""), { "aria-labelledby": "shareComparisonTitle" });
  const header = comparisonNode("div", "head");
  const title = comparisonNode("h3", "title", "Comparativa de compresión", { id: "shareComparisonTitle" });
  const status = setAttributes(comparisonNode("span", "status"), { role: "status" });
  header.append(title, status);
  const help = comparisonNode("p", "help", "Selecciona un método · Ordenados del enlace más corto al más largo");
  const bars = setAttributes(comparisonNode("div", "bars"), { role: "group", "aria-label": "Seleccionar método de compresión del enlace" });
  result.before(section);
  section.append(header, help, bars, result);
  const facts = document.getElementById("shareInfoMethod")?.closest("dl");
  const extra = facts ? node("dd", { textContent: "Pendiente" }) : null;
  if (extra) {
    const row = node("div");
    row.append(node("dt", { textContent: contextName }), extra);
    facts.append(row);
  }
  const methods = new Map();
  let selected = null, manual = false, plain = null;
  let contextStart = null, contextTimer = null, contextClock = null;
  const updateClock = () => {
    if (contextStart !== null && contextClock) contextClock.textContent = `${decimals.format((performance.now() - contextStart) / 1000)} s`;
  };
  const stopContext = () => {
    clearInterval(contextTimer);
    contextTimer = contextStart = null;
    contextClock?.closest(".share-comparison-pending")?.classList.remove("is-running");
    contextClock = null;
  };
  const startContext = () => {
    stopContext();
    contextStart = performance.now();
    render();
    contextTimer = setInterval(updateClock, 100);
  };
  const render = () => {
    const ordered = methodNames.map(name => ({ name, ...methods.get(name) })).filter(method => method.encoded).sort((a, b) => a.encoded.length - b.encoded.length);
    const maximum = Math.max(1, ...ordered.map(item => item.encoded.length));
    const focused = document.activeElement?.dataset?.method;
    bars.replaceChildren(...ordered.map((method, index) => {
      const item = comparisonNode("button", "method", undefined, { type: "button" });
      item.dataset.method = method.name;
      item.classList.toggle("is-best", index === 0);
      item.classList.toggle("is-selected", method.name === selected);
      item.setAttribute("aria-pressed", String(method.name === selected));
      const length = method.encoded.length, formatted = numbers.format(length);
      const { delta } = methodParts(item, method.name, `${formatted} car.`, Math.round(length / maximum * 1000) / 10);
      const difference = plain === null ? 0 : plain - length;
      const magnitude = Math.abs(difference);
      delta.textContent = difference ? `${difference > 0 ? "−" : "+"}${numbers.format(magnitude)} caracteres · ${decimals.format(magnitude / plain * 100)} % ${difference > 0 ? "menos" : "más"}` : "Referencia";
      item.setAttribute("aria-label", `${method.name}: ${formatted} caracteres, ${delta.textContent}`);
      item.onclick = () => onSelect(method.name);
      return item;
    }));
    contextClock = null;
    const context = methods.get(contextName);
    if (!context?.encoded) {
      const running = !context && contextStart !== null;
      const item = comparisonNode("div", "method");
      item.classList.add("share-comparison-pending");
      item.classList.toggle("is-running", running);
      const { value, delta } = methodParts(item, contextName, "—");
      if (running) {
        contextClock = value;
        updateClock();
      }
      delta.textContent = running ? "Comprimiendo…" : context ? context.status : "Preparando…";
      bars.append(item);
    }
    if (focused) [...bars.children].find(item => item.dataset.method === focused)?.focus({ preventScroll: true });
    status.textContent = plain === null ? "Preparando enlace…" : !context ? "Calculando POD-Context…" : selected ? `${manual ? "Elegido" : "Automático"}: ${selected}` : "Sin resultados";
    if (extra) extra.textContent = context?.encoded ? `${numbers.format(context.encoded.length)} caracteres` : context?.status || "Calculando…";
  };
  const reset = () => {
    stopContext();
    methods.clear();
    plain = selected = null;
    manual = false;
    result.textContent = "";
    render();
  };
  const setNative = (info) => {
    plain = info.directChars;
    for (const candidate of info.candidates) methods.set(candidate.name, candidate);
    if (!info.candidates.some(candidate => candidate.name === "DEFLATE")) methods.set("DEFLATE", { status: info.compressionStatus === "failed" ? "Falló" : "No disponible" });
    render();
  };
  const setResults = (group, candidates) => {
    if (group === contextName) stopContext();
    methods.set(group, candidates.find(candidate => candidate.name === group) || { status: "No aplicable" });
    render();
  };
  const setFailure = (group = contextName) => {
    group ||= contextName;
    if (group === contextName) stopContext();
    methods.set(group, { status: "No disponible" });
    render();
  };
  const setSelected = (name, isManual) => {
    selected = name;
    manual = isManual;
    render();
  };
  render();
  return { reset, setNative, setResults, setFailure, setSelected, startContext, stopContext };
};
