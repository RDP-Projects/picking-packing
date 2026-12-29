"use client";
import { useState } from "react";
import { many } from "./ui";
import { Pick } from "./Pick";

// The one table used on every page: straight columns, a filter under every heading, ticks and groups.
export type Col<T> = { key: string; label: string; width: string; text: (r: T) => string; cell?: (r: T) => React.ReactNode; pick?: boolean; num?: boolean; plain?: boolean };
// Dropdowns keep a list, so several can be chosen. Search boxes keep text, and commas look for any of the words.
export type Filters = Record<string, string | string[]>;
export const picks = (f: Filters, k: string) => { const v = f[k]; return Array.isArray(v) ? v : v ? [v] : []; };
export const typed = (f: Filters, k: string) => { const v = f[k]; return typeof v === "string" ? v : ""; };
const filled = (v: string | string[]) => (Array.isArray(v) ? v.length > 0 : !!v.trim());
const low = (s: string) => s.toLowerCase();
export const active = (f: Filters) => Object.values(f).some(filled);
// Any part of a word matches, even one letter. Several words must all be found somewhere in the row.
export function matches<T>(cols: Col<T>[], f: Filters, q: string, r: T, skip = "") {
  const all = low(cols.map((c) => c.text(r)).join(" \n "));
  return low(q).split(/\s+/).map((w) => w.replace(/^#/, "")).filter(Boolean).every((w) => all.includes(w)) && cols.every((c) => {
    if (c.key === skip) return true;
    const text = c.text(r), l = c.pick ? picks(f, c.key) : low(typed(f, c.key)).split(",").map((w) => w.trim().replace(/^#/, "")).filter(Boolean);
    return !l.length || (c.pick ? l.includes(text) : l.some((w) => low(text).includes(w)));
  });
}
export function Table<T extends { id: string | number }>({ cols, rows, shown, f, q, setF, ticks, groupBy, groups, rowClass, empty, label }: {
  cols: Col<T>[]; rows: T[]; shown: T[]; f: Filters; q: string; setF: (f: Filters) => void; label: string; empty: React.ReactNode; rowClass?: (r: T) => string; groupBy?: (r: T) => string; groups?: string[];
  ticks?: { on: (r: T) => boolean; set: (l: T[], on: boolean) => void; off?: (r: T) => boolean; name: (r: T) => string };
}) {
  const [open, setOpen] = useState(false), n = Object.values(f).filter(filled).length;
  const free = ticks ? shown.filter((r) => !ticks.off?.(r)) : [], every = free.length > 0 && free.every((r) => ticks!.on(r)), some = free.some((r) => ticks!.on(r));
  const control = (c: Col<T>) => {
    if (c.plain) return null;
    if (!c.pick) return <input className={"in slim" + (typed(f, c.key).trim() ? " set" : "")} aria-label={`Filter ${c.label}`} title="Use commas to search for more than one" placeholder="Search" value={typed(f, c.key)} onChange={(e) => setF({ ...f, [c.key]: e.target.value })} />;
    const count = new Map<string, number>();
    for (const r of rows) if (matches(cols, f, q, r, c.key)) count.set(c.text(r), (count.get(c.text(r)) ?? 0) + 1);
    for (const v of picks(f, c.key)) if (!count.has(v)) count.set(v, 0);
    const total = [...count.values()].reduce((a, b) => a + b, 0);
    return <Pick slim label={`Filter ${c.label}`} many={picks(f, c.key)} onChange={(v) => setF({ ...f, [c.key]: v })} options={[{ value: "", label: "All", count: total }, ...[...count].sort((a, b) => a[0].localeCompare(b[0])).map(([v, k]) => ({ value: v, label: v, count: k }))]} />;
  };
  const tickAll = ticks && <input type="checkbox" aria-label={`Select all in ${label}`} checked={every} ref={(e) => { if (e) e.indeterminate = some && !every; }} disabled={!free.length} onChange={() => ticks.set(free, !every)} />;
  const parts: [string, T[]][] = groupBy ? (groups ?? []).map((g): [string, T[]] => [g, shown.filter((r) => groupBy(r) === g)]).filter((p) => p[1].length) : [["", shown]];
  return <div className="table">
    <div className="narrow"><div className="row between">{ticks ? <label className="chip">{tickAll}Select all</label> : <span />}<button className="btn" aria-expanded={open} onClick={() => setOpen(!open)}>Filters{n ? ` (${n})` : ""}</button></div>{open && <div className="fgrid">{cols.filter((c) => !c.plain).map((c) => <div key={c.key} className="lab"><span>{c.label}</span>{control(c)}</div>)}</div>}</div>
    <div className="box" tabIndex={0} role="region" aria-label={label}><table className="cards"><colgroup>{ticks && <col style={{ width: 48 }} />}{cols.map((c) => <col key={c.key} style={{ width: c.width }} />)}</colgroup>
      <thead><tr>{ticks && <th className="pick">{tickAll}</th>}{cols.map((c) => <th key={c.key} scope="col" className={c.num ? "num" : ""}>{c.label}</th>)}</tr><tr className="filters">{ticks && <td />}{cols.map((c) => <td key={c.key}>{control(c)}</td>)}</tr></thead>
      {parts.map(([g, l]) => <tbody key={g}>{g && <tr className="group"><th colSpan={cols.length + (ticks ? 1 : 0)} scope="rowgroup">{g} <span>{many(l.length, "order")}</span></th></tr>}
        {l.map((r) => <tr key={r.id} className={[rowClass?.(r) ?? "", ticks?.on(r) ? "on" : ""].join(" ")}>{ticks && <td className="pick"><input type="checkbox" aria-label={`Select ${ticks.name(r)}`} checked={ticks.on(r)} disabled={ticks.off?.(r)} onChange={(e) => ticks.set([r], e.target.checked)} /></td>}
          {cols.map((c, i) => i === 0 ? <th key={c.key} scope="row" data-l={c.label}>{c.cell?.(r) ?? c.text(r)}</th> : <td key={c.key} data-l={c.label} className={c.num ? "num" : ""}><div>{c.cell?.(r) ?? c.text(r)}</div></td>)}</tr>)}</tbody>)}</table>
      {!shown.length && <div className="empty">{empty}{(active(f) || q.trim()) && rows.length > 0 && active(f) && <button className="btn" onClick={() => setF({})}>Clear filters</button>}</div>}</div></div>;
}
export const Tabs = ({ list, at, set }: { list: [string, string, number | string][]; at: string; set: (k: string) => void }) => <div className="tabs" role="group" aria-label="Lists">{list.map(([k, l, n]) => <button key={k} aria-pressed={at === k} onClick={() => set(k)}>{l} <span>{n}</span></button>)}</div>;
