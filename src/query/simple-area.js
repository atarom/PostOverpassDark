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
    const query = replace("(area.podArea)");
    const header = query.indexOf(";\n") + 2;
    if (header < 2) throw Error("Cabecera Overpass no válida");
    const select = `area(${3600000000 + id})->.podArea;`;
    return query.slice(0, header) + select + "\n" + query.slice(header);
  }
  if (engine === "postpass") return replace(`AND EXISTS (SELECT 1 FROM postpass_polygon AS pod_area WHERE pod_area.osm_type = 'R' AND pod_area.osm_id = ${id} AND ST_Intersects(postpass_pointlinepolygon.geom,pod_area.geom))`);
  if (engine === "qlever") return replace(`<https://www.openstreetmap.org/relation/${id}> geo:hasGeometry/geo:asWKT ?podArea .\n  FILTER(geof:sfIntersects(?geom,?podArea))`);
  throw Error("Motor de consultas no disponible");
};
