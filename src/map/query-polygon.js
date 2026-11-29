const round = (value) => Number(value.toFixed(7));
const same = (a,b) => a[0] === b[0] && a[1] === b[1];
const cross = (a,b,c) => (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
const onSegment = (a,b,p) => Math.min(a[0],b[0]) <= p[0] && p[0] <= Math.max(a[0],b[0]) && Math.min(a[1],b[1]) <= p[1] && p[1] <= Math.max(a[1],b[1]);
const intersects = (a,b,c,d) => {
  const x = cross(a,b,c), y = cross(a,b,d), z = cross(c,d,a), w = cross(c,d,b);
  return x === 0 && onSegment(a,b,c) || y === 0 && onSegment(a,b,d) || z === 0 && onSegment(c,d,a) || w === 0 && onSegment(c,d,b) || Math.sign(x)*Math.sign(y) < 0 && Math.sign(z)*Math.sign(w) < 0;
};
export const validatePolygon = (value) => {
  if (!Array.isArray(value) || value.length < 3 || value.length > 501 || !value.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))) throw Error("Polígono no válido (máximo 500 vértices)");
  const ring = value.map((p) => p.map(round));
  if (same(ring[0],ring.at(-1))) ring.pop();
  const n = ring.length;
  if (n < 3 || n > 500 || new Set(ring.map(String)).size !== n) throw Error("Polígono con vértices repetidos o insuficientes");
  const [west,south,east,north] = polygonBBox(ring);
  if (west < -180 || east > 180 || south < -85.0511288 || north > 85.0511288 || east-west > 180) throw Error("Polígono fuera del mapa o cruza el antimeridiano");
  const points = ring.map((p) => p.map((v) => Math.round(v*1e7)));
  let area = 0;
  for (let i=0;i<n;i++) {
    const a = points[i], b = points[(i+1)%n];
    area += cross(points[0],a,b);
    const prev = points[(i+n-1)%n];
    if (cross(prev,a,b) === 0 && (onSegment(prev,a,b) || onSegment(a,b,prev))) throw Error("Polígono con segmentos superpuestos");
    for (let j=i+2;j<n;j++) {
      if (i === 0 && j === n-1) continue;
      if (intersects(a,b,points[j],points[(j+1)%n])) throw Error("Polígono con autointersecciones");
    }
  }
  if (!area) throw Error("Polígono sin superficie");
  return ring;
};
export const polygonBBox = (ring) => [Math.min(...ring.map((p)=>p[0])),Math.min(...ring.map((p)=>p[1])),Math.max(...ring.map((p)=>p[0])),Math.max(...ring.map((p)=>p[1]))];
export const polygonWKT = (ring) => `POLYGON((${[...ring,ring[0]].map((p)=>p.join(" ")).join(",")}))`;
export const polygonQL = (ring) => `poly:"${ring.map(([x,y])=>`${y} ${x}`).join(" ")}"`;
export const polygonSQL = (ring) => `ST_GeomFromText('${polygonWKT(ring)}',4326)`;
export const polygonSPARQL = (ring) => `"${polygonWKT(ring)}"^^<http://www.opengis.net/ont/geosparql#wktLiteral>`;
export const drawnPolygon = (ring,projection,ol) => {
  const coords = ring.map((p)=>ol.proj.transform(p,projection,"EPSG:4326"));
  const shift = Math.floor((coords[0][0]+180)/360)*360;
  return validatePolygon(coords.map(([x,y])=>[x-shift,y]));
};
