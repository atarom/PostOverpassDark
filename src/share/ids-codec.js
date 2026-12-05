import { put, get } from "./arithmetic.js";
import { findIdLists } from "../query/id-lists.js";
import { MAX_SHARE_BYTES, checkShareSize } from "./share-limits.js";
const encoder = new TextEncoder();
const writeBytes = (target, bytes) => {
  put(target, bytes.length);
  for (const byte of bytes) target.push(byte);
};
export const encodeIdLists = (data, query, engine) => {
  const headerLength = data.length - encoder.encode(query).length;
  if (headerLength < 0) return null;
  const groups = [];
  for (const { start, end, source, iri } of findIdLists(query, engine)) {
    if (iri || /\s/.test(source)) continue;
    const values = source.split(",").map(Number);
    if (values.length < 3 || values.some((value, index) => !Number.isSafeInteger(value) || value <= 0 || index > 0 && value <= values[index - 1]) || values.join(",") !== source) continue;
    groups.push({ start, end, values });
  }
  if (!groups.length) return null;
  const output = [];
  writeBytes(output, data.subarray(0, headerLength));
  put(output, groups.length);
  let cursor = 0;
  for (const { start, end, values } of groups) {
    writeBytes(output, encoder.encode(query.slice(cursor, start)));
    put(output, values.length);
    let previous = 0;
    for (const value of values) {
      put(output, value - previous);
      previous = value;
    }
    cursor = end;
  }
  writeBytes(output, encoder.encode(query.slice(cursor)));
  return output.length <= MAX_SHARE_BYTES ? new Uint8Array(output) : null;
};
export const decodeIdLists = (data) => {
  checkShareSize(data.length);
  const pos = { i: 0 }, parts = [];
  let total = 0, totalIds = 0;
  const readLiteral = (error = "Texto de IDs incompleto") => {
    const length = get(data, pos);
    if (length > data.length - pos.i) throw Error(error);
    total += length;
    checkShareSize(total);
    parts.push(data.subarray(pos.i, pos.i + length));
    pos.i += length;
  };
  readLiteral("Cabecera de IDs incompleta");
  const groups = get(data, pos);
  if (!groups || groups > 10000) throw Error("Cantidad de listas de IDs no válida");
  for (let group = 0; group < groups; group++) {
    readLiteral();
    const count = get(data, pos);
    totalIds += count;
    if (!count || totalIds > 500000) throw Error("Lista de IDs no válida");
    const values = [];
    let previous = 0;
    for (let i = 0; i < count; i++) {
      const delta = get(data, pos);
      previous += delta;
      if (delta < 1 || !Number.isSafeInteger(previous)) throw Error("Secuencia de IDs no válida");
      const value = String(previous);
      total += value.length + (i ? 1 : 0);
      checkShareSize(total);
      values.push(value);
    }
    parts.push(encoder.encode(values.join(",")));
  }
  readLiteral();
  if (pos.i !== data.length) throw Error("Datos de IDs adicionales");
  const result = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
};
