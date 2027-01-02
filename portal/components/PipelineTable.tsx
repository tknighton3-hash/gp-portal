"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { compareCells, isBlank, type PipelineCell } from "@/lib/pipeline-sort";

export type PipelineTableRow = {
  cells: PipelineCell[];
  firmId: number | null;
  dateEstimate: "deal" | "firm" | null;
  dateBasis: string | null;
};

const BLANKS = "(Blanks)";
/** Columns that get the Excel-style sort and filter menu. The rest sort on click. */
const DEFAULT_MENU_COLUMNS = ["Priority", "Region", "Location", "Category", "Sector", "Agent", "Status"];
const DEFAULT_BREAKDOWNS = ["Category", "Region"];

/** A web address from the sheet as a link: LinkedIn profiles say "LinkedIn", others show the site. Only http(s). */
function UrlCell({ url }: { url: string }) {
  let host: string | null = null;
  try { const u = new URL(url); if (u.protocol === "https:" || u.protocol === "http:") host = u.hostname.replace(/^www\./, ""); } catch { /* not a web address */ }
  if (host === null) return <>{url}</>;
  return <a href={url} target="_blank" rel="noopener noreferrer" title={url}>{host.endsWith("linkedin.com") ? "LinkedIn" : host}</a>;
}

function shortDate(d: string): string {
  const dt = new Date(d.length === 10 ? d + "T00:00:00Z" : d);
  return isNaN(dt.getTime()) ? d : dt.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
}

/** What a cell is filtered by: its text, or its year for the Date column (like Excel's date grouping). */
function filterValue(c: PipelineCell, isDate: boolean): string {
  if (isBlank(c)) return BLANKS;
  if (isDate) return String(c).slice(0, 4);
  return String(c).trim();
}

type Sort = { col: number; dir: "asc" | "desc" } | null;

