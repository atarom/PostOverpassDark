import { createSparqlMode } from "./qlever-ui.js";
export const createEditor = ({ deps, queryNode, wrapMode, engine, defaults, onChange }) => {
  const { EditorView, EditorState, Compartment, keymap, lineNumbers, highlightActiveLineGutter, highlightSpecialChars, history, historyKeymap, drawSelection, dropCursor, indentOnInput, defaultHighlightStyle, bracketMatching, closeBrackets, closeBracketsKeymap, rectangularSelection, crosshairCursor, highlightActiveLine, highlightSelectionMatches, defaultKeymap, searchKeymap, completionKeymap, lintKeymap, StreamLanguage, HighlightStyle, syntaxHighlighting, autocompletion, linter, tags: t, sql, PostgreSQL, keywordCompletionSource, schemaCompletionSource } = deps;
  const setup = [
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightSpecialChars(),
    history(),
    drawSelection(),
    dropCursor(),
    EditorState.allowMultipleSelections.of(true),
    indentOnInput(),
    syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
    bracketMatching(),
    closeBrackets(),
    autocompletion(),
    rectangularSelection(),
    crosshairCursor(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...completionKeymap, ...lintKeymap])
  ];
  const words = (s) => s.split(" ");
  const setOf = (s) => new Set(words(s));
  const opts = (a, type = "constant", detail) => [...a].map((label) => ({ label, type, detail }));
  const KW = setOf(
    "node way relation rel nw nr wr nwr area derived out foreach for if else convert make is_in map_to_area timeline local complete retro compare"
  );
  const FILTER = setOf(
    "around bbox poly id newer changed user uid user_touched uid_touched pivot area if way_cnt way_link"
  );
  const EVAL = setOf(
    "id type user uid version timestamp changeset lat lon length is_closed count_tags count_members count_by_role count_distinct_members count_distinct_by_role keys number is_number date is_date geom trace gcat pt lstr hull count set sum min max u per_member per_vertex pos mtype ref role angle lrs_in lrs_isect lrs_union lrs_min lrs_max lrs_is_sorted lrs_sort lrs_unique"
  );
  const BI = new Set([...FILTER, ...EVAL]),
    AT = setOf("json xml csv custom popup true false"),
    OUT = setOf("body skel tags meta ids noids count center geom bb qt asc"),
    LOCAL = setOf("ll llb"),
    COUNTS = setOf("nodes ways relations deriveds nwr nw wr nr"),
    MEMBER_TYPES = setOf("nodes ways relations"),
    RECURSE = setOf("n w r bn bw br"),
    SETTINGS = setOf("out timeout maxsize bbox date diff adiff"),
    OUT_FORMATS = setOf("xml json csv custom popup"),
    SET_METHODS = setOf("count set sum min max u val"),
    CONVERT_TYPES = setOf("node way relation item"),
    SPECIAL_PROPS = setOf(
      "id type geom version timestamp changeset user uid lat lon center"
    );
  const ROLES = words(
    "inner outer from to via device stop platform forward backward admin_centre label subarea marker marker_brackets goal"
  );
  const MAXSIZE_VALUES = words("16Mi 128Mi 512Mi 1024Mi 2048Mi"),
    TIMEOUT_VALUES = words("25 60 120 180 300"),
    RADIUS_VALUES = words("0 10 30 50 100 150 200 500 1000"),
    WAY_LINK_VALUES = words("1 2 3- 1,3-");
  const PP_BASE = ["osm_type", "osm_id", "tags", "geom"],
    PP_VIEW = [...PP_BASE, "length_m", "area_m2"],
    PP_SCHEMA = {
      postpass_point: PP_BASE,
      postpass_line: ["osm_type", "osm_id", "tags", "length_m", "geom"],
      postpass_polygon: ["osm_type", "osm_id", "tags", "area_m2", "geom"],
      postpass_pointline: PP_VIEW,
      postpass_pointpolygon: PP_VIEW,
      postpass_linepolygon: PP_VIEW,
      postpass_pointlinepolygon: PP_VIEW,
      planet_osm_ways: ["id", "nodes", "tags"],
      planet_osm_rels: ["id", "members", "tags"],
      land_polygons: ["geom"]
    };
  const PP_FUNCS = words(
    "ST_Intersects ST_Contains ST_Within ST_DWithin ST_Distance ST_Length ST_Area ST_Centroid ST_PointOnSurface ST_Buffer ST_MakeEnvelope ST_MakePoint ST_MakeBox2D ST_SetSRID ST_Collect ST_MakeLine ST_Union ST_Difference ST_Intersection ST_IsEmpty ST_Transform ST_MaximumInscribedCircle jsonb_path_query_first jsonb_build_object jsonb_each_text jsonb_object_keys jsonb_array_elements pg_input_is_valid"
  );
  const lang = StreamLanguage.define({
    tokenTable: { atom: t.bool, opt: t.constant(t.variableName), tagkey: t.special(t.propertyName), tagvalue: t.special(t.string) },
    startState: () => ({ c: false, x: "", b: "", k: "key", h: false }),
    token(s, z) {
      if (z.c) {
        while (!s.eol()) {
          if (s.match("*/")) {
            z.c = false;
            break;
          }
          s.next();
        }
        return "comment";
      }
      if (s.eatSpace()) return null;
      if (s.match("//")) {
        s.skipToEnd();
        return "comment";
      }
      if (s.match("/*")) {
        z.c = true;
        return "comment";
      }
      if (s.match(/\{\{[^}]*\}\}/)) return "meta";
      if (s.match(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/)) {
        if (z.b !== "tag") return "string";
        if (z.k === "key") z.h = true;
        return z.k === "key" ? "tagkey" : "tagvalue";
      }
      if (s.match(/-?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+|Mi)?/i))
        return z.b === "tag" && z.k === "key" ? "tagkey" : "number";
      if (s.match(/->|::|!~|!=|==|<=|>=|<<|>>|&&|\|\||[=~<>+\-*\/!?]/)) {
        if (z.b === "tag" && /^(?:=|==|!=|~|!~|<|>|<=|>=)$/.test(s.current()) && (z.h || s.current() !== "~")) z.k = "value";
        return "operator";
      }
      if (s.peek() === "." && /[A-Za-z_]/.test(s.string[s.pos + 1])) {
        s.next();
        s.match(/[A-Za-z_][\w-]*/);
        return "variable-2";
      }
      if (s.match(z.b === "tag" ? /[A-Za-z_][\w:-]*/ : /[A-Za-z_][\w-]*/)) {
        const w = s.current().toLowerCase();
        if (s.current() === "i" && /\[\s*(?:"(?:\\.|[^"\\])*"|[A-Za-z_][\w:-]*)\s*!?~\s*(?:"(?:\\.|[^"\\])*"|[A-Za-z_][\w:-]*)\s*,\s*$/.test(s.string.slice(0, s.start))) return "keyword";
        if (z.b === "tag") {
          if (s.current() === "i" && /,\s*$/.test(s.string.slice(0, s.start))) return "keyword";
          if (z.k === "key") z.h = true;
          return z.k === "key" ? "tagkey" : "tagvalue";
        }
        if (
          (z.x === "out" && OUT.has(w)) ||
          (z.x === "local" && LOCAL.has(w)) ||
          (z.x === "count" && COUNTS.has(w))
        )
          return "opt";
        if (KW.has(w)) {
          z.x = /^(out|local)$/.test(w) ? w : "";
          return "keyword";
        }
        if (SETTINGS.has(w)) {
          z.x = "";
          return "keyword";
        }
        if (BI.has(w)) {
          z.x = w === "count" ? "count" : "";
          return "builtin";
        }
        z.x = "";
        return AT.has(w) ? "atom" : "variable";
      }
      if (s.match(/[()[\]{},;.:]/)) {
        const c = s.current();
        if (c === "[") {
          z.b = /^\s*(?:out|timeout|maxsize|bbox|date|diff|adiff|if)\s*:/i.test(s.string.slice(s.pos)) ? "other" : "tag";
          z.k = "key";
          z.h = false;
        }
        if (c === "]") z.b = "";
        if (";{}".includes(c) || (c === ")" && z.x === "count")) z.x = "";
        return "bracket";
      }
      s.next();
      z.x = "";
      return null;
    }
  });
  const colors = HighlightStyle.define(
    [
      [t.keyword, "#a9dcaf"],
      [t.bool, "#d2c3a0"],
      [t.number, "#92c9bb"],
      [t.variableName, "#e7a18b"],
      [t.special(t.variableName), "#66b3ff"],
      [t.constant(t.variableName), "#dbb579"],
      [t.standard(t.variableName), "#92c5ae"],
      [t.operator, "#b9cabc"],
      [t.bracket, "#b9cabc"],
      [t.comment, "#859e8c"],
      [t.string, "#b5dc9f"],
      [t.special(t.propertyName), "#ff79c6"],
      [t.special(t.string), "#efc17e"],
      [t.meta, "#bd93f9"]
    ].map(([tag, color]) => ({ tag, color }))
  );
  const sqlColors = HighlightStyle.define([
    { tag: [t.keyword, t.controlKeyword, t.operatorKeyword, t.moduleKeyword, t.definitionKeyword], color: "#b8e4ff", fontWeight: "700" },
    { tag: [t.string, t.special(t.string), t.regexp, t.escape], color: "#ffcfaa" },
    { tag: t.number, color: "#f4d391" },
    { tag: [t.bool, t.null, t.atom, t.literal], color: "#d6e9a3" },
    { tag: [t.name, t.variableName, t.propertyName, t.className], color: "#e8f1e9" },
    { tag: [t.standard(t.name), t.function(t.variableName), t.function(t.propertyName)], color: "#abe8c5" },
    { tag: [t.typeName, t.namespace], color: "#bbdff0" },
    { tag: [t.operator, t.punctuation, t.bracket], color: "#d2e5d7" },
    { tag: [t.macroName, t.meta, t.special(t.variableName)], color: "#f4db9b" },
    { tag: t.comment, color: "#a6bcac", fontStyle: "italic" },
    { tag: t.invalid, color: "#ffb6aa", textDecoration: "underline" }
  ]);
  const sqlTheme = EditorView.theme({
    "&": { backgroundColor: "#0e1713", color: "#d7e6d9", fontSize: "14px", position: "relative" },
    "&.cm-focused": { outline: "none" },
    "&.cm-focused::after": { content: '""', position: "absolute", inset: "0", border: "1px solid #6d9d78", pointerEvents: "none", zIndex: "5" },
    ".cm-content": { padding: "7px 0", lineHeight: "1.55", caretColor: "#f1fff3" },
    ".cm-line": { padding: "0 8px" },
    ".cm-gutters": { backgroundColor: "#0b1410", color: "#849c88", borderRight: "1px solid #2b4436" },
    ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "#193023" },
    "&:has(.cm-selectionLayer .cm-selectionBackground) .cm-activeLine": { backgroundColor: "transparent" },
    ".cm-matchingBracket": { backgroundColor: "#35664b", color: "#e7f8e5", outline: "1px solid #639e7b" },
    ".cm-cursor": { borderLeftColor: "#f1fff3" },
    ".cm-selectionBackground": { backgroundColor: "#244e65" },
    "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground": { backgroundColor: "#326f91" },
    ".cm-content ::selection": { backgroundColor: "transparent", color: "#ffffff" }
  }, { dark: true });
  const queryFilter = [
    ...words(
      "around: around. area area. pivot pivot. id: newer: changed: user: uid: user_touched: uid_touched: if: way_cnt: way_link:"
    ),
    ...RECURSE
  ].map((label) => ({
    label,
    apply: label,
    type: "function",
    detail: "Filtro de consulta"
  }));
  queryFilter.push({
    label: "older:",
    type: "function",
    detail: "Anterior a una fecha (filtro if)",
    apply: (view, completion, from, to) => {
      const filter = 'if:date(timestamp()) < date("")';
      view.dispatch({ changes: { from, to, insert: filter }, selection: { anchor: from + filter.length - 2 } });
    }
  });
  const COMP = {
    base: [
      ...opts(KW, "keyword", "Overpass QL"),
      ...opts(EVAL, "function", "Evaluador"),
      ...opts(AT, undefined, "Literal"),
      { label: "t", type: "variable", detail: "Tags" }
    ],
    out: opts(OUT, undefined, "Opción de out"),
    local: opts(LOCAL, undefined, "Opción de local"),
    count: opts(COUNTS, undefined, "Tipo de elemento"),
    memberTypes: opts(MEMBER_TYPES, undefined, "Tipo de miembro"),
    recurse: opts(RECURSE, undefined, "Recursión"),
    settings: opts(SETTINGS, "keyword", "Ajuste global"),
    format: opts(OUT_FORMATS, undefined, "Formato de salida"),
    maxsize: opts(MAXSIZE_VALUES, undefined, "Memoria máxima"),
    timeout: opts(TIMEOUT_VALUES, undefined, "Segundos"),
    methods: opts(SET_METHODS, "function", "Conjunto"),
    convert: opts(CONVERT_TYPES, undefined, "Tipo derivado"),
    special: opts(SPECIAL_PROPS, undefined, "Propiedad especial"),
    roles: ROLES.map((label) => ({
      label: `"${label}"`,
      type: "constant",
      detail: "Rol"
    })),
    radius: opts(RADIUS_VALUES, undefined, "Metros"),
    wayLink: opts(WAY_LINK_VALUES, undefined, "Número de vías"),
    queryFilter,
    csvSpecial: ["::type", "::id", "::lat", "::lon", "::count"].map(
      (label) => ({ label, type: "constant", detail: "Campo CSV" })
    )
  };
  const relDates = ["1day", "1month", "1year"],
    isoNow = () => new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    shortDate = (input) => {
      const match = String(input).trim().replace(/^"|"$/g, "").match(/^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?$/);
      if (!match) return null;
      const date = `${match[1]}-${match[2] || "01"}-${match[3] || "01"}`;
      const parsed = new Date(`${date}T00:00:00Z`);
      return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date ? null : `${date}T00:00:00Z`;
    },
    dateOpts = (input = "", quoted = false) => {
      const expanded = shortDate(input);
      const wrap = (value) => quoted ? value : `"${value}"`;
      return [
        ...(expanded ? [{ label: String(input).trim(), apply: !quoted && String(input).trim().startsWith('"') ? (view, completion, from, to) => {
          const end = view.state.sliceDoc(to, to + 1) === '"' ? to + 1 : to;
          view.dispatch({ changes: { from, to: end, insert: wrap(expanded) }, selection: { anchor: from + wrap(expanded).length } });
        } : wrap(expanded), type: "constant", detail: `Completar: ${expanded}` }] : []),
        { label: wrap(isoNow()), type: "constant", detail: "Fecha actual UTC" },
        ...relDates.map((x) => ({ label: wrap(`{{date:${x}}}`), type: "constant", detail: "Fecha relativa" }))
      ];
    };
  const macroApply = (value) => (view, completion, from, to) => {
    const close = view.state.sliceDoc(to, to + 2) === "}}" ? "" : "}}";
    view.dispatch({
      changes: { from, to, insert: value + close },
      selection: { anchor: from + value.length + close.length }
    });
  };
  const macroOpts = () => [
    ...[
      ["bbox", "BBox"],
      ["polygon", "Polígono de consulta"],
      ["pod:searchArea", "Ámbito de búsqueda"],
      ["center", "Centro"],
      ["zoom", "Zoom"]
    ].map(([label, name]) => ({
      label,
      apply: macroApply(label),
      type: "constant",
      detail: `${name} actual`
    })),
    {
      label: "geocodeArea",
      apply: "geocodeArea:",
      type: "function",
      detail: "Área por nombre"
    },
    ...relDates.map((x) => ({
      label: `date:${x}`,
      apply: macroApply(`date:${x}`),
      type: "function",
      detail: "Fecha relativa"
    })),
    { label: "style", apply: "style:\n\n}}", type: "keyword", detail: "MapCSS" }
  ];
  const postpassComplete = (ctx) => {
    const line = ctx.state.doc.lineAt(ctx.pos),
      text = ctx.state.sliceDoc(line.from, ctx.pos),
      m = text.match(/\{\{([^{}]*)$/);
    if (m)
      return {
        from: ctx.pos - m[1].length,
        options: [
          {
            label: "bbox",
            apply: macroApply("bbox"),
            type: "constant",
            detail: "BBox PostGIS"
          },
          {
            label: "polygon",
            apply: macroApply("polygon"),
            type: "constant",
            detail: "Polígono de consulta PostGIS"
          },
          {
            label: "pod:searchArea",
            apply: macroApply("pod:searchArea"),
            type: "constant",
            detail: "Filtro de ámbito para geom"
          },
          {
            label: "geocodeArea",
            apply: "geocodeArea:",
            type: "function",
            detail: "ID de relación OSM por Nominatim o ID directo"
          }
        ],
        validFor: /^[^{}]*$/
      };
    const word = ctx.matchBefore(/[A-Za-z_][\w$]*/);
    return !ctx.explicit && !word?.text
      ? null
      : {
          from: word?.from ?? ctx.pos,
          options: opts(PP_FUNCS, "function", "PostGIS / PostgreSQL"),
          validFor: /^[\w$]*$/
        };
  };
  const overpassComplete = (ctx) => {
    const line = ctx.state.doc.lineAt(ctx.pos),
      text = ctx.state.sliceDoc(line.from, ctx.pos),
      doc = ctx.state.doc.toString(),
      word = ctx.matchBefore(/[A-Za-z_][\w-]*/),
      ident = /^[A-Za-z_][\w-]*$/;
    const setOptions = () =>
      opts(
        new Set([
          "_",
          ...[...doc.matchAll(/->\s*\.([A-Za-z_][\w-]*)/g)].map(([, x]) => x)
        ]),
        "variable",
        "Conjunto"
      );
    const res = (from, options, validFor = ident) => ({
        from,
        options,
        validFor
      }),
      tail = (rx, options, validFor = ident) => {
        const m = text.match(rx);
        return m && res(ctx.pos - m[1].length, typeof options === "function" ? options(m[1]) : options, validFor);
      };
    const selector = String.raw`\b(?:node|way|relation|rel|nw|nr|wr|nwr)(?:\.[A-Za-z_][\w-]*)*(?:\[[^\]]*\]|\([^)]*\))*`;
    const rules = [
      [/\{\{([^{}]*)$/, macroOpts(), /^[^{}]*$/],
      [/\[\s*(?:"(?:\\.|[^"\\])*"|[A-Za-z_][\w:-]*)\s*!?~\s*(?:"(?:\\.|[^"\\])*"|[A-Za-z_][\w:-]*)\s*,\s*(i?)$/i, [{ label: "i", type: "keyword", detail: "Ignorar mayúsculas/minúsculas" }], /^i?$/i],
      [/\[\s*out\s*:\s*([A-Za-z_]*)$/i, COMP.format],
      [/\[\s*maxsize\s*:\s*([0-9A-Za-z]*)$/i, COMP.maxsize, /^[0-9A-Za-z]*$/],
      [/\[\s*timeout\s*:\s*(\d*)$/i, COMP.timeout, /^\d*$/],
      [/\[\s*(?:date|diff|adiff)\s*:\s*([^\]]*)$/i, dateOpts, /^[^\]]*$/],
      [
        /\[\s*bbox\s*:\s*([^\]]*)$/i,
        [{ label: "{{bbox}}", type: "constant", detail: "BBox actual" }],
        /^[^\]]*$/
      ],
      [/^\s*\[\s*([A-Za-z_]*)$/i, COMP.settings],
      [/\bout\s+([A-Za-z_]*)$/i, COMP.out],
      [/\blocal\s+([A-Za-z_]*)$/i, COMP.local],
      [/\bconvert\s+([A-Za-z_]*)$/i, COMP.convert],
      [/::([A-Za-z_]*)$/, COMP.special],
      [/\bcount\s*\(\s*([A-Za-z_]*)$/i, COMP.count],
      [/\bcount_members\s*\(\s*([A-Za-z_]*)$/i, COMP.memberTypes],
      [
        /\b(?:count_by_role|count_distinct_by_role)\s*\(\s*([^)]*)$/i,
        COMP.roles,
        /^[^)]*$/
      ],
      [
        /\btimeline\s*\(\s*([A-Za-z_]*)$/i,
        opts(["node", "way", "rel"], "constant", "Tipo OSM")
      ],
      [
        /\b(?:retro|newer|changed)\s*(?:\(|:)\s*([^)]*)$/i,
        dateOpts,
        /^[^)]*$/
      ],
      [/\bif\s*:\s*date\s*\(\s*timestamp\s*\(\s*\)\s*\)\s*<\s*date\s*\(\s*"([^"]*)$/i, (input) => dateOpts(input, true), /^[^"]*$/],
      [/\bway_link\s*:\s*([^)]*)$/i, COMP.wayLink, /^[0-9,\-]*$/],
      [/\baround(?:\.[A-Za-z_][\w-]*)?\s*:\s*([^,)]*)$/i, COMP.radius, /^\d*$/],
      [
        new RegExp(
          selector +
            String.raw`\(\s*(?:around|area|pivot|n|w|r|bn|bw|br)\.([A-Za-z_]*)$`,
          "i"
        ),
        setOptions()
      ],
      [
        new RegExp(
          selector +
            String.raw`\(\s*(?:n|w|r|bn|bw|br)\.[A-Za-z_][\w-]*\s*:\s*([^)]*)$`,
          "i"
        ),
        COMP.roles,
        /^[^)]*$/
      ],
      [
        new RegExp(selector + String.raw`\(\s*([A-Za-z_.:-]*)$`, "i"),
        COMP.queryFilter,
        /^[A-Za-z_.:-]*$/
      ],
      [
        /\b(?:node|way|relation|rel|nw|nr|wr|nwr|area|foreach|for|complete|around|pivot)\.([A-Za-z_]*)$/i,
        setOptions()
      ],
      [/\b(?:foreach|for)\s+\.([A-Za-z_]*)$/i, setOptions()],
      [/(?:^|[\s;(])\.([A-Za-z_]*)$/, setOptions()]
    ];
    for (const [rx, o, v] of rules) {
      const x = tail(rx, o, v);
      if (x) return x;
    }
    if (/\[[^\[\]]*$/.test(doc.slice(0, ctx.pos))) return null;
    if (
      /\b(?:node|way|relation|rel|nw|nr|wr|nwr|area)(?:\.[A-Za-z_][\w-]*)+\.[A-Za-z_]*$/i.test(
        text
      )
    )
      return null;
    let x = tail(/\b[A-Za-z_][\w-]*\.([A-Za-z_]*)$/i, COMP.methods);
    if (x) return x;
    x = tail(
      /\bout\s*:\s*csv\s*\([^;)]*?(::[A-Za-z_]*)$/i,
      COMP.csvSpecial,
      /^::[A-Za-z_]*$/
    );
    return (
      x ||
      (!ctx.explicit && (!word?.text || /^(out|local)$/i.test(word.text))
        ? null
        : res(word?.from ?? ctx.pos, COMP.base))
    );
  };
  const overpassLint = (view) => {
    const out = [];
    for (const m of view.state.doc
      .toString()
      .matchAll(/\[\s*maxsize\s*:\s*([^\]]*)\]/gi)) {
      const raw = m[1].trim(),
        from =
          (m.index ?? 0) + m[0].indexOf(m[1]) + Math.max(0, m[1].indexOf(raw)),
        to = from + raw.length,
        mi = raw.match(/^(\d+)Mi$/),
        bytes = raw.match(/^(\d+)$/);
      const message =
        mi && (+mi[1] < 1 || +mi[1] > 2048)
          ? "maxsize con Mi debe estar entre 1Mi y 2048Mi"
          : bytes && (+bytes[1] < 1 || +bytes[1] > 2147483648)
            ? "maxsize en bytes debe estar entre 1 y 2147483648"
            : !mi && !bytes
              ? "Usa un entero en bytes o un valor entre 1Mi y 2048Mi. Solo se admite el sufijo Mi"
              : "";
      if (message) out.push({ from, to, severity: "error", message });
    }
    return out;
  };
  const ppKeyword = keywordCompletionSource(PostgreSQL, true),
    ppSchema = schemaCompletionSource({
      dialect: PostgreSQL,
      schema: PP_SCHEMA
    }),
    sqlMode = sql({ dialect: PostgreSQL });
  const sparqlMode = createSparqlMode(deps);
  const completion = (x) =>
      x === "qlever" ? [] : autocompletion({
        override:
          x === "postpass"
            ? [postpassComplete, ppKeyword, ppSchema]
            : [overpassComplete],
        activateOnTyping: true,
        maxRenderedOptions: 40
      }),
    language = (x) => x === "qlever" ? sparqlMode : x === "postpass" ? sqlMode : lang,
    lint = (x) =>
      x === "overpass" ? linter(overpassLint, { delay: 250 }) : [];
  const wrapComp = new Compartment();
  const langComp = new Compartment();
  const colorComp = new Compartment();
  const themeComp = new Compartment();
  const appearanceComp = new Compartment();
  const completeComp = new Compartment();
  const lintComp = new Compartment();
  const highlight = (x) => x === "qlever" ? [] : syntaxHighlighting(x === "postpass" ? sqlColors : colors);
  const theme = (x) => x === "overpass" ? [] : sqlTheme;
  const appearance = (x) => EditorView.editorAttributes.of({ class: x === "overpass" ? "pod-overpass" : "pod-sql" });
  const queries = { ...defaults };
  let currentEngine = engine;
  const ed = new EditorView({
    parent: queryNode,
    doc: queries[currentEngine],
    extensions: [
      setup,
      langComp.of(language(currentEngine)),
      colorComp.of(highlight(currentEngine)),
      themeComp.of(theme(currentEngine)),
      appearanceComp.of(appearance(currentEngine)),
      completeComp.of(completion(currentEngine)),
      lintComp.of(lint(currentEngine)),
      wrapComp.of(wrapMode === "wrap" ? EditorView.lineWrapping : []),
      EditorView.contentAttributes.of({ "aria-label": "Consulta" }),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) onChange?.(update.state.doc.toString(), currentEngine);
      })
    ]
  });
  queryNode.replaceChildren(ed.dom);
  const getQuery = () => ed.state.doc.toString();
  const setQuery = (text) => ed.dispatch({ changes: { from: 0, to: ed.state.doc.length, insert: text } });
  const setMode = (next) => {
    if (next === currentEngine) return;
    queries[currentEngine] = getQuery();
    currentEngine = next;
    ed.dispatch({ changes: { from: 0, to: ed.state.doc.length, insert: queries[next] ?? "" }, effects: [langComp.reconfigure(language(next)), colorComp.reconfigure(highlight(next)), themeComp.reconfigure(theme(next)), appearanceComp.reconfigure(appearance(next)), completeComp.reconfigure(completion(next)), lintComp.reconfigure(lint(next))] });
  };
  const setWrap = (value) => ed.dispatch({ effects: wrapComp.reconfigure(value === "wrap" ? EditorView.lineWrapping : []) });
  return { getQuery, setQuery, setMode, setWrap, getEngine: () => currentEngine };
};
