export const MISSING_NUMBER = -1;
const MIN_RANK = -0.5;
const emptyScale = Object.freeze({ rank: () => MISSING_NUMBER, lower: () => MIN_RANK, upper: () => MIN_RANK });
export const createFilterScale = (values = []) => {
  let sorted = Float64Array.from(values).sort();
  let length = 0;
  for (const value of sorted) if (Number.isFinite(value) && (!length || value !== sorted[length - 1])) sorted[length++] = value;
  if (!length) return emptyScale;
  if (length < sorted.length / 2) sorted = sorted.slice(0, length);
  if (length > 8388608) throw Error("Demasiados valores distintos para el filtro WebGL");
  const search = (value, inclusive) => {
    let low = 0;
    let high = length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (sorted[middle] < value || inclusive && sorted[middle] === value) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  return { rank: (value) => Number.isFinite(value) ? search(value, false) : MISSING_NUMBER, lower: (value) => search(value, false) + MIN_RANK, upper: (value) => search(value, true) + MIN_RANK };
};
const PASS = ["all", [">=", ["get", "podValue"], MIN_RANK], ["between", ["get", "podValue"], ["var", "minEle"], ["var", "maxEle"]]];
const BAD = ["any", ["<", ["get", "podValue"], MIN_RANK], ["<", ["get", "podValue"], ["var", "minEle"]], [">", ["get", "podValue"], ["var", "maxEle"]]];
const GEOMETRY_PASS = ["any", ["==", ["var", "geometryEnabled"], 0], ["all", [">=", ["get", "podGeomValue"], MIN_RANK], ["between", ["get", "podGeomValue"], ["var", "minGeom"], ["var", "maxGeom"]]]];
const OUTLIER_VALUE = ["all", [">=", ["get", "podValue"], MIN_RANK], ["any", ["<", ["get", "podValue"], ["var", "outlierMin"]], [">", ["get", "podValue"], ["var", "outlierMax"]]]];
const OUTLIER_PASS = ["any", ["!=", ["var", "outlierMode"], 2], OUTLIER_VALUE];
const SPATIAL_RARE = ["all", [">=", ["get", "podSpatial"], MIN_RANK], [">", ["get", "podSpatial"], ["var", "spatialThreshold"]]];
const SPATIAL_PASS = ["any", ["<", ["var", "spatialMode"], 2], ["all", ["==", ["var", "spatialMode"], 2], SPATIAL_RARE], ["all", ["==", ["var", "spatialMode"], 3], [">=", ["get", "podSpatial"], MIN_RANK], ["!", SPATIAL_RARE]]];
const SPATIAL_ACTIVE = ["all", [">", ["var", "spatialMode"], 0], SPATIAL_RARE];
export const OUTLIER_ACTIVE = ["all", ["==", ["var", "outlierMode"], 1], OUTLIER_VALUE];
export const FILTER = ["all", [">=", ["get", "podColor"], 0], ["any", ["==", ["var", "numericEnabled"], 0], ["==", ["var", "showErrors"], 1], PASS], GEOMETRY_PASS, OUTLIER_PASS, SPATIAL_PASS];
const NUMERIC_BAD = ["all", ["==", ["var", "numericEnabled"], 1], BAD];
const PACKED_COLOR = ["get", "podColor"];
const RED = ["case", SPATIAL_ACTIVE, 244, OUTLIER_ACTIVE, 237, NUMERIC_BAD, 239, ["floor", ["/", PACKED_COLOR, 65536]]];
const GREEN = ["case", SPATIAL_ACTIVE, 98, OUTLIER_ACTIVE, 153, NUMERIC_BAD, 132, ["floor", ["%", ["/", PACKED_COLOR, 256], 256]]];
const BLUE = ["case", SPATIAL_ACTIVE, 100, OUTLIER_ACTIVE, 134, NUMERIC_BAD, 145, ["%", PACKED_COLOR, 256]];
export const styleColor = (alpha) => ["color", RED, GREEN, BLUE, alpha];
export const DEFAULT_FILTER_VARS = Object.freeze({ minEle: -1000000, maxEle: 1000000, numericEnabled: 0, showErrors: 0, minGeom: 0, maxGeom: 0, geometryEnabled: 0, outlierMode: 0, outlierMin: 0, outlierMax: 0, spatialMode: 0, spatialThreshold: 0 });
export const filterVariables = (options = {}, scales = {}) => {
  const numeric = scales.podValue || emptyScale;
  const geometry = scales.podGeomValue || emptyScale;
  const spatial = scales.podSpatial || emptyScale;
  return { minEle: numeric.lower(Number(options.numericMin) || 0), maxEle: numeric.upper(Number(options.numericMax) || 0), numericEnabled: options.numericEnabled && options.numericKey ? 1 : 0, showErrors: options.numericShowErrors ? 1 : 0, minGeom: geometry.lower(Number(options.geometryMin) || 0), maxGeom: geometry.upper(Number(options.geometryMax) || 0), geometryEnabled: options.geometryEnabled ? 1 : 0, outlierMode: options.outlierMode === "only" ? 2 : options.outlierMode === "highlight" ? 1 : 0, outlierMin: numeric.lower(Number(options.outlierMin) || 0), outlierMax: numeric.upper(Number(options.outlierMax) || 0), spatialMode: options.spatialEnabled ? options.spatialDisplay === "isolated" ? 2 : options.spatialDisplay === "normal" ? 3 : 1 : 0, spatialThreshold: spatial.upper(Number(options.spatialThreshold) || 0) };
};
export const matchesFilter = (feature, vars, ignoreGeometry = false) => {
  if (!feature || feature.get("podColor") < 0) return false;
  if (vars.outlierMode === 2) {
    const value = feature.get("podValue");
    if (!(value >= MIN_RANK && (value < vars.outlierMin || value > vars.outlierMax))) return false;
  }
  if (vars.spatialMode >= 2) {
    const spatial = feature.get("podSpatial");
    if (!(spatial >= MIN_RANK && (vars.spatialMode === 2 ? spatial > vars.spatialThreshold : spatial <= vars.spatialThreshold))) return false;
  }
  if (vars.numericEnabled && !vars.showErrors) {
    const value = feature.get("podValue");
    if (!(value >= MIN_RANK && value >= vars.minEle && value <= vars.maxEle)) return false;
  }
  if (!ignoreGeometry && vars.geometryEnabled) {
    const measure = feature.get("podGeomValue");
    if (!(measure >= MIN_RANK && measure >= vars.minGeom && measure <= vars.maxGeom)) return false;
  }
  return true;
};
const glslNumber = (value) => {
  const text = Math.abs(value) >= 1e6 ? value.toExponential() : String(value);
  const [mantissa, exponent] = text.split("e");
  return (mantissa.includes(".") ? mantissa : `${mantissa}.0`) + (exponent === undefined ? "" : `e${exponent}`);
};
const glslPredicate = (expression) => {
  if (typeof expression === "number") return glslNumber(expression);
  const [operator, ...args] = expression;
  if (operator === "get") return `a_${args[0]}`;
  if (operator === "var") return `u_${args[0]}`;
  const values = args.map(glslPredicate);
  if (operator === "all" || operator === "any") return `(${values.join(operator === "all" ? " && " : " || ")})`;
  if (operator === "!") return `(!${values[0]})`;
  if (operator === "between") return `(${values[0]} >= ${values[1]} && ${values[0]} <= ${values[2]})`;
  if (["==", "!=", "<", ">", "<=", ">="].includes(operator)) return `(${values[0]} ${operator} ${values[1]})`;
  throw Error(`Operador de filtro no compatible: ${operator}`);
};
export const GLOW_FILTER = Object.freeze({ discard: `!${glslPredicate(FILTER)}`, outlier: glslPredicate(OUTLIER_ACTIVE), spatial: glslPredicate(SPATIAL_ACTIVE), invalid: glslPredicate(NUMERIC_BAD) });
