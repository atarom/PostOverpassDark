import { put, get } from "./arithmetic.js";
import { maskIgnored } from "../query/id-lists.js";
import { encodeContextIds, decodeContextIds } from "./context-ids.js";
import { checkShareSize, createShareWriter } from "./share-limits.js";
const encoder = new TextEncoder();
const blocks = /(?<![\p{L}\p{N}_:$?-])(?:VALUES\s+[?$][\p{L}\p{N}_\p{M}]+\s*\{([^{}]*)\}|VALUES\s*\(\s*[?$][\p{L}\p{N}_\p{M}]+\s*\)\s*\{([^{}]*)\}|IN\s*\(([^()]*)\))/gdiu;
const idPattern = String.raw`(?:(<https?://(?:www\.)?openstreetmap\.org/(?:node|way|relation)/)([1-9]\d*)>|([A-Za-z_][\w.-]*:|:)([1-9]\d*))`;
const writeBytes = (writer, bytes) => {
  put(writer, bytes.length);
  writer.append(bytes);
};
const readBytes = (bytes, position) => {
  const length = get(bytes, position);
  if (length > bytes.length - position.i) throw Error("Texto QLever incompleto");
  const value = bytes.subarray(position.i, position.i + length);
  position.i += length;
  return value;
};
function* findRuns(query) {
  const masked = maskIgnored(query, "qlever");
  for (const match of masked.matchAll(blocks)) {
    const group = match[1] !== undefined ? 1 : match[2] !== undefined ? 2 : 3;
    const [start, end] = match.indices[group];
    const source = query.slice(start, end);
    if (source !== match[group]) continue;
    const term = new RegExp(group === 2 ? String.raw`(\(\s*)${idPattern}(\s*\))` : `()${idPattern}()`, "y");
    const separator = group === 3 ? /\s*,\s*/y : /\s+/y;
    const runs = [];
    let cursor = source.match(/^\s*/)[0].length, run = null, gap = "", valid = true;
    while (cursor < source.length) {
      term.lastIndex = cursor;
      const token = term.exec(source);
      if (!token) { valid = false; break; }
      const id = Number(token[3] ?? token[5]);
      const prefix = token[1] + (token[2] ?? token[4]);
      const suffix = (token[2] ? ">" : "") + token[6];
      const safe = Number.isSafeInteger(id) && prefix.length <= 256 && suffix.length <= 256;
      if (safe && run && prefix === run.prefix && suffix === run.suffix && id > run.ids.at(-1) && gap.length <= 256 && (run.ids.length === 1 || gap === run.separator)) {
        run.separator = gap;
        run.ids.push(id);
        run.end = start + term.lastIndex;
      } else {
        if (run?.ids.length >= 2) runs.push(run);
        run = safe ? { start: start + cursor, end: start + term.lastIndex, prefix, suffix, separator: "", ids: [id] } : null;
      }
      cursor = term.lastIndex;
      if (/^\s*$/.test(source.slice(cursor))) break;
      separator.lastIndex = cursor;
      const next = separator.exec(source);
      if (!next || separator.lastIndex === source.length) { valid = false; break; }
      gap = next[0];
      cursor = separator.lastIndex;
    }
    if (!valid) continue;
    if (run?.ids.length >= 2) runs.push(run);
    yield* runs;
  }
}
export function encodeQleverIds(data, query) {
  checkShareSize(data.length);
  const headerLength = data.length - encoder.encode(query).length;
  if (headerLength < 0) return null;
  const groups = [];
  let totalIds = 0;
  for (const group of findRuns(query)) {
    totalIds += group.ids.length;
    if (groups.length >= 10000 || totalIds > 500000) return null;
    groups.push(group);
  }
  if (!groups.length) return null;
  const writer = createShareWriter();
  writeBytes(writer, data.subarray(0, headerLength));
  put(writer, groups.length);
  let cursor = 0;
  for (const { start, end, prefix, suffix, separator, ids } of groups) {
    const literal = createShareWriter();
    for (const text of [prefix, suffix, separator]) {
      const bytes = encoder.encode(text);
      if (bytes.length > 256) return null;
      writeBytes(literal, bytes);
    }
    literal.append(encoder.encode(query.slice(cursor, start)));
    writeBytes(writer, literal.finish());
    put(writer, ids.length);
    let previous = 0;
    for (const id of ids) {
      put(writer, id - previous);
      previous = id;
    }
    cursor = end;
  }
  writeBytes(writer, encoder.encode(query.slice(cursor)));
  const result = encodeContextIds(writer.finish());
  result[0] = 7;
  return result;
}
export function decodeQleverIds(data) {
  checkShareSize(data.length);
  if (data[0] !== 7) throw Error("Formato QLever no válido");
  const context = data.slice();
  context[0] = 4;
  const packed = decodeContextIds(context);
  const position = { i: 0 }, writer = createShareWriter();
  writer.append(readBytes(packed, position));
  const groups = get(packed, position);
  if (!groups || groups > 10000) throw Error("Cantidad de listas QLever no válida");
  let totalIds = 0;
  for (let group = 0; group < groups; group++) {
    const literal = readBytes(packed, position), offset = { i: 0 };
    const prefix = readBytes(literal, offset), suffix = readBytes(literal, offset), separator = readBytes(literal, offset);
    if (!prefix.length || prefix.length > 256 || suffix.length > 256 || !separator.length || separator.length > 256) throw Error("Patrón QLever no válido");
    writer.append(literal.subarray(offset.i));
    const count = get(packed, position);
    totalIds += count;
    if (count < 2 || totalIds > 500000) throw Error("Cantidad de IDs QLever no válida");
    let id = 0;
    for (let i = 0; i < count; i++) {
      const delta = get(packed, position);
      id += delta;
      if (delta < 1 || !Number.isSafeInteger(id)) throw Error("ID QLever no válido");
      if (i) writer.append(separator);
      writer.append(prefix);
      writer.append(encoder.encode(String(id)));
      writer.append(suffix);
    }
  }
  writer.append(readBytes(packed, position));
  if (position.i !== packed.length) throw Error("Datos QLever adicionales");
  return writer.finish();
}
