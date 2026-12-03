import { getIdentifier, normalizeOsmType } from "../export/osm-identifiers.js";
import { countOsmPairs, countPostpass } from "./response.js";
export const purgeResponseBatch = (raw, postpass, identifiers, indices) => {
  if (postpass) {
    const value = JSON.parse(raw);
    if (!Array.isArray(value.features)) throw Error("Respuesta Postpass sin entidades");
    const removed = new Set(indices);
    if ([...removed].some((index) => !Number.isInteger(index) || index < 0 || index >= value.features.length)) throw Error("Entidad Postpass no encontrada");
    value.features = value.features.filter((feature, index) => !removed.has(index));
    const cnt = countPostpass(value);
    return { raw: JSON.stringify(value), removed: removed.size, cnt };
  }
  const targets = new Set(identifiers.map(({ type, id }) => `${normalizeOsmType(type) || type}/${id}`));
  if (/^\s*</.test(raw)) {
    const documentValue = new DOMParser().parseFromString(raw, "text/xml");
    if (documentValue.querySelector("parsererror")) throw Error("Respuesta OSM XML inválida");
    let removed = 0;
    const pairs = [];
    for (const element of [...documentValue.documentElement.children]) {
      const type = element.localName;
      const id = element.getAttribute("id");
      if (targets.has(`${type}/${id}`)) { element.remove(); removed++; }
      else pairs.push([type, id]);
    }
    return { raw: new XMLSerializer().serializeToString(documentValue), removed, cnt: countOsmPairs(pairs) };
  }
  const value = JSON.parse(raw);
  if (!Array.isArray(value.elements)) throw Error("Respuesta OSM JSON sin elementos");
  const before = value.elements.length;
  value.elements = value.elements.filter(({ type, id }) => !targets.has(`${type}/${id}`));
  return { raw: JSON.stringify(value), removed: before - value.elements.length, cnt: countOsmPairs(value.elements.map(({ type, id }) => [type, id])) };
};
const purgeQLever = (result, nextGeo, excluded) => {
  const { raw, geo, qleverRows } = result;
  const value = JSON.parse(raw);
  const rows = value.results?.bindings;
  if (!Array.isArray(rows) || rows.length !== qleverRows.length) throw Error("Respuesta QLever sin correspondencia de filas");
  const remap = new Int32Array(geo.features.length).fill(-1);
  let nextIndex = 0;
  for (let i = 0; i < remap.length; i++) if (!excluded.has(i)) remap[i] = nextIndex++;
  const bindings = [];
  const mapping = new Int32Array(rows.length);
  let skipped = 0;
  for (let i = 0; i < rows.length; i++) {
    const index = qleverRows[i];
    if (index < -1 || index >= remap.length) throw Error("Índice de fila QLever no válido");
    if (index !== -1 && excluded.has(index)) continue;
    if (index === -1) skipped++;
    mapping[bindings.length] = index === -1 ? -1 : remap[index];
    bindings.push(rows[i]);
  }
  value.results.bindings = bindings;
  nextGeo.qlever_properties = { ...geo.qlever_properties, rows: bindings.length, skipped };
  return { raw: JSON.stringify(value), qleverRows: mapping.slice(0, bindings.length), removed: rows.length - bindings.length, cnt: countPostpass(nextGeo) };
};
export const purgeResult = (result, selected) => {
  const { geo, postpass, raw } = result;
  const identifiers = new Map();
  const requested = new Set(selected);
  for (const index of requested) {
    const item = getIdentifier(geo.features[index]);
    if (item) identifiers.set(`${item.type}/${item.id}`, item);
  }
  const indices = [];
  for (let i = 0; i < geo.features.length; i++) {
    const item = getIdentifier(geo.features[i]);
    if ((postpass && requested.has(i)) || (item && identifiers.has(`${item.type}/${item.id}`))) indices.push(i);
  }
  if (!indices.length) return null;
  const excluded = new Set(indices);
  const nextGeo = { ...geo, features: geo.features.filter((feature, index) => !excluded.has(index)) };
  const updated = result.qleverRows ? purgeQLever(result, nextGeo, excluded) : purgeResponseBatch(raw, postpass, [...identifiers.values()], indices);
  if (!postpass && !updated.removed) throw Error("Los objetos no figuran en la respuesta original");
  const { removed, ...data } = updated;
  return { result: { ...result, ...data, geo: nextGeo }, indices, removed };
};
