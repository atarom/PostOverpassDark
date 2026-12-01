const numeric = String.raw`(\d+(?:\s*,\s*\d+)*)`;
const column = String.raw`(?<![\p{L}\p{N}_$])(?:osm_id|id|"osm_id"|"id")`;
const variable = String.raw`[?$](?:osm_id|id|osm|element|feature)`;
const osmIri = String.raw`<https?://(?:www\.)?openstreetmap\.org/(?:node|way|relation)/[1-9]\d*>`;
const osmIriPattern = new RegExp(`^${osmIri}$`);
const patterns = {
  overpass: new RegExp(String.raw`\(\s*id\s*:\s*${numeric}\s*\)`, "gdi"),
  postpass: new RegExp(String.raw`${column}(?:\s+(?:NOT\s+)?IN\s*\(\s*${numeric}\s*\)|\s*=\s*ANY\s*\(\s*ARRAY\s*\[\s*${numeric}\s*\]\s*(?:::\s*(?:bigint|int8|integer|int4|int|smallint|int2)\s*\[\s*\])?\s*\))`, "gdiu"),
  qlever: new RegExp(String.raw`${variable}\s+(?:NOT\s+)?IN\s*\(\s*(?:${numeric}|(${osmIri}(?:\s*,\s*${osmIri})*))\s*\)`, "gdi")
};
const maskIgnored = (query, engine) => {
  if (!/["'$<{#]|\/\/|--|\/\*/.test(query)) return query;
  const sql = engine === "postpass", sparql = engine === "qlever";
  const chars = query.split("");
  const blank = (start, end) => { for (let j = start; j < end; j++) chars[j] = "\0"; };
  for (let i = 0; i < query.length;) {
    const start = i, char = query[i];
    if (query.startsWith("{{", i)) {
      let depth = 1;
      i += 2;
      while (i < query.length && depth) {
        if (query.startsWith("{{", i)) { depth++; i += 2; }
        else if (query.startsWith("}}", i)) { depth--; i += 2; }
        else i++;
      }
    } else if (sql && query.startsWith("--", i) || !sql && !sparql && query.startsWith("//", i) || sparql && char === "#") {
      while (i < query.length && query[i] !== "\r" && query[i] !== "\n") i++;
    } else if (!sparql && query.startsWith("/*", i)) {
      let depth = 1;
      i += 2;
      while (i < query.length && depth) {
        if (query.startsWith("/*", i)) { depth++; i += 2; }
        else if (query.startsWith("*/", i)) { depth--; i += 2; }
        else i++;
      }
    } else if (char === "'" || char === '"') {
      const quote = sparql && query.startsWith(char.repeat(3), i) ? char.repeat(3) : char;
      const escaped = !sql || char === "'" && /[Ee]/.test(query[i - 1] || "") && !/[\p{L}\p{N}_$]/u.test(query[i - 2] || "");
      i += quote.length;
      while (i < query.length) {
        if (escaped && query[i] === "\\") { i += 2; continue; }
        if (query.startsWith(quote, i)) {
          i += quote.length;
          if (sql && query[i] === char) { i++; continue; }
          break;
        }
        i++;
      }
      if (sql && /^"(?:osm_id|id)"$/i.test(query.slice(start, i))) continue;
    } else if (sql && char === "$" && !/[\p{L}\p{N}_$]/u.test(query[i - 1] || "")) {
      const tag = query.slice(i).match(/^\$(?:[A-Za-z_]\w*)?\$/)?.[0];
      if (!tag) { i++; continue; }
      const end = query.indexOf(tag, i + tag.length);
      i = end < 0 ? query.length : end + tag.length;
    } else if (sparql && char === "<") {
      const iri = query.slice(i).match(/^<[^<>"{}|^`\\\s]*>/)?.[0];
      if (!iri) { i++; continue; }
      i += iri.length;
      if (osmIriPattern.test(iri)) continue;
    } else { i++; continue; }
    blank(start, Math.min(i, query.length));
  }
  return chars.join("");
};
export function* findIdLists(query, engine) {
  const pattern = patterns[engine];
  if (!pattern || typeof query !== "string") return;
  for (const match of maskIgnored(query, engine).matchAll(pattern)) {
    const index = match[1] !== undefined ? 1 : 2;
    const [start, end] = match.indices[index];
    const iri = engine === "qlever" && index === 2;
    const source = query.slice(start, end);
    if (source !== match[index]) continue;
    yield { start, end, source, iri };
  }
}
const compareDigits = (a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
const iriParts = value => value.match(/\/(node|way|relation)\/([1-9]\d*)>$/).slice(1);
const compareIris = (a, b) => {
  const [typeA, idA] = iriParts(a), [typeB, idB] = iriParts(b);
  return typeA < typeB ? -1 : typeA > typeB ? 1 : compareDigits(idA, idB) || (a < b ? -1 : a > b ? 1 : 0);
};
export const normalizeIdLists = (query, engine) => {
  let output = "", cursor = 0;
  for (const { start, end, source, iri } of findIdLists(query, engine)) {
    const values = source.split(/\s*,\s*/);
    const ids = iri ? values : values.map(value => value.replace(/^0+(?=\d)/, ""));
    if (!iri && ids.includes("0")) continue;
    const compare = iri ? compareIris : compareDigits;
    if (ids.some((value, i) => i && compare(ids[i - 1], value) >= 0)) {
      ids.sort(compare);
      let length = 1;
      for (let i = 1; i < ids.length; i++) if (ids[i] !== ids[length - 1]) ids[length++] = ids[i];
      ids.length = length;
    }
    const normalized = ids.join(",");
    if (source === normalized) continue;
    output += query.slice(cursor, start) + normalized;
    cursor = end;
  }
  return cursor ? output + query.slice(cursor) : query;
};
