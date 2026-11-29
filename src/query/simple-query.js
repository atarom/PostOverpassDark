import { polygonQL, polygonSQL, polygonSPARQL } from "../map/query-polygon.js";
import { bboxLiteral } from "./qlever.js";
const quoted = (text) => {
  let value = "";
  for (let i = 1; i < text.length; i++) {
    const char = text[i];
    if (char === '"') return { value, length: i + 1 };
    if (char === "\\" && ['"', "\\"].includes(text[i + 1])) value += text[++i];
    else value += char;
  }
  throw Error("Comillas dobles sin cerrar");
};
const splitKey = (input) => {
  if (/[\r\n\u0000]/.test(input)) throw Error("La consulta simple debe ocupar una sola línea");
  const start = input.search(/\S/);
  if (start < 0) throw Error("Escribe key, key=value o key~regex");
  const text = input.slice(start);
  const part = text.startsWith('"') ? quoted(text) : null;
  const index = part ? part.length + text.slice(part.length).match(/^\s*/)[0].length : text.search(/[=~]/);
  if (part && index < text.length && !/[=~]/.test(text[index])) throw Error("Texto inesperado después de la clave entrecomillada");
  const separator = index < 0 || index === text.length ? -1 : start + index;
  const key = part ? part.value : (index < 0 ? text : text.slice(0, index)).trim();
  if (!key || !part && /[\s"]/u.test(key)) throw Error("Clave vacía o inválida: usa comillas dobles si contiene espacios o separadores");
  return { key, operator: separator < 0 ? "" : input[separator], separator };
};
export const parseSimpleQuery = (input) => {
  const { key, operator, separator } = splitKey(input);
  if (!operator) return { key, operator, value: null, separator };
  const raw = input.slice(separator + 1);
  const valuePart = raw.startsWith('"') ? quoted(raw) : null;
  if (valuePart && raw.slice(valuePart.length).trim()) throw Error("Texto inesperado después de las comillas");
  const value = valuePart ? valuePart.value : raw;
  if (operator === "~" && !value) throw Error("Escribe una expresión regular");
  return { key, operator, value, separator };
};
const sql = (value) => `E'${value.replaceAll("\\", "\\\\").replaceAll("'", "''")}'`;
const literal = (value) => JSON.stringify(value);
const overpassLiteral = (value) => literal(value).replace(/\{\{/g,"\\u007b\\u007b");
const keyIri = (key) => `<https://www.openstreetmap.org/wiki/Key:${key.replace(/[\x00-\x7f]/g, (char) => /[a-zA-Z0-9_:!#$%&'()*+,\-./;=?@~]/.test(char) ? char : `%${char.charCodeAt(0).toString(16).padStart(2, "0")}`)}>`;
export const searchAreaFilter = (engine, bounds, polygon = null, world = false) => {
  if (world) return "";
  if (polygon) return engine === "overpass" ? `(${polygonQL(polygon)})` : engine === "postpass" ? `AND ST_Intersects(geom,${polygonSQL(polygon)})` : `FILTER(geof:sfIntersects(?geom,${polygonSPARQL(polygon)}))`;
  const round = (n) => Number(n.toFixed(7));
  const { west, east, south, north } = bounds;
  if (![west, east, south, north].every(Number.isFinite) || east <= west || north <= south) throw Error("Extensión del mapa no válida");
  if (engine === "qlever") return `FILTER(geof:sfIntersects(?geom,${bboxLiteral(bounds)}))`;
  const low = round(Math.max(-90, south));
  const high = round(Math.min(90, north));
  const width = east - west;
  const left = width >= 360 ? -180 : ((west + 180) % 360 + 360) % 360 - 180;
  const right = width >= 360 ? 180 : left + width;
  if (engine === "overpass") return `(${low},${round(left)},${high},${round(right > 180 ? right - 360 : right)})`;
  const ranges = right <= 180 ? [[round(left), round(right)]] : [[round(left), 180], [-180, round(right - 360)]];
  const spatial = ranges.map(([w,e]) => `geom && ST_MakeEnvelope(${w},${low},${e},${high},4326)`).join(" OR ");
  return `AND ${ranges.length > 1 ? `(${spatial})` : spatial}`;
};
const formatSimpleQuery = (input, engine, spatial) => {
  const { key, operator, value } = parseSimpleQuery(input);
  const regex = operator === "~";
  if (engine === "qlever") return `PREFIX osmkey: <https://www.openstreetmap.org/wiki/Key:>\nPREFIX geo: <http://www.opengis.net/ont/geosparql#>\nPREFIX geof: <http://www.opengis.net/def/function/geosparql/>\nSELECT DISTINCT ?osm ?geometry ?key ?value WHERE {\n  ?osm ${keyIri(key)} ${!operator || regex ? "?match" : literal(value)} .${regex ? `\n  FILTER(REGEX(STR(?match),${literal(value)}))` : ""}\n  ?osm geo:hasGeometry/geo:asWKT ?geom .${spatial ? `\n  ${spatial}` : ""}\n  BIND(geof:centroid(?geom) AS ?geometry)\n  ?osm ?key ?value .\n  FILTER(STRSTARTS(STR(?key),STR(osmkey:)))\n}`;
  if (engine === "overpass") return `[out:json][timeout:60];\nnwr[${overpassLiteral(key)}${operator ? operator + overpassLiteral(value) : ""}]${spatial};\nout tags center;`;
  if (engine !== "postpass") throw Error("Motor de consultas no disponible");
  const tag = !operator ? `tags ? ${sql(key)}` : regex ? `tags ? ${sql(key)}\nAND tags @? ${sql(`$.${literal(key)} ? (@ like_regex ${literal(value)})`)}::jsonpath` : `tags @> ${sql(JSON.stringify({ [key]: value }))}::jsonb`;
  return `SELECT osm_id,osm_type,tags,ST_PointOnSurface(geom) AS geom\nFROM postpass_pointlinepolygon\nWHERE ${tag}${spatial ? `\n${spatial}` : ""}`;
};
export const buildSimpleQuery = (input, engine, bounds, polygon = null, world = false) => formatSimpleQuery(input,engine,searchAreaFilter(engine,bounds,polygon,world));
export const buildSimpleTemplate = (input,engine) => formatSimpleQuery(input,engine,"{{pod:searchArea}}");
export const createSimpleEditor = ({ deps, parent, onChange, onActivate }) => {
  const { EditorView, EditorState, ViewPlugin, Decoration, keymap, history, historyKeymap, defaultKeymap, placeholder, linter, drawSelection } = deps;
  const mark = (name) => Decoration.mark({ class: `pod-simple-${name}` });
  const marks = Object.fromEntries(["key", "operator", "value"].map((name) => [name, mark(name)]));
  const decorate = (view) => {
    const text = view.state.doc.toString();
    let separator = -1;
    try { ({ separator } = splitKey(text)); } catch {}
    const ranges = [];
    const add = (from, to, name) => { if (to > from) ranges.push(marks[name].range(from, to)); };
    if (separator < 0) add(0, text.length, "key");
    else {
      add(0, separator, "key");
      add(separator, separator + 1, "operator");
      add(separator + 1, text.length, "value");
    }
    return Decoration.set(ranges, true);
  };
  const colors = ViewPlugin.fromClass(class {
    constructor(view) { this.decorations = decorate(view); }
    update(update) { if (update.docChanged) this.decorations = decorate(update.view); }
  }, { decorations: (plugin) => plugin.decorations });
  const view = new EditorView({ parent, extensions: [drawSelection(), history(), keymap.of([...historyKeymap, ...defaultKeymap]), placeholder("key · key=value · key~regex"), colors, linter((view) => {
    const text = view.state.doc.toString();
    if (!text.trim()) return [];
    try { parseSimpleQuery(text); return []; } catch (error) { return [{ from: 0, to: text.length, severity: "error", message: error.message }]; }
  }, { delay: 400 }), EditorState.transactionFilter.of((tr) => tr.docChanged && tr.newDoc.lines > 1 ? [] : tr), EditorView.contentAttributes.of({ "aria-label": "Consulta simple", "aria-multiline": "false", spellcheck: "false", autocapitalize: "off" }), EditorView.updateListener.of((update) => { if (update.docChanged) onChange?.(); })] });
  parent.addEventListener("pointerdown", onActivate);
  parent.addEventListener("focusin", onActivate);
  return { getQuery: () => view.state.doc.toString(), setQuery: (text) => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } }), focus: () => view.focus() };
};