export default function PipelineTable({ columns, rows, menuColumns = DEFAULT_MENU_COLUMNS, breakdowns = DEFAULT_BREAKDOWNS, noWrapColumns = [] }: {
  columns: string[]; rows: PipelineTableRow[]; menuColumns?: string[]; breakdowns?: string[];
  noWrapColumns?: string[]; // short values kept on one line, e.g. "Fund I"
}) {
  const noWrap = new Set(noWrapColumns);
  const MENU_COLUMNS = new Set(menuColumns);
  const firm = columns.indexOf("Firm");
  const dateCol = columns.findIndex((c) => /\bdate\b/i.test(c)); // "Date" or "Initial Review Date"
  const [sort, setSort] = useState<Sort>(null);
  const [filters, setFilters] = useState<Record<number, Set<string>>>({}); // column -> values shown
  const [menu, setMenu] = useState<{ col: number; top: number; left: number } | null>(null);

  const shown = useMemo(() => {
    let out = rows.map((r, n) => ({ r, n })).filter(({ r }) =>
      Object.entries(filters).every(([col, keep]) => keep.has(filterValue(r.cells[+col], +col === dateCol))));
    if (sort) {
      const i = sort.col, sign = sort.dir === "desc" ? -1 : 1;
      out = [...out].sort((a, b) => {
        const x = a.r.cells[i], y = b.r.cells[i];
        if (isBlank(x) || isBlank(y)) return (isBlank(x) === isBlank(y) ? 0 : isBlank(x) ? 1 : -1) || a.n - b.n; // blanks last either way
        return sign * compareCells(x, y, columns[i]) || a.n - b.n;
      });
    }
    return out.map((x) => x.r);
  }, [rows, filters, sort, columns, dateCol]);

  const anyFilter = Object.keys(filters).length > 0;
  // Counts and shares of the rows shown, for the breakdown cards.
  const breakdown = (name: string) => {
    const i = columns.indexOf(name);
    if (i < 0) return null;
    // Grouped ignoring case, so "Holdco" and "HoldCo" count together under the first spelling seen.
    const counts = new Map<string, [string, number]>();
    for (const r of shown) {
      const v = isBlank(r.cells[i]) ? "Blank" : String(r.cells[i]).trim();
      const k = v.toLowerCase();
      const c = counts.get(k);
      counts.set(k, c ? [c[0], c[1] + 1] : [v, 1]);
    }
    return [...counts.values()].sort((a, b) => (a[0] === "Blank" ? 1 : b[0] === "Blank" ? -1 : b[1] - a[1] || a[0].localeCompare(b[0])));
  };
  const arrow = (i: number) => sort?.col === i
    ? <span aria-label={sort.dir === "asc" ? "sorted ascending" : "sorted descending"}>{sort.dir === "asc" ? " ↑" : " ↓"}</span>
    : null;

  return (
    <>
      <p className="muted small" style={{ display: "flex", gap: "1rem", flexWrap: "wrap", alignItems: "baseline" }}>
        <span>Showing {shown.length} of {rows.length}{sort ? `, sorted by ${columns[sort.col]} (${sort.dir === "asc" ? "ascending" : "descending"})` : ", in priority order"}.</span>
        {anyFilter && <button type="button" className="linkish" onClick={() => setFilters({})}>Clear all filters</button>}
        {sort && <button type="button" className="linkish" onClick={() => setSort(null)}>Back to priority order</button>}
      </p>
      {breakdowns.length > 0 && <div style={{ display: "flex", gap: "1rem", flexWrap: "wrap", margin: ".25rem 0 1rem" }}>
        {breakdowns.map((name) => {
          const b = breakdown(name);
          if (!b) return null;
          return (
            <div key={name} className="card" style={{ padding: ".6rem .9rem", minWidth: 220 }}>
              <div className="muted small" style={{ fontWeight: 600, textTransform: "uppercase", letterSpacing: ".04em", marginBottom: ".3rem" }}>By {name.toLowerCase()}</div>
              <table className="plain small">
                <tbody>
                  {b.map(([v, n]) => (
                    <tr key={v}>
                      <td style={{ paddingRight: "1rem" }}>{v === "Blank" ? <span className="muted">Blank</span> : v}</td>
                      <td style={{ textAlign: "right", paddingRight: ".75rem", fontVariantNumeric: "tabular-nums" }}>{n}</td>
                      <td className="muted" style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{shown.length ? Math.round((100 * n) / shown.length) : 0}%</td>
                    </tr>
                  ))}
                  <tr><td style={{ paddingRight: "1rem", fontWeight: 600 }}>Total</td><td style={{ textAlign: "right", paddingRight: ".75rem", fontWeight: 600 }}>{shown.length}</td><td /></tr>
                </tbody>
              </table>
            </div>
          );
        })}
      </div>}
      <div style={{ overflowX: "auto" }}>
        <table className="list">
          <thead>
            <tr>
              {columns.map((c, i) => {
                const active = filters[i] !== undefined;
                return (
                  <th key={c} style={{ whiteSpace: "nowrap" }}>
                    {MENU_COLUMNS.has(c) ? (
                      <button
                        type="button"
                        className="colmenu-btn"
                        aria-haspopup="dialog"
                        aria-expanded={menu?.col === i}
                        title="Sort and filter"
                        onClick={(e) => {
                          if (menu?.col === i) return setMenu(null);
                          const r = e.currentTarget.getBoundingClientRect();
                          setMenu({ col: i, top: r.bottom + 4, left: Math.max(8, Math.min(r.left, window.innerWidth - 300)) });
                        }}
                      >
                        {c}{arrow(i)}
                        {active && <span className="colmenu-active" aria-label="filtered"> ●</span>}
                        <span className="colmenu-caret" aria-hidden> ▾</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="colmenu-btn"
                        title="Sort by this column"
                        onClick={() => setSort((s) => (s?.col !== i ? { col: i, dir: "asc" } : s.dir === "asc" ? { col: i, dir: "desc" } : null))}
                      >
                        {c}{arrow(i)}
                      </button>
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && (
              <tr><td colSpan={columns.length} className="muted small">No rows match these filters.</td></tr>
            )}
            {shown.map((r, i) => (
              <tr key={i}>
                {r.cells.map((c, j) => (
                  <td key={j} className="small" style={j === dateCol || noWrap.has(columns[j]) ? { whiteSpace: "nowrap" } : undefined}>
                    {j === firm && r.firmId ? <Link href={`/firms/${r.firmId}`}><strong>{c}</strong></Link>
                      : j === firm ? <strong>{c}</strong>
                      : j === dateCol && c ? <span title={r.dateBasis ?? undefined}>{shortDate(String(c))}{r.dateEstimate && <span className="muted"> est.{r.dateEstimate === "firm" ? " (GP)" : ""}</span>}</span>
                      : c === null || c === "" ? <span className="muted">—</span>
                      : typeof c === "string" && /^https?:\/\//i.test(c.trim()) ? <UrlCell url={c.trim()} />
                      : String(c)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {menu && (
        <ColumnMenu
          key={menu.col}
          title={columns[menu.col]}
          top={menu.top}
          left={menu.left}
          values={distinctValues(rows, menu.col, columns[menu.col], menu.col === dateCol)}
          selected={filters[menu.col]}
          sortDir={sort?.col === menu.col ? sort.dir : null}
          onSort={(dir) => { setSort({ col: menu.col, dir }); setMenu(null); }}
          onApply={(keep) => {
            setFilters((f) => {
              const next = { ...f };
              if (keep) next[menu.col] = keep; else delete next[menu.col];
              return next;
            });
            setMenu(null);
          }}
          onClose={() => setMenu(null)}
        />
      )}
    </>
  );
}

/** A column's values for the checklist, in that column's ascending order, blanks last. */
function distinctValues(rows: PipelineTableRow[], col: number, name: string, isDate: boolean): string[] {
  const seen = new Map<string, PipelineCell>();
  for (const r of rows) {
    const v = filterValue(r.cells[col], isDate);
    if (!seen.has(v)) seen.set(v, isDate || v === BLANKS ? v : r.cells[col]);
  }
  return [...seen.entries()]
    .sort(([a, x], [b, y]) => (a === BLANKS ? 1 : b === BLANKS ? -1 : compareCells(x, y, name)))
    .map(([v]) => v);
}

function ColumnMenu(props: {
  title: string; top: number; left: number; values: string[]; selected: Set<string> | undefined;
  sortDir: "asc" | "desc" | null;
  onSort: (dir: "asc" | "desc") => void; onApply: (keep: Set<string> | null) => void; onClose: () => void;
}) {
  const { title, top, left, values, selected, sortDir, onSort, onApply, onClose } = props;
  const [checked, setChecked] = useState<Set<string>>(() => new Set(selected ?? values));
  const [q, setQ] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const visible = values.filter((v) => v.toLowerCase().includes(q.trim().toLowerCase()));
  const allVisibleChecked = visible.length > 0 && visible.every((v) => checked.has(v));

  useEffect(() => {
    const down = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node) && !(e.target as Element).closest?.(".colmenu-btn")) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    const scroll = () => onClose();
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    window.addEventListener("scroll", scroll, true);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); window.removeEventListener("scroll", scroll, true); };
  }, [onClose]);

  const toggle = (v: string) => setChecked((s) => { const n = new Set(s); if (n.has(v)) n.delete(v); else n.add(v); return n; });
  const toggleAll = () => setChecked((s) => {
    const n = new Set(s);
    for (const v of visible) { if (allVisibleChecked) n.delete(v); else n.add(v); }
    return n;
  });
  const apply = () => {
    // With a search typed, Excel keeps only the matching ticked values.
    const keep = new Set([...checked].filter((v) => !q.trim() || visible.includes(v)));
    onApply(keep.size === values.length ? null : keep);
  };

  return (
    <div ref={ref} className="colmenu" role="dialog" aria-label={`${title} sort and filter`} style={{ top, left }}>
      <div className="colmenu-title">{title}</div>
      <div className="colmenu-label">Sort</div>
      <div className="colmenu-row">
        <button type="button" className={sortDir === "asc" ? "on" : ""} onClick={() => onSort("asc")}>A→Z Ascending</button>
        <button type="button" className={sortDir === "desc" ? "on" : ""} onClick={() => onSort("desc")}>Z→A Descending</button>
      </div>
      <div className="colmenu-label">Filter</div>
      <input type="search" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      <div className="colmenu-list">
        <label><input type="checkbox" checked={allVisibleChecked} onChange={toggleAll} /> (Select All{q.trim() ? " Search Results" : ""})</label>
        {visible.map((v) => (
          <label key={v}><input type="checkbox" checked={checked.has(v)} onChange={() => toggle(v)} /> {v}</label>
        ))}
        {visible.length === 0 && <div className="muted small">No matches</div>}
      </div>
      <div className="colmenu-row" style={{ justifyContent: "flex-end" }}>
        <button type="button" onClick={apply} className="on" disabled={checked.size === 0}>Apply Filter</button>
        <button type="button" onClick={() => onApply(null)} disabled={!selected}>Clear Filter</button>
      </div>
    </div>
  );
}
