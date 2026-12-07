export const createSimpleAreaInput = ({ parent, onActivate, onChange }) => {
  const input = document.createElement("input");
  input.id = "simpleArea";
  input.type = "text";
  input.placeholder = "Zona (Nominatim)";
  input.setAttribute("aria-label", "Zona geográfica de búsqueda mediante Nominatim (opcional)");
  input.title = "Zona geográfica opcional. Si está vacía, se utiliza la zona actual del mapa.";
  input.autocomplete = "off";
  input.spellcheck = false;
  parent.append(input);
  for (const event of ["pointerdown", "focusin"]) input.addEventListener(event, onActivate);
  input.addEventListener("input", onChange);
  return input;
};
export const applySimpleArea = (template, engine, id) => {
  if (!Number.isSafeInteger(id) || id < 1 || id > Number.MAX_SAFE_INTEGER - 3600000000) throw Error("Zona OSM no válida");
  const marker = "{{pod:searchArea}}";
  const at = template.lastIndexOf(marker);
  if (at < 0) throw Error("La consulta simple no contiene filtro espacial");
  const replace = (value) => template.slice(0, at) + value + template.slice(at + marker.length);
  if (engine === "overpass") {
    const query = replace("(area.searchArea)");
    const header = query.indexOf(";\n") + 2;
    if (header < 2) throw Error("Cabecera Overpass no válida");
    const select = `area(${3600000000 + id})->.searchArea;`;
    return query.slice(0, header) + select + "\n" + query.slice(header);
  }
  if (engine === "postpass") return replace(`AND EXISTS (SELECT 1 FROM postpass_polygon AS search_area WHERE search_area.osm_type = 'R' AND search_area.osm_id = ${id} AND ST_Intersects(postpass_pointlinepolygon.geom,search_area.geom))`);
  if (engine === "qlever") return replace(`<https://www.openstreetmap.org/relation/${id}> geo:hasGeometry/geo:asWKT ?searchArea .\n  FILTER(geof:sfIntersects(?geom,?searchArea))`);
  throw Error("Motor de consultas no disponible");
};
export const createSimpleAreaOutline = ({ map, ol }) => {
  const source = new ol.source.Vector({ wrapX: false });
  const layer = new ol.layer.Vector({ source, style: { "stroke-color": "#85d5ef", "stroke-width": 1.5, "stroke-line-dash": [7, 5] } });
  const layers = map.getLayers();
  const index = layers.getArray().findIndex((item) => item instanceof ol.layer.WebGLVector);
  layers.insertAt(index < 0 ? layers.getLength() : index, layer);
  const format = new ol.format.GeoJSON();
  let current = null;
  const clear = () => {
    if (!current) return;
    current = null;
    source.clear(true);
  };
  const show = (geometry) => {
    if (current && current === geometry) return true;
    clear();
    if (!geometry) return false;
    try {
      const rings = geometry.type === "Polygon" ? geometry.coordinates : geometry.type === "MultiPolygon" ? geometry.coordinates.flat() : [];
      if (!Array.isArray(rings) || !rings.length || !rings.every((ring) => Array.isArray(ring) && ring.length >= 4 && ring.every((point) => Array.isArray(point) && Number.isFinite(point[0]) && Number.isFinite(point[1])))) return false;
      const lines = format.readGeometry({ type: "MultiLineString", coordinates: rings }, { dataProjection: "EPSG:4326", featureProjection: map.getView().getProjection() });
      if (!lines || !lines.getExtent().every(Number.isFinite)) return false;
      source.addFeature(new ol.Feature({ geometry: lines }));
      current = geometry;
      return true;
    } catch {
      return false;
    }
  };
  const fit = () => {
    if (!current) return;
    const extent = source.getExtent();
    if (extent.every(Number.isFinite)) map.getView().fit(extent, { padding: [28, 28, 28, 28], maxZoom: 17, duration: 300 });
  };
  return { show, clear, fit };
};
