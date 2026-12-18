import { polygonBBox, drawnPolygon } from "./query-polygon.js";
export const roundCoordinate = (value) => Number(value.toFixed(7));
export const wrapLongitude = (value) => value >= -180 && value < 180 ? value : ((value + 180) % 360 + 360) % 360 - 180;
const longitudeSpan = (west, east) => {
  const width = east - west, full = width >= 360;
  const left = full ? -180 : wrapLongitude(west);
  return { left, right: full ? 180 : left + width, full };
};
export const normalizeBBox = ({ west, south, east, north }, message = "Extensión del mapa no válida") => {
  if (![west, south, east, north].every(Number.isFinite) || east <= west || north <= south) throw Error(message);
  const span = longitudeSpan(west, east);
  let left = roundCoordinate(span.left), right = roundCoordinate(span.right);
  const low = roundCoordinate(Math.max(-90, south)), high = roundCoordinate(Math.min(90, north));
  if (left === 180) { left = -180; right = roundCoordinate(right - 360); }
  if (right <= left || high <= low) throw Error(message);
  return { left, right, south: low, north: high, full: span.full };
};
export const bboxRanges = ({ left, right }) => right <= 180 ? [[left, right]] : [[left, 180], [-180, roundCoordinate(right - 360)]];
const validateBBox = (value) => {
  if (!Array.isArray(value) || value.length !== 4 || !value.every(Number.isFinite)) throw Error("BBox no válido");
  const box = value.map(roundCoordinate);
  const [west, south, east, north] = box;
  if (west < -180 || east > 180 || south < -85.0511288 || north > 85.0511288 || west >= east || south >= north) throw Error("BBox no válido o cruza el antimeridiano");
  return box;
};
export const bboxBounds = ([west, south, east, north]) => ({ west, south, east, north });
export const visibleBBox = (map, ol) => {
  const view = map.getView();
  const extent = view.calculateExtent(map.getSize() || [1024, 768]);
  const [west, south] = ol.proj.transform([extent[0], extent[1]], view.getProjection(), "EPSG:4326");
  const [east, north] = ol.proj.transform([extent[2], extent[3]], view.getProjection(), "EPSG:4326");
  return [west, south, east, north];
};
const drawnBBox = (extent, projection, ol) => {
  const [west, south] = ol.proj.transform(extent.slice(0, 2), projection, "EPSG:4326");
  const [east, north] = ol.proj.transform(extent.slice(2, 4), projection, "EPSG:4326");
  const { left, right } = longitudeSpan(west, east);
  return validateBBox([left, Math.max(-85.0511288, south), right, Math.min(85.0511288, north)]);
};
export const createQueryBBox = ({ ol, map, control, beforeDraw, isBlocked = () => false }) => {
  const target = map.getTargetElement();
  const source = new ol.source.Vector({ wrapX: false });
  const fill = new ol.style.Fill({ color: "rgba(138,198,223,0.10)" });
  const stroke = new ol.style.Stroke({ color: "#8ac6df", width: 2.5, lineDash: [8,5] });
  const outline = new ol.style.Style({ fill, stroke });
  const vertices = new ol.style.Style({ geometry: (feature) => new ol.geom.MultiPoint(feature.getGeometry().getCoordinates()[0].slice(0,-1)), image: new ol.style.Circle({ radius: 4, fill: new ol.style.Fill({ color: "#8ac6df" }), stroke: new ol.style.Stroke({ color: "#203b47", width: 1.5 }) }) });
  const layer = new ol.layer.Vector({ source, style: [outline,vertices], zIndex: 90 });
  layer.setMap(map);
  const buttons = Object.fromEntries([["bbox","BBox"],["polygon","Poly"],["world","ALL"]].map(([kind,label]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "pod-query-bbox";
    button.textContent = label;
    control?.append(button);
    return [kind,button];
  }));
  let drawing = null, drag = null, box = null, polygon = null, world = false, feature = null, editing = null;
  const projection = () => map.getView().getProjection();
  const project = (coordinate) => ol.proj.transform(coordinate,"EPSG:4326",projection());
  const rect = ([w,s,e,n]) => [[w,s],[e,s],[e,n],[w,n]];
  const closed = (ring) => [...ring,ring[0]];
  const activeKind = () => world ? "world" : polygon ? "polygon" : box ? "bbox" : null;
  const hasSelection = () => Boolean(drawing || activeKind());
  let selected = false;
  const refresh = () => {
    for (const [kind,button] of Object.entries(buttons)) {
      const active = activeKind() === kind;
      const drawingNow = drawing === kind;
      const name = kind === "bbox" ? "BBox" : "polígono";
      button.dataset.state = drawingNow ? "drawing" : active ? "fixed" : "visible";
      button.setAttribute("aria-pressed",String(drawingNow || active));
      button.title = kind === "world" ? active ? "Desactivar búsqueda mundial" : "Búsqueda mundial sin límite espacial" : drawingNow ? `Cancelar dibujo de ${name} (Esc)` : active ? `Eliminar ${name} de consulta` : kind === "bbox" ? "Dibujar BBox de consulta: arrastra un rectángulo" : "Dibujar polígono de consulta: clics y doble clic para terminar";
      button.setAttribute("aria-label",button.title);
    }
    target.classList.toggle("pod-bbox-drawing",Boolean(drawing));
    const nextSelected = hasSelection();
    if (selected !== nextSelected) {
      selected = nextSelected;
      map.dispatchEvent("pod:bboxselectionchange");
    }
  };
  const cancelDrawing = () => {
    if (!drawing) return;
    const interaction = drag;
    drawing = null;
    drag = null;
    interaction?.abortDrawing?.();
    if (interaction) map.removeInteraction(interaction);
  };
  const cancel = () => {
    if (!drawing) return;
    cancelDrawing();
    refresh();
  };
  const paint = () => {
    source.clear();
    feature = null;
    const ring = polygon || (box && rect(box));
    if (ring) {
      feature = new ol.Feature({ geometry: new ol.geom.Polygon([closed(ring).map(project)]) });
      source.addFeature(feature);
    }
    modify.setActive(Boolean(polygon));
    refresh();
  };
  const commit = (nextBox,nextPolygon,nextWorld = false) => {
    cancelDrawing();
    box = nextBox;
    polygon = nextPolygon;
    world = nextWorld;
    paint();
    map.dispatchEvent("pod:bboxchange");
  };
  const set = (value) => commit(value,null);
  const setPolygon = (value) => commit(null,value);
  const fail = (error) => { cancel(); paint(); map.dispatchEvent({ type: "pod:bboxerror", message: error.message }); };
  const allowed = () => !drawing && !isBlocked();
  const primary = (event) => event.originalEvent.button === 0 && event.originalEvent.isPrimary !== false;
  const pixelDistance = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]);
  const nearEdge = (event) => feature && pixelDistance(event.pixel,map.getPixelFromCoordinate(feature.getGeometry().getClosestPoint(event.coordinate))) <= 12;
  const commitGeometry = (item, kind) => {
    try {
      const geometry = item.getGeometry();
      if (kind === "bbox") set(drawnBBox(geometry.getExtent(),projection(),ol));
      else setPolygon(drawnPolygon(geometry.getCoordinates()[0],projection(),ol));
    } catch (error) { fail(error); }
  };
  const modify = new ol.interaction.Modify({ source, pixelTolerance: 12, style: new ol.style.Style({ image: new ol.style.Circle({ radius: 6, fill: new ol.style.Fill({ color: "#8ac6df" }), stroke: new ol.style.Stroke({ color: "#203b47", width: 2 }) }) }), condition: (event) => allowed() && Boolean(polygon) && primary(event), insertVertexCondition: () => allowed() && Boolean(polygon), deleteCondition: (event) => allowed() && Boolean(polygon) && event.type === "singleclick" && event.originalEvent.altKey });
  modify.on("modifyend", () => {
    if (!polygon || !feature) return;
    commitGeometry(feature, "polygon");
  });
  const move = new ol.interaction.Pointer({
    handleDownEvent: (event) => {
      if (!allowed() || !feature || !primary(event)) return false;
      const geometry = feature.getGeometry();
      const ring = geometry.getCoordinates()[0];
      const corner = box ? ring.slice(0,-1).findIndex((p)=>pixelDistance(event.pixel,map.getPixelFromCoordinate(p)) <= 12) : -1;
      if (corner < 0 && (!geometry.intersectsCoordinate(event.coordinate) || polygon && nearEdge(event))) return false;
      editing = { changed: false, corner, start: event.coordinate.slice(), ring: ring.map((p)=>p.slice()) };
      return true;
    },
    handleDragEvent: (event) => {
      if (!editing || !feature) return;
      editing.changed = true;
      const { corner,start,ring } = editing;
      const [x,y] = event.coordinate;
      if (corner >= 0) {
        const opposite = ring[(corner+2)%4];
        feature.getGeometry().setCoordinates([closed(rect([Math.min(x,opposite[0]),Math.min(y,opposite[1]),Math.max(x,opposite[0]),Math.max(y,opposite[1])]))]);
      } else feature.getGeometry().setCoordinates([ring.map(([a,b])=>[a+x-start[0],b+y-start[1]])]);
    },
    handleUpEvent: () => {
      if (!editing || !feature) { editing = null; return false; }
      const changed = editing.changed;
      editing = null;
      if (!changed) return false;
      commitGeometry(feature, box ? "bbox" : "polygon");
      return false;
    }
  });
  modify.setActive(false);
  map.addInteraction(move);
  map.addInteraction(modify);
  for (const [kind,button] of Object.entries(buttons)) button.addEventListener("click", () => {
    if (kind === "world") {
      const next = !world;
      cancel();
      if (next) beforeDraw();
      commit(null,null,next);
      return;
    }
    if (drawing === kind) { cancel(); return; }
    if (!drawing && activeKind() === kind) { set(null); return; }
    cancel();
    beforeDraw();
    if (activeKind()) commit(null,null);
    drawing = kind;
    const interaction = kind === "bbox" ? new ol.interaction.DragBox({ className: "pod-query-bbox-drag", condition: primary, boxEndCondition: (event,start,end) => event.originalEvent.type !== "pointercancel" && Math.abs(end[0]-start[0]) >= 5 && Math.abs(end[1]-start[1]) >= 5 }) : new ol.interaction.Draw({ type: "Polygon", maxPoints: 500, style: [outline], stopClick: true });
    drag = interaction;
    if (kind === "bbox") interaction.on("boxend", () => {
      if (drag !== interaction) return;
      commitGeometry(interaction, "bbox");
    });
    else interaction.on("drawend", ({feature: drawn}) => {
      queueMicrotask(() => {
        if (drag !== interaction) return;
        commitGeometry(drawn, "polygon");
      });
    });
    map.addInteraction(interaction);
    refresh();
  });
  document.addEventListener("keydown", (event) => { if (drawing && event.key === "Escape") { const button = buttons[drawing]; cancel(); button.focus(); } });
  refresh();
  return { get: () => world ? [-180,-90,180,90] : polygon ? polygonBBox(polygon) : box?.slice() ?? null, isWorld: () => world, hasSelection, getPolygon: () => polygon?.map((p)=>p.slice()) ?? null, clear: () => commit(null,null), cancel, isDrawing: () => Boolean(drawing), isEditing: () => Boolean(editing), cursorAt: (event) => allowed() && feature && (feature.getGeometry().intersectsCoordinate(event.coordinate) || nearEdge(event)) ? "grab" : "" };
};
