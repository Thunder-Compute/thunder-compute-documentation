
// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------
// Pass the map geometry from /snippets/region-map-geo.jsx as `geo`: Mintlify snippets
// can't import other snippets, so the page imports both.
// `disabled` lists views whose tab is shown but can't be selected: "area", "country".
export const RegionMap = ({ geo: REGION_MAP_GEO, disabled = [] }) => {
  const [view, setView] = useState("broad");
  // Mintlify keeps only a snippet's exports, so every helper lives inside the component,
  // built once per mount.
  const lib = useMemo(() => {

    // ---------------------------------------------------------------------------
    // Region data: GET /sandbox-regions
    //
    // Each regions[] entry names its country (ISO 3166-1 alpha-2) and, where they apply,
    // the broadRegion, narrowAreaRegion and narrowCountryRegion it belongs to. A region's
    // shape is the union of its entries' countries. Subdivisions are ignored for now.
    // The broadRegions / narrowAreaRegions / narrowCountryRegions lists decide which
    // regions each view lists.
    // ---------------------------------------------------------------------------
    const REGIONS_URL = "https://api.thundercompute.com:8443/sandbox-regions";

    // One request per page load, shared by every map on the page (one per tab).
    const loadRegions = () =>
      (window.__thunderSandboxRegions ??= fetch(REGIONS_URL, { headers: { Accept: "application/json" } })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error("HTTP " + r.status))))
        .catch((err) => { window.__thunderSandboxRegions = null; throw err; }));

    const lower = (v) => (typeof v === "string" && v.trim() ? v.trim().toLowerCase() : null);
    const list = (v) => (Array.isArray(v) ? v.map(lower).filter(Boolean) : []);

    // Shape keys: "c:XX" is a country.
    function buildRegions(res) {
      const entries = Array.isArray(res && res.regions) ? res.regions : [];
      const shapes = { broad: {}, area: {}, country: {} };
      const parents = {};
      const add = (map, id, v) => { if (!id || !v) return; const a = (map[id] ??= []); if (!a.includes(v)) a.push(v); };

      for (const e of entries) {
        const country = lower(e.country);
        const iso = country && country.toUpperCase();
        const key = iso && REGION_MAP_GEO.countries[iso] ? "c:" + iso : null;
        const broad = lower(e.broadRegion), area = lower(e.narrowAreaRegion), nc = lower(e.narrowCountryRegion);
        add(shapes.broad, broad, key);
        add(shapes.area, area, key);
        add(shapes.country, nc, key);
        add(parents, area, broad);
        add(parents, nc, broad);
        add(parents, nc, area);
      }

      const make = (kind) => (id) => ({ id, kind, parents: parents[id] || [], shapes: shapes[kind][id] || [] });
      return {
        broad: list(res && res.broadRegions).map(make("broad")),
        area: list(res && res.narrowAreaRegions).map(make("area")),
        country: list(res && res.narrowCountryRegions).map(make("country")),
      };
    }

    // Names of the countries or states a region covers, from the map data.
    const memberName = (key) => REGION_MAP_GEO.countries[key.slice(2)]?.name || key.slice(2);
    const covers = (r) => r.shapes.map(memberName).sort((a, b) => a.localeCompare(b));

    // ---------------------------------------------------------------------------
    // Geometry
    // ---------------------------------------------------------------------------
    const W = REGION_MAP_GEO.width;
    const H = REGION_MAP_GEO.height;
    const MAX_ZOOM = 16;

    let decodedArcs = null;
    function arcs() {
      if (decodedArcs) return decodedArcs;
      const g = REGION_MAP_GEO.grid;
      decodedArcs = REGION_MAP_GEO.arcs.map((a) => {
        const pts = [];
        let x = 0, y = 0;
        for (let i = 0; i < a.length; i += 2) {
          x += a[i]; y += a[i + 1];
          pts.push([+(x * g).toFixed(2), +(y * g).toFixed(2)]);
        }
        return pts;
      });
      return decodedArcs;
    }

    function ringPoints(ring) {
      const A = arcs();
      const out = [];
      for (const i of ring) {
        const pts = i < 0 ? A[~i].slice().reverse() : A[i];
        for (let j = out.length ? 1 : 0; j < pts.length; j++) out.push(pts[j]);
      }
      return out;
    }

    const pathCache = {};
    function shape(key) {
      const [kind, code] = [key[0], key.slice(2)];
      return kind === "c" ? REGION_MAP_GEO.countries[code] : REGION_MAP_GEO.subdivisions[code];
    }
    function shapePath(key) {
      if (pathCache[key]) return pathCache[key];
      const s = shape(key);
      let d = "";
      for (const poly of s ? s.p : []) for (const ring of poly) {
        const pts = ringPoints(ring);
        if (pts.length > 1) d += "M" + pts.join("L") + "Z";
      }
      return (pathCache[key] = d);
    }
    function unlabeledPath() {
      if (pathCache._u) return pathCache._u;
      let d = "";
      for (const poly of REGION_MAP_GEO.unlabeled) for (const ring of poly) {
        const pts = ringPoints(ring);
        if (pts.length > 1) d += "M" + pts.join("L") + "Z";
      }
      return (pathCache._u = d);
    }

    // The outline of a group of shapes: arcs used by exactly one shape in the group.
    function outlinePath(keys) {
      const count = new Map();
      for (const k of keys) {
        const s = shape(k);
        if (!s) continue;
        for (const poly of s.p) for (const ring of poly) for (const i of ring) {
          const a = i < 0 ? ~i : i;
          count.set(a, (count.get(a) || 0) + 1);
        }
      }
      const A = arcs();
      let d = "";
      for (const [a, n] of count) if (n === 1 && A[a].length > 1) d += "M" + A[a].join("L");
      return d;
    }

    function insideShape(key, [x, y]) {
      const s = shape(key);
      if (!s) return false;
      for (const poly of s.p) {
        let inside = false;
        poly.forEach((ring, r) => {
          const pts = ringPoints(ring);
          let hit = false;
          for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
            const [xi, yi] = pts[i], [xj, yj] = pts[j];
            if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
          }
          if (r === 0) inside = hit; else if (hit) inside = false;
        });
        if (inside) return true;
      }
      return false;
    }

    // Label point: the area-weighted center of the group if it lands inside the group,
    // else the center of the member closest to it.
    function labelPoint(keys) {
      let sx = 0, sy = 0, sa = 0;
      const members = [];
      for (const k of keys) {
        const s = shape(k);
        if (!s || !s.c) continue;
        const a = Math.max(s.a, 0.01);
        sx += s.c[0] * a; sy += s.c[1] * a; sa += a;
        members.push(s.c);
      }
      if (!sa) return null;
      const p = [sx / sa, sy / sa];
      if (keys.some((k) => insideShape(k, p))) return p;
      let best = members[0], bestD = Infinity;
      for (const c of members) {
        const d = (c[0] - p[0]) ** 2 + (c[1] - p[1]) ** 2;
        if (d < bestD) { best = c; bestD = d; }
      }
      return best;
    }

    // ---------------------------------------------------------------------------
    // Colors: every region is Thunder blue (docs.json colors.primary; colors.light in dark mode).
    // Regions are told apart by outlines, labels, and hover, not by color.
    // ---------------------------------------------------------------------------
    const THEME = {
      light: {
        ocean: "#f3f5f8", land: "#dfe3e9", unlabeled: "#e9ecf0", ink: "#191919", ink2: "#666666",
        region: "#4476a8",
        panel: "rgba(11,11,11,0.10)", button: "#ffffff",
        tab: "#181a1b", tabOff: "#a0a2a3", tabLine: "#e0e2e3",
      },
      dark: {
        ocean: "#101217", land: "#2b3038", unlabeled: "#23272e", ink: "#efefef", ink2: "#9c9c9c",
        region: "#95c5ea",
        panel: "rgba(255,255,255,0.10)", button: "#1b1e24",
        tab: "#e0e2e3", tabOff: "#5c5f62", tabLine: "rgba(224,226,227,0.1)",
      },
    };


    return { loadRegions, buildRegions, memberName, covers, W, H, MAX_ZOOM, shape, shapePath, unlabeledPath, outlinePath, labelPoint, THEME };
  }, []);
  const { loadRegions, buildRegions, memberName, covers, W, H, MAX_ZOOM, shape, shapePath, unlabeledPath, outlinePath, labelPoint, THEME } = lib;

  const wrapRef = useRef(null);
  const svgRef = useRef(null);
  const [width, setWidth] = useState(0);
  const [t, setT] = useState({ k: 1, x: 0, y: 0 });
  const [hover, setHover] = useState(null);
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const el = document.documentElement;
    const read = () => setDark(el.classList.contains("dark"));
    read();
    const obs = new MutationObserver(read);
    obs.observe(el, { attributes: true, attributeFilter: ["class"] });
    return () => obs.disconnect();
  }, []);
  const c = dark ? THEME.dark : THEME.light;
  const pointers = useRef(new Map());
  const gesture = useRef(null);

  // Render only once visible (Tabs mount hidden panels with zero width).
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Region data: fetched from the endpoint once this map is visible.
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (data || failed || width === 0) return;
    let live = true;
    loadRegions()
      .then((json) => live && setData(json))
      .catch(() => live && setFailed(true));
    return () => { live = false; };
  }, [width > 0, data, failed]);

  const listed = useMemo(() => (data ? buildRegions(data)[view] : []), [view, data]);
  const regions = useMemo(() => {
    return listed.filter((r) => r.shapes.length).map((r) => ({
      ...r,
      outline: outlinePath(r.shapes),
      label: labelPoint(r.shapes),
      // Small regions get their label above the shape so it doesn't hide them.
      small: r.shapes.reduce((n, key) => n + (shape(key)?.a || 0), 0) < 150,
    }));
  }, [listed]);

  const baseKeys = useMemo(() => Object.keys(REGION_MAP_GEO.countries).map((id) => "c:" + id), []);

  const clamp = (k, x, y) => {
    k = Math.min(MAX_ZOOM, Math.max(1, k));
    return { k, x: Math.min(0, Math.max(W - W * k, x)), y: Math.min(0, Math.max(H - H * k, y)) };
  };
  const toMap = (clientX, clientY) => {
    const r = svgRef.current.getBoundingClientRect();
    return [((clientX - r.left) * W) / r.width, ((clientY - r.top) * H) / r.height];
  };
  const zoomAt = (px, py, factor) =>
    setT((p) => {
      const k = Math.min(MAX_ZOOM, Math.max(1, p.k * factor));
      return clamp(k, px - ((px - p.x) * k) / p.k, py - ((py - p.y) * k) / p.k);
    });

  // Ctrl/⌘ + wheel (and trackpad pinch, which arrives as ctrl + wheel) zooms; plain wheel scrolls the page.
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const [px, py] = toMap(e.clientX, e.clientY);
      zoomAt(px, py, Math.exp(-e.deltaY * 0.01));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [width > 0]);

  const onPointerDown = (e) => {
    if (e.button !== 0) return;
    pointers.current.set(e.pointerId, [e.clientX, e.clientY]);
    e.currentTarget.setPointerCapture(e.pointerId);
    const ps = [...pointers.current.values()];
    if (ps.length === 1) gesture.current = { type: "pan", start: ps[0], t };
    if (ps.length === 2) {
      const [a, b] = ps;
      gesture.current = { type: "pinch", dist: Math.hypot(a[0] - b[0], a[1] - b[1]), mid: toMap((a[0] + b[0]) / 2, (a[1] + b[1]) / 2), t };
    }
  };
  const onPointerMove = (e) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, [e.clientX, e.clientY]);
    const g = gesture.current;
    if (!g) return;
    const r = svgRef.current.getBoundingClientRect();
    if (g.type === "pan") {
      const dx = ((e.clientX - g.start[0]) * W) / r.width;
      const dy = ((e.clientY - g.start[1]) * H) / r.height;
      setT(clamp(g.t.k, g.t.x + dx, g.t.y + dy));
    } else {
      const [a, b] = [...pointers.current.values()];
      const f = Math.hypot(a[0] - b[0], a[1] - b[1]) / g.dist;
      const k = Math.min(MAX_ZOOM, Math.max(1, g.t.k * f));
      const [px, py] = g.mid;
      setT(clamp(k, px - ((px - g.t.x) * k) / g.t.k, py - ((py - g.t.y) * k) / g.t.k));
    }
  };
  const onPointerUp = (e) => {
    pointers.current.delete(e.pointerId);
    const ps = [...pointers.current.values()];
    gesture.current = ps.length === 1 ? { type: "pan", start: ps[0], t } : null;
  };

  const showTip = (r, e, memberKey) => {
    const box = wrapRef.current.getBoundingClientRect();
    setHover({ r, x: e.clientX - box.left, y: e.clientY - box.top });
  };
  const focusTip = (r) => {
    if (!r.label) return;
    const svg = svgRef.current.getBoundingClientRect();
    const box = wrapRef.current.getBoundingClientRect();
    setHover({
      r,
      x: ((r.label[0] * t.k + t.x) * svg.width) / W + svg.left - box.left,
      y: ((r.label[1] * t.k + t.y) * svg.height) / H + svg.top - box.top,
    });
  };

  const fill = () => c.region;
  const q = (id) => `"${id}"`;
  const detail = (r) => {
    if (r.kind === "broad") return "Broad region";
    return r.parents.length ? `Narrow region · also covered by ${r.parents.map(q).join(", ")}` : "Narrow region";
  };

  const k = t.k;
  const button = {
    width: 28, height: 28, borderRadius: 6, border: `1px solid ${c.panel}`, background: c.button,
    color: c.ink, fontSize: 16, lineHeight: "26px", textAlign: "center", cursor: "pointer", padding: 0,
  };

  const code = (id) => <code>{q(id)}</code>;
  const codes = (ids) => (ids.length ? ids.map((id, i) => <span key={id}>{i ? ", " : ""}{code(id)}</span>) : "None");
  const coverText = (r) => (r.shapes.length ? covers(r).join(", ") : "—");
  const columns = {
    broad: ["Region", "Covers"],
    area: ["Region", "Broad region", "Covers"],
    country: ["Region", "Country", "Also covered by"],
  }[view];
  const row = (r) =>
    r.kind === "broad" ? [code(r.id), coverText(r)]
    : r.kind === "area" ? [code(r.id), codes(r.parents), coverText(r)]
    : [code(r.id), coverText(r), codes(r.parents)];

  // Tab strip styled like Mintlify's <Tabs>, which has no disabled state.
  const TABS = [["broad", "Broad"], ["area", "Narrow: area"], ["country", "Narrow: country"]];
  const tabStrip = (
    <div role="tablist" className="not-prose" style={{ display: "flex", gap: 24, borderBottom: `1px solid ${c.tabLine}`, paddingBottom: 1, marginBottom: 8, overflowX: "auto" }}>
      {TABS.map(([id, title]) => {
        const off = disabled.includes(id);
        const on = view === id;
        return (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={on}
            aria-disabled={off}
            disabled={off}
            title={off ? "Coming soon" : undefined}
            onClick={() => { if (!off) { setView(id); setHover(null); } }}
            style={{
              font: "inherit", fontSize: 14, fontWeight: 600, lineHeight: "24px", whiteSpace: "nowrap",
              background: "none", border: "none", borderBottom: `1px solid ${on ? c.region : "transparent"}`,
              padding: "12px 0 10px", marginBottom: -1,
              color: off ? c.tabOff : on ? c.region : c.tab,
              cursor: off ? "not-allowed" : "pointer",
            }}
          >
            {title}
          </button>
        );
      })}
    </div>
  );

  return (
    <>
    {tabStrip}
    <div ref={wrapRef} className="not-prose" style={{ position: "relative", margin: "16px 0 8px" }}>
      {width > 0 && (
        <>
          <svg
            ref={svgRef}
            viewBox={`0 0 ${W} ${H}`}
            role="img"
            aria-label={`Map of ${view === "broad" ? "broad regions" : view === "area" ? "narrow regions by area" : "narrow regions by country"}`}
            style={{
              display: "block", width: "100%", height: "auto", borderRadius: 12, border: `1px solid ${c.panel}`,
              background: c.ocean, touchAction: k > 1 ? "none" : "pan-y", cursor: k > 1 ? "grab" : "default", userSelect: "none",
            }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onDoubleClick={(e) => { const [px, py] = toMap(e.clientX, e.clientY); zoomAt(px, py, 2); }}
          >
            <g transform={`translate(${t.x} ${t.y}) scale(${k})`}>
              <g fill={c.land} stroke={c.ocean} strokeWidth={0.6} strokeLinejoin="round">
                {baseKeys.map((key) => (
                  <path key={key} d={shapePath(key)} vectorEffect="non-scaling-stroke" />
                ))}
                <path d={unlabeledPath()} fill={c.unlabeled} vectorEffect="non-scaling-stroke" />
              </g>
              {regions.map((r) => {
                const active = hover && hover.r.id === r.id;
                return (
                  <g
                    key={r.id}
                    tabIndex={0}
                    role="button"
                    aria-label={`${r.id}: ${detail(r)}. Covers ${covers(r).join(", ")}`}
                    style={{ outline: "none", cursor: k > 1 ? "grab" : "pointer" }}
                    onFocus={() => focusTip(r)}
                    onBlur={() => setHover(null)}
                    onPointerLeave={() => setHover(null)}
                  >
                    <g fill={fill(r)} stroke={c.ocean} strokeOpacity={0.45} strokeWidth={0.5} strokeLinejoin="round">
                      {r.shapes.map((key) => (
                        <path key={key} d={shapePath(key)} vectorEffect="non-scaling-stroke" onPointerMove={(e) => showTip(r, e, key)} />
                      ))}
                    </g>
                    <path d={r.outline} fill="none" stroke={active ? c.ink : c.ocean} strokeWidth={active ? 1.5 : 2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" pointerEvents="none" />
                    {r.shapes.filter((key) => shape(key)?.dot).map((key) => {
                      const [cx, cy] = shape(key).c;
                      return (
                        <g key={key} onPointerMove={(e) => showTip(r, e, key)}>
                          <circle cx={cx} cy={cy} r={12 / k} fill="transparent" />
                          <circle cx={cx} cy={cy} r={4 / k} fill={fill(r)} stroke={active ? c.ink : c.ocean} strokeWidth={1.5 / k} />
                        </g>
                      );
                    })}
                  </g>
                );
              })}
              {regions.map((r) => r.label && (
                <text
                  key={r.id}
                  x={r.label[0]}
                  y={r.small ? r.label[1] - 12 / k : r.label[1]}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fontSize={11 / k}
                  fontWeight={600}
                  fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                  fill={c.ink}
                  stroke={c.ocean}
                  strokeWidth={3 / k}
                  paintOrder="stroke"
                  pointerEvents="none"
                >
                  {r.id}
                </text>
              ))}
            </g>
          </svg>

          <div style={{ position: "absolute", top: 10, right: 10, display: "flex", flexDirection: "column", gap: 6 }}>
            <button type="button" aria-label="Zoom in" style={button} onClick={() => zoomAt(W / 2, H / 2, 1.6)}>+</button>
            <button type="button" aria-label="Zoom out" style={button} onClick={() => zoomAt(W / 2, H / 2, 1 / 1.6)}>−</button>
            <button type="button" aria-label="Reset zoom" style={button} onClick={() => setT({ k: 1, x: 0, y: 0 })}>
              <svg viewBox="0 0 16 16" width="14" height="14" style={{ display: "block", margin: "auto" }} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                <path d="M2.5 8a5.5 5.5 0 1 0 1.6-3.9" />
                <path d="M2.5 2.5v3h3" />
              </svg>
            </button>
          </div>

          {failed && (
            <div style={{ position: "absolute", left: 0, right: 0, top: "40%", textAlign: "center", fontSize: 14, color: c.ink2, pointerEvents: "none" }}>
              Couldn't load region locations.
            </div>
          )}

          {hover && (
            <div
              role="tooltip"
              style={{
                position: "absolute", left: hover.x + 14, top: hover.y + 14, pointerEvents: "none", zIndex: 10,
                padding: "6px 10px", borderRadius: 8, background: c.button, border: `1px solid ${c.panel}`,
                boxShadow: "0 4px 16px rgba(0,0,0,0.18)", color: c.ink, fontSize: 13, lineHeight: 1.4, whiteSpace: "nowrap",
                transform: hover.x > width - 240 ? "translateX(calc(-100% - 28px))" : undefined,
              }}
            >
              <div style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontWeight: 700 }}>"{hover.r.id}"</div>
              <div style={{ color: c.ink2 }}>{detail(hover.r)}</div>
            </div>
          )}

          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 16px", marginTop: 8, fontSize: 13, color: c.ink2 }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <span style={{ width: 12, height: 12, borderRadius: 3, background: c.region }} />
              <span style={{ color: c.ink }}>{view === "broad" ? "Broad region" : view === "area" ? "Narrow region (area)" : "Narrow region (country)"}</span>
            </span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <span style={{ width: 12, height: 12, borderRadius: 3, background: c.land }} />
              Not in a region
            </span>
            <span style={{ marginLeft: "auto" }}>Drag to pan · pinch or Ctrl/⌘ + scroll to zoom</span>
          </div>
        </>
      )}
    </div>
    {data && listed.length > 0 && (
      <table style={{ width: "100%", display: "table" }}>
        <thead>
          <tr>{columns.map((h) => <th key={h}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {listed.map((r) => (
            <tr key={r.id}>{row(r).map((cell, i) => <td key={i}>{cell}</td>)}</tr>
          ))}
        </tbody>
      </table>
    )}
    {data && listed.length === 0 && <p>None available right now.</p>}
    {failed && <p>Couldn't load the list of regions. Try reloading the page.</p>}
    </>
  );
};
