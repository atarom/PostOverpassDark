export const TOKEN_OFFSET=0x80;
export const EXTENSION_TOKEN=0xFE;
export const ESCAPE_TOKEN=0xFF;
export const DICTIONARIES=Object.freeze({
  overpass:Object.freeze([
    "{{pod:searchArea}}","{{geocodeArea:","{{bbox}}","{{polygon}}","{{center}}","{{zoom}}","}}",null,
    null,null,null,null,"[out:xml]","[out:json]","[out:csv(","[timeout:",
    "[maxsize:","[bbox:","out center;","out geom;","out meta;","out tags;","out count;","out skel;",
    "out ids;","out;","node","way","relation","rel","nwr","nw",
    "wr","area","(area.","(around:","(around.","(poly:","(id:","node(id:",
    "way(id:","rel(id:","nwr(id:","(if:","map_to_area","is_in(","foreach","for(",
    "complete","convert ","make ","count_tags()","count_members()","count_by_role(","count(","id()",
    "is_closed()","length()","lat()","lon()","t[\"","keys()","(bn.","(bw.",
    "(br.","->.","(._;>;);","];",");",";\n","\n  ","\n",
    "][timeout:","type()",".searchArea","geom()","out center qt;","][bbox:","[out:json][","trace(",
    "(area.searchArea","[date:","->.searchArea;\n","count_distinct_members()","[out:xml][","[diff:","out bb;","[adiff:",
    "set(","timestamp()",");\n","(uid_touched:","timeline(","\"]","version()","retro(",
    "(pivot","(area:","changeset()","lrs_isect(","out geom qt;","(newer:","(changed:","local llb;",
    "out tags center;",")->.","(user:","count_distinct_by_role(","out body;","(uid:","if (","per_member(",
    "[\"","per_vertex(","\"=\"","lrs_in("," qt;","lrs_union(","(user_touched:","uid()",
    "angle()","is_tag(","user()","compare(","hull(","gcat(",null
  ]),
  postpass:Object.freeze([
    "{{pod:searchArea}}","{{geocodeArea:","{{bbox}}","{{polygon}}","{{center}}","{{zoom}}","}}",null,
    null,null,null,null,"postpass_pointlinepolygon","postpass_pointpolygon","postpass_linepolygon","postpass_pointline",
    "postpass_polygon","postpass_point","postpass_line","planet_osm_rels","planet_osm_ways","osm_type","osm_id","geom",
    "tags","SELECT ","FROM ","WHERE ","AND ","OR "," AS ","JOIN ",
    "LEFT JOIN ","CROSS JOIN ","LATERAL ","WITH ","MATERIALIZED ","GROUP BY ","ORDER BY ","HAVING ",
    "LIMIT ","DISTINCT ","UNION ALL ","CASE","WHEN ","THEN ","ELSE ","END",
    "NULL","EXISTS"," IN (","ST_PointOnSurface","ST_Intersects","ST_Contains","ST_Centroid","ST_Envelope",
    "ST_MakeEnvelope","ST_DWithin","ST_Distance","ST_Transform","ST_Area","ST_Length","ST_Dimension","ST_Intersection",
    "tags->>","tags->","tags @> ","tags ? ","geom && ","::jsonb","::bigint","4326",
    "FROM postpass_pointlinepolygon\n","SELECT","FROM postpass_point\n","\n  ","tags->>'","[[:blank:]]","SELECT DISTINCT ON (","jsonb_object_keys(tags)",
    "\n    ","ST_Union","ST_IsValid",", ","ST_Equals","ST_AsText","\nORDER BY ","::jsonpath",
    "ST_Collect","ST_Touches","tags @> '{"," IS NULL"," IS NOT NULL",", tags, geom","ST_Simplify","SELECT count(*)",
    " = ","ST_Within","tags ? '","ST_X","'\nAND ","SELECT osm_id, ","ST_Buffer","ST_GeomFromText",
    "ST_CoveredBy"," LIKE '","JOIN","ST_Covers","ST_SetSRID",", 4326)","->>'","SELECT *\n",
    "  WHERE ","jsonb_array_elements(","osm_type='R'"," ~* ","::text","jsonb_build_object(",",\n  ",",\n    ",
    "ST_Y"," AS (\n  ","ST_MakePoint","ST_UnaryUnion","tags @? ","ON ",null
  ]),
  qlever:Object.freeze([
    "{{pod:searchArea}}","{{geocodeArea:","{{bbox}}","{{polygon}}","{{center}}","{{zoom}}","}}",null,
    null,null,null,null,"PREFIX ","SELECT ","SELECT DISTINCT ","WHERE {",
    "FILTER(","BIND(","OPTIONAL ","VALUES ","UNION ","MINUS ","SERVICE ","GROUP BY ",
    "ORDER BY ","HAVING ","LIMIT ","OFFSET ","DISTINCT ","COUNT(","SUM(","SAMPLE(",
    "STR(","STRSTARTS(","REGEX(","BOUND(","LANG(","CONCAT(","COALESCE("," AS ",
    "NOT EXISTS","EXISTS","geo:hasGeometry/geo:asWKT","geo:hasGeometry","geo:asWKT","geof:sfIntersects(","geof:sfContains(","geof:sfWithin(",
    "geof:metricDistance(","geof:distance(","ogc:sfContains","ogc:sfIntersects","osmkey:","osmrel:","osmway:","osmnode:",
    "osm:","geo:","geof:","ogc:","rdf:type","wdt:","<https://www.openstreetmap.org/wiki/Key:>","<http://www.opengis.net/ont/geosparql#>",
    "<http://www.opengis.net/def/function/geosparql/>","<https://www.openstreetmap.org/>","<https://www.openstreetmap.org/relation/>","<http://www.opengis.net/rdf#>","^^geo:wktLiteral"," ?"," .","\n  ",
    "PREFIX geo: <http://www.opengis.net/ont/geosparql#>","PREFIX osmkey: <https://www.openstreetmap.org/wiki/Key:>","PREFIX osm: <https://www.openstreetmap.org/>","PREFIX osmrel: <https://www.openstreetmap.org/relation/>","PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>","PREFIX ogc: <http://www.opengis.net/rdf#>","geof:centroid("," geo:hasGeometry",
    " osmkey:"," .\n  ?","PREFIX wd: <http://www.wikidata.org/entity/","PREFIX osm2rdf: <https://osm2rdf.cs.uni-freiburg.de/rdf#","PREFIX wdt: <http://www.wikidata.org/prop/direct/"," WHERE {\n  ","FILTER(geof:sfIntersects(","PREFIX xsd: <http://www.w3.org/2001/XMLSchema#",
    "PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#",">\nSELECT","geof:envelope("," rdf:type osm:","geof:latitude(","geof:longitude(","geof:geometryType(",">\n",
    " .\n    ?","PREFIX ps: <http://www.wikidata.org/prop/statement/","geof:metricArea(","PREFIX osmway: <https://www.openstreetmap.org/way/","geof:minX(","\n  OPTIONAL { ?","ORDER BY DESC(?","PREFIX p: <http://www.wikidata.org/prop/",
    "geof:sfCrosses("," ogc:sfContains ?","PREFIX geof: <http://www.opengis.net/def/function/geosparql/>","PREFIX pq: <http://www.wikidata.org/prop/qualifier/","geof:minY(","geof:maxX(","\n    ","geof:sfTouches(",
    "geof:metricLength("," wdt:","geof:sfOverlaps(","LANGMATCHES(","DISTINCT ?","osm:relation","geof:maxY(","FILTER(STRSTARTS(",
    "geof:sfCovers(","/geo:asWKT","FILTER(LANG(","geof:sfEquals(","CONTAINS(","SELECT",null
  ])
});
const engines=Object.freeze(["overpass","postpass","qlever"]);
const kinds=Object.freeze([4,5,6,7]);
export const encodeContextHeader=(engine,kind)=>{
  const id=engines.indexOf(engine)+1;
  if(!id||!kinds.includes(kind))throw Error("Formato POD-Context desconocido");
  return (id<<4)|kind;
};
export const decodeContextHeader=value=>{
  const engine=engines[(value>>>4)-1],kind=value&15;
  if(!engine||!kinds.includes(kind))throw Error("Formato POD-Context desconocido");
  return {engine,kind};
};
