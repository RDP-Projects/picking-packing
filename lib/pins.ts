// Reads the pin code master sheet. Only the pin code and the courier choices are kept.
import type { Courier } from "./orders";
export type Pin = { pin: string; choices: number[]; no_service: boolean };
export type PinReport = { rows: number; saved: number; bad: number; clash: string[]; unknown: string[]; empty: number };

const text = (v: unknown) => String(v ?? "").trim();
const key = (v: string) => { const k = v.toLowerCase().replace(/[^a-z]/g, ""); return k === "indiapost" ? "indianpost" : k; };   // "BlueDart" is Blue Dart, "India Post" is Indian Post
const isPin = (h: string) => /^pin\s*code$/i.test(h), isChoice = (h: string) => /[1-6](st|nd|rd|th)\s+choice/i.test(h), isNone = (h: string) => /^no\s+service/i.test(h);

export function csvRows(csv: string) {
  const rows: string[][] = [[]]; let cell = "", quoted = false;
  for (let i = 0; i < csv.length; i++) {
    const c = csv[i];
    if (quoted) { if (c !== '"') cell += c; else if (csv[i + 1] === '"') { cell += c; i++; } else quoted = false; }
    else if (c === '"') quoted = true;
    else if (c === "," || c === "\n") { rows[rows.length - 1].push(cell.replace(/\r$/, "")); cell = ""; if (c === "\n") rows.push([]); }
    else cell += c;
  }
  rows[rows.length - 1].push(cell);
  return rows;
}
// Keeps only the columns that are needed, so an uploaded file stays small.
export function onlyNeeded(rows: unknown[][]) {
  const keep = (rows[0] ?? []).map((h, i) => (isPin(text(h)) || isChoice(text(h)) || isNone(text(h)) ? i : -1)).filter((i) => i >= 0);
  return rows.map((r) => keep.map((i) => text(r[i])));
}
export function readPins(rows: unknown[][], couriers: Courier[]): { pins: Pin[]; report: PinReport } | null {
  const head = (rows[0] ?? []).map(text), pinAt = head.findIndex(isPin), noneAt = head.findIndex(isNone);
  const choiceAt = head.map((h, i) => ({ i, n: isChoice(h) ? Number(h.match(/([1-6])(st|nd|rd|th)/i)![1]) : 0 })).filter((x) => x.n).sort((a, b) => a.n - b.n).map((x) => x.i);
  if (pinAt < 0 || !choiceAt.length) return null;
  const ids = new Map(couriers.map((c) => [key(c.name), c.id])), pins = new Map<string, Pin>(), unknown = new Set<string>(), clash = new Set<string>();
  let count = 0, bad = 0;
  for (const r of rows.slice(1)) {
    if (!r.some((c) => text(c))) continue;
    count++;
    const pin = text(r[pinAt]).replace(/\.0+$/, "").replace(/\s/g, "");
    if (!/^[1-9]\d{5}$/.test(pin)) { bad++; continue; }
    const choices: number[] = [];
    for (const i of choiceAt) { const v = text(r[i]); if (!v) continue; const id = ids.get(key(v)); if (!id) unknown.add(v); else if (!choices.includes(id)) choices.push(id); }
    const p = { pin, choices, no_service: noneAt >= 0 && /^y/i.test(text(r[noneAt])) }, old = pins.get(pin);
    if (!old) pins.set(pin, p); else if (JSON.stringify(old) !== JSON.stringify(p)) clash.add(pin);   // the first row is kept
  }
  const list = [...pins.values()];
  return { pins: list, report: { rows: count, saved: list.length, bad, clash: [...clash], unknown: [...unknown], empty: list.filter((p) => !p.choices.length && !p.no_service).length } };
}
