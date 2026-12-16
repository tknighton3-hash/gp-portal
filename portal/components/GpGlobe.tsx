"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { geoOrthographic, geoEqualEarth, geoPath, geoGraticule10, geoDistance, type GeoProjection } from "d3-geo";
import { feature, mesh } from "topojson-client";
import type { Topology, GeometryCollection } from "topojson-specification";
import world from "world-atlas/countries-110m.json";

export type MapFirm = { id: number; name: string; type: "PE" | "VC" | "GE" | null };
export type MapPoint = { key: string; lat: number; lng: number; label: string; precision: "city" | "country" | "region"; firms: MapFirm[] };

const W = 960;
const H = 560;
const topo = world as unknown as Topology<{ countries: GeometryCollection; land: GeometryCollection }>;
const LAND = feature(topo, topo.objects.land);
const BORDERS = mesh(topo, topo.objects.countries, (a, b) => a !== b);
const GRATICULE = geoGraticule10();
const COLORS = { PE: "#5aa2f0", VC: "#4fc98a", GE: "#c084fc", mixed: "#e3c066" };

export default function GpGlobe({ points, unplaced }: { points: MapPoint[]; unplaced: number }) {
  const [mode, setMode] = useState<"globe" | "flat">("globe");
  const [type, setType] = useState<"all" | "PE" | "VC" | "GE">("all");
  const [rotation, setRotation] = useState<[number, number]>([60, -30]);
  const [spinning, setSpinning] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const [hover, setHover] = useState<{ x: number; y: number; p: MapPoint & { shown: MapFirm[] } } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<[number, number]>([0, 0]);
  const drag = useRef<{ x: number; y: number; r: [number, number]; p: [number, number] } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const visible = useMemo(
    () => points
      .map((p) => ({ ...p, shown: type === "all" ? p.firms : p.firms.filter((f) => f.type === type) }))
      .filter((p) => p.shown.length > 0)
      .sort((a, b) => b.shown.length - a.shown.length),
    [points, type],
  );
  const total = visible.reduce((n, p) => n + p.shown.length, 0);

  useEffect(() => {
    if (!spinning || mode !== "globe") return;
    let raf = 0;
    let last = performance.now();
    const tick = (t: number) => {
      const dt = t - last;
      last = t;
      setRotation(([l, p]) => [l + dt * 0.006, p]);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [spinning, mode]);

  const projection: GeoProjection = useMemo(() => {
    if (mode === "globe") return geoOrthographic().scale(265 * zoom).translate([W / 2, H / 2]).rotate([rotation[0], rotation[1]]).clipAngle(90);
    const p = geoEqualEarth().fitExtent([[10, 10], [W - 10, H - 10]], { type: "Sphere" });
    const [tx, ty] = p.translate();
    return p.scale(p.scale() * zoom).translate([W / 2 + (tx - W / 2) * zoom + pan[0], H / 2 + (ty - H / 2) * zoom + pan[1]]);
  }, [mode, rotation, zoom, pan]);

  // Zoom with the mouse wheel or trackpad, and the + / − buttons.
  // `at` is the point (in map units) to keep still on the flat map, e.g. the cursor.
  const modeRef = useRef(mode);
  useEffect(() => { modeRef.current = mode; }, [mode]);
  const zoomBy = (f: number, at?: [number, number]) => {
    setSpinning(false);
    setZoom((z) => {
      const nz = Math.max(1, Math.min(40, z * f));
      const [cx, cy] = at && modeRef.current === "flat" ? [at[0] - W / 2, at[1] - H / 2] : [0, 0];
      setPan(([x, y]) => (nz === 1 ? [0, 0] : [cx - (cx - x) * (nz / z), cy - (cy - y) * (nz / z)]));
      return nz;
    });
  };
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomBy(Math.exp(-e.deltaY * 0.0015), [((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H]);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);
  const path = geoPath(projection);
  const center: [number, number] = [-rotation[0], -rotation[1]];

  const toSvg = (e: React.PointerEvent) => {
    const r = svgRef.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H, px: e.clientX - r.left, py: e.clientY - r.top };
  };
  const onDown = (e: React.PointerEvent) => {
    setSpinning(false);
    const { x, y } = toSvg(e);
    drag.current = { x, y, r: rotation, p: pan };
    (e.target as Element).setPointerCapture?.(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => {
    if (!drag.current) return;
    const { x, y } = toSvg(e);
    if (mode === "flat") {
      setPan([drag.current.p[0] + (x - drag.current.x), drag.current.p[1] + (y - drag.current.y)]);
      return;
    }
    const k = 0.25 / zoom;
    setRotation([drag.current.r[0] + (x - drag.current.x) * k, Math.max(-80, Math.min(80, drag.current.r[1] - (y - drag.current.y) * k))]);
  };
  const onUp = () => { drag.current = null; };

  const sel = visible.find((p) => p.key === selected);

  return (
    <div className="stack">
      <div className="row">
        <div className="row">
          <button className={`btn small${mode === "globe" ? " primary" : ""}`} onClick={() => { setMode("globe"); setPan([0, 0]); setZoom(1); }}>Globe</button>
          <button className={`btn small${mode === "flat" ? " primary" : ""}`} onClick={() => { setMode("flat"); setPan([0, 0]); setZoom(1); }}>Flat map</button>
        </div>
        <div className="row">
          {(["all", "PE", "VC", "GE"] as const).map((t) => (
            <button key={t} className={`btn small${type === t ? " primary" : ""}`} onClick={() => setType(t)}>{t === "all" ? "All GPs" : t}</button>
          ))}
        </div>
        {mode === "globe" && <button className="btn small" onClick={() => setSpinning((s) => !s)}>{spinning ? "Pause" : "Spin"}</button>}
        <div className="row" style={{ gap: ".3rem" }}>
          <button className="btn small" onClick={() => zoomBy(1.6)} aria-label="Zoom in">+</button>
          <button className="btn small" onClick={() => zoomBy(1 / 1.6)} aria-label="Zoom out">−</button>
          {zoom > 1 && <button className="btn small" onClick={() => { setZoom(1); setPan([0, 0]); }}>Reset</button>}
        </div>
        <div className="spacer" />
        <div className="legend">
          <span><span className="dot" style={{ background: COLORS.PE }} />PE</span>
          <span><span className="dot" style={{ background: COLORS.VC }} />VC</span>
          <span><span className="dot" style={{ background: COLORS.GE }} />GE</span>
          <span><span className="dot" style={{ background: COLORS.mixed }} />Mixed</span>
          <span><span className="dot" style={{ background: "transparent", border: "1.5px dashed #888" }} />Country or region only</span>
        </div>
      </div>
      <div className="two" style={{ gridTemplateColumns: "minmax(0, 3fr) minmax(0, 1fr)" }}>
        <div className="globe-wrap">
          <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={() => { onUp(); setHover(null); }}>
            <path d={path({ type: "Sphere" }) ?? ""} fill={mode === "globe" ? "#0d2240" : "#0f2747"} stroke="#2b4a75" />
            <path d={path(GRATICULE) ?? ""} fill="none" stroke="#1c3a63" strokeWidth={0.5} />
            <path d={path(LAND) ?? ""} fill="#2a4d7c" />
            <path d={path(BORDERS) ?? ""} fill="none" stroke="#3f6596" strokeWidth={0.5} />
            {visible.map((p) => {
              if (mode === "globe" && geoDistance([p.lng, p.lat], center) > Math.PI / 2 - 0.02) return null;
              const xy = projection([p.lng, p.lat]);
              if (!xy) return null;
              const kinds = new Set(p.shown.map((f) => f.type ?? "PE"));
              const color = kinds.size > 1 ? COLORS.mixed : kinds.has("VC") ? COLORS.VC : kinds.has("GE") ? COLORS.GE : COLORS.PE;
              const r = (3 + Math.sqrt(p.shown.length) * 2.6) / Math.sqrt(Math.min(zoom, 4)) + 1;
              const approx = p.precision !== "city";
              return (
                <circle
                  key={p.key} cx={xy[0]} cy={xy[1]} r={r}
                  fill={approx ? "transparent" : color} fillOpacity={0.85}
                  stroke={approx ? color : selected === p.key ? "#fff" : "rgba(255,255,255,.6)"}
                  strokeWidth={approx ? 2 : selected === p.key ? 2.5 : 1}
                  strokeDasharray={approx ? "4 3" : undefined}
                  style={{ cursor: "pointer" }}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => { setSelected(p.key); setSpinning(false); }}
                  onPointerEnter={(e) => { const { px, py } = toSvg(e); setHover({ x: px, y: py, p }); }}
                  onPointerLeave={() => setHover(null)}
                />
              );
            })}
          </svg>
          {hover && (
            <div className="globe-tip" style={{ left: hover.x + 12, top: hover.y + 12 }}>
              <strong>{hover.p.label}</strong>{hover.p.precision !== "city" && <span className="muted"> (no city given)</span>}
              <div className="muted">{hover.p.shown.length} GP{hover.p.shown.length > 1 ? "s" : ""}</div>
              {hover.p.shown.slice(0, 5).map((f) => <div key={f.id}>{f.name}</div>)}
              {hover.p.shown.length > 5 && <div className="muted">and {hover.p.shown.length - 5} more</div>}
            </div>
          )}
        </div>
        <div className="card" style={{ maxHeight: 560, overflow: "auto" }}>
          {sel ? (
            <>
              <h3>{sel.label}</h3>
              <p className="muted small">{sel.shown.length} GP{sel.shown.length > 1 ? "s" : ""}{sel.precision !== "city" && ". These GPs list only a country or region, so they're shown at its centre."}</p>
              <ul className="plain">
                {sel.shown.map((f) => (
                  <li key={f.id}><Link href={`/firms/${f.id}`}>{f.name}</Link> {f.type && <span className={`tag ${f.type}`}>{f.type}</span>}</li>
                ))}
              </ul>
            </>
          ) : (
            <>
              <h3>{total.toLocaleString()} GPs on the map</h3>
              <p className="muted small">Drag to turn the globe, scroll or use + and − to zoom. Click a dot to list the GPs there. {unplaced > 0 && `${unplaced} GPs have no location on file yet.`}</p>
              <ul className="plain">
                {visible.slice(0, 15).map((p) => (
                  <li key={p.key} className="row" style={{ justifyContent: "space-between" }}>
                    <a href="#" onClick={(e) => { e.preventDefault(); setSelected(p.key); setSpinning(false); setRotation([-p.lng, -p.lat]); if (mode === "flat") setPan([0, 0]); }}>{p.label}</a>
                    <span className="muted small">{p.shown.length}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
