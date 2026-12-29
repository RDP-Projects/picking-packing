"use client";
import { useCallback, useRef, useState } from "react";
import { FIRST_DAY } from "@/lib/orders";
export const many = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
export const errorText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Please try again.");
const ist = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", ...o });
export const isoDay = (d: Date) => ist({ year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
export const clock = (d: Date) => ist({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
export const dmy = (day: string) => day.split("-").reverse().join("-");

export type Notice = { text: string; kind?: "bad" | "warn"; list?: string[]; link?: string } | null;
export const toTop = () => document.querySelector("main")?.scrollTo(0, 0);
export function Msg({ n, close }: { n: Notice; close?: () => void }) {
  if (!n) return null;
  return <div className={"msg " + (n.kind ?? "")} role={n.kind === "bad" ? "alert" : "status"}><div>{n.text}{n.link && <> <a href={n.link} target="_blank" rel="noreferrer">Open the PDF</a></>}{!!n.list?.length && <ul>{n.list.map((x) => <li key={x}>{x}</li>)}</ul>}</div>{close && <button aria-label="Close this message" onClick={close}>×</button>}</div>;
}
export function Fold({ title, line, open, onFlip, children }: { title: string; line?: string; open: boolean; onFlip: () => void; children: React.ReactNode }) {
  return <section className="card fold"><div className="bar"><div style={{ flex: "1 1 0", minWidth: 0 }}><h2>{title}</h2>{line && <p className="soft">{line}</p>}</div><button className="btn" onClick={onFlip} aria-expanded={open} aria-label={`${open ? "Collapse" : "Expand"} ${title}`}>{open ? "Collapse" : "Expand"}</button></div>{open && <div className="body">{children}</div>}</section>;
}
export const GroupBy = ({ on, set }: { on: boolean; set: (v: boolean) => void }) => <label className="chip"><input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />Group by courier</label>;
export function useBusy() {
  const [busy, setBusy] = useState(false);
  return { busy, run: async (f: () => Promise<void>) => { if (busy) return; setBusy(true); try { await f(); } finally { setBusy(false); } } };
}
// The dates used on every page. Both days count, in Indian time.
export const RANGES = [["any", "Any date"], ["today", "Today"], ["yesterday", "Yesterday"], ["week", "Last 7 days"], ["custom", "Custom dates"]] as const;
export type Range = (typeof RANGES)[number][0];
export const ago = (n: number) => isoDay(new Date(Date.now() - n * 864e5));
export const days = (r: Range, from: string, to: string): [string, string] => (r === "any" ? [FIRST_DAY, ago(0)] : r === "today" ? [ago(0), ago(0)] : r === "yesterday" ? [ago(1), ago(1)] : r === "week" ? [ago(6), ago(0)] : [from, to]);
export const dateError = (from: string, to: string) => (!from || !to ? "Choose both dates." : from > to ? "The From date must not be after the To date." : to > ago(0) ? "The To date is in the future." : "");
export const timeError = (from: string, to: string) => (from && to && from >= to ? "The start time must be before the end time." : "");
export function Dates({ from, to, setFrom, setTo, bad, min }: { min?: string; from: string; to: string; setFrom: (v: string) => void; setTo: (v: string) => void; bad: boolean }) {
  return <><label className="side">From<input className="in" type="date" value={from} min={min} max={to || ago(0)} aria-invalid={bad} onChange={(e) => setFrom(e.target.value)} /></label><label className="side">To<input className="in" type="date" value={to} min={from} max={ago(0)} aria-invalid={bad} onChange={(e) => setTo(e.target.value)} /></label></>;
}
export const Parcels = () => <svg viewBox="0 0 320 190" aria-hidden="true" style={{ width: 290, maxWidth: "100%" }}>
  <path d="M20 176h284" stroke="#4d0325" strokeWidth="10" strokeLinecap="round" /><path d="M150 82l62-20 88 18v84l-86 12-64-16z" fill="#c98a3a" /><path d="M150 82l64 16v78l-64-16z" fill="#e2a951" /><path d="M214 98l86-18v84l-86 12z" fill="#b87a2d" /><path d="M150 82l62-20 88 18-86 18z" fill="#f2c477" /><path d="M178 73l22-7 88 17-24 5z" fill="#ffe3ab" opacity=".75" />
  <path d="M232 112l50-10v40l-50 9z" fill="#fff" /><path d="M239 120l30-6M239 129l36-7M239 138l22-4" stroke="#6f0535" strokeWidth="4" strokeLinecap="round" /><path d="M34 104l34 14v58l-34-14z" fill="#128583" /><path d="M68 118l70-14v60l-70 12z" fill="#074b4a" /><path d="M34 104l70-14 34 14-70 14z" fill="#3aa5a0" /><path d="M82 128l40-8v28l-40 7z" fill="#ffd266" /><path d="M89 134l24-5M89 142l16-3" stroke="#6f0535" strokeWidth="3.5" strokeLinecap="round" /></svg>;

// A pop-up question. ask(...) gives back the value of the button that was pressed, or "" when it is closed.
type Ask = { title: string; text?: string; list?: string[]; buttons: [value: string, label: string][] };
export function useAsk() {
  const [q, setQ] = useState<Ask | null>(null), ref = useRef<HTMLDialogElement>(null), answer = useRef<(v: string) => void>(() => {});
  const ask = useCallback((x: Ask) => new Promise<string>((ok) => { answer.current = ok; setQ(x); if (ref.current) { ref.current.returnValue = ""; ref.current.showModal(); } }), []);
  const node = <dialog ref={ref} className="small" aria-labelledby="ask-title" onClose={(e) => answer.current(e.currentTarget.returnValue)}>{q && <form method="dialog" className="stack"><h2 id="ask-title">{q.title}</h2>{q.text && <p>{q.text}</p>}{!!q.list?.length && <ul style={{ margin: 0, paddingLeft: 18, maxHeight: 220, overflow: "auto" }}>{q.list.map((x) => <li key={x}>{x}</li>)}</ul>}
    <div className="acts">{q.buttons.map(([v, l], i) => <button key={v + l} value={v} className={"btn" + (i === q.buttons.length - 1 ? " main" : "")}>{l}</button>)}</div></form>}</dialog>;
  return [ask, node] as const;
}
export function Modal({ box, title, line, children }: { box: React.RefObject<HTMLDialogElement | null>; title: string; line?: string; children: React.ReactNode }) {
  return <dialog ref={box} aria-label={title}><div className="stack"><div className="row between" style={{ flexWrap: "nowrap", alignItems: "flex-start" }}><div><h2 className="big">{title}</h2>{line && <p className="soft">{line}</p>}</div><button className="btn" onClick={() => box.current!.close()}>Close</button></div>{children}</div></dialog>;
}
