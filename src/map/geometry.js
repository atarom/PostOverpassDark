const EARTH_RADIUS = 6371008.8;
const radians = (value) => value * Math.PI / 180;
const degrees = (value) => value * 180 / Math.PI;
export const bearing = ([lon1, lat1], [lon2, lat2]) => {
  const a = radians(lat1);
  const b = radians(lat2);
  const delta = radians(lon2 - lon1);
  return Math.atan2(Math.sin(delta) * Math.cos(b), Math.cos(a) * Math.sin(b) - Math.sin(a) * Math.cos(b) * Math.cos(delta));
};
export const destination = ([longitude, latitude], distance, direction) => {
  const lat = radians(latitude);
  const lon = radians(longitude);
  const arc = distance / EARTH_RADIUS;
  const targetLat = Math.asin(Math.sin(lat) * Math.cos(arc) + Math.cos(lat) * Math.sin(arc) * Math.cos(direction));
  const targetLon = lon + Math.atan2(Math.sin(direction) * Math.sin(arc) * Math.cos(lat), Math.cos(arc) - Math.sin(lat) * Math.sin(targetLat));
  return [degrees(targetLon), degrees(targetLat)];
};
export const circleRing = (ol, center, radius) => Array.from({ length: 97 }, (_, index) => ol.proj.fromLonLat(destination(center, radius, index * Math.PI * 2 / 96)));
export const formatDistance = (meters) => meters >= 1000 ? `${(meters / 1000).toLocaleString("es-ES", { maximumFractionDigits: 2 })} km` : `${meters.toLocaleString("es-ES", { maximumFractionDigits: 1 })} m`;
export const geometryInsideArea = (geometry, area) => {
  const bounds = geometry.getExtent();
  const limit = area.getExtent();
  if (bounds[0] < limit[0] || bounds[1] < limit[1] || bounds[2] > limit[2] || bounds[3] > limit[3]) return false;
  const ring = area.getCoordinates()[0];
  const inside = (point) => area.intersectsCoordinate(point);
  const segment = (a, b) => {
    if (!inside(a) || !inside(b)) return false;
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const cuts = [0, 1];
    for (let i = 1; i < ring.length; i++) {
      const c = ring[i - 1], d = ring[i];
      const ex = d[0] - c[0], ey = d[1] - c[1];
      const det = dx * ey - dy * ex;
      if (Math.abs(det) < 1e-12) continue;
      const qx = c[0] - a[0], qy = c[1] - a[1];
      const t = (qx * ey - qy * ex) / det;
      const u = (qx * dy - qy * dx) / det;
      if (t > 0 && t < 1 && u >= 0 && u <= 1) cuts.push(t);
    }
    cuts.sort((a, b) => a - b);
    for (let i = 1; i < cuts.length; i++) {
      if (cuts[i] - cuts[i - 1] < 1e-12) continue;
      const t = (cuts[i] + cuts[i - 1]) / 2;
      if (!inside([a[0] + t * dx, a[1] + t * dy])) return false;
    }
    return true;
  };
  const path = (points) => points.length > 0 && points.every((point, index) => inside(point) && (index === 0 || segment(points[index - 1], point)));
  const type = geometry.getType();
  if (type === "Point") return inside(geometry.getCoordinates());
  if (type === "MultiPoint") return geometry.getCoordinates().length > 0 && geometry.getCoordinates().every(inside);
  if (type === "LineString") return path(geometry.getCoordinates());
  if (type === "MultiLineString" || type === "Polygon") return geometry.getCoordinates().length > 0 && geometry.getCoordinates().every(path);
  if (type === "MultiPolygon") return geometry.getCoordinates().length > 0 && geometry.getCoordinates().every((polygon) => polygon.every(path));
  if (type === "GeometryCollection") return geometry.getGeometries().length > 0 && geometry.getGeometries().every((part) => geometryInsideArea(part, area));
  return false;
};
