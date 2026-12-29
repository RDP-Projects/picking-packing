"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/supabase";
import type { Courier } from "@/lib/orders";
import { onlyNeeded, type PinReport } from "@/lib/pins";
import { clock, dmy, errorText, isoDay, many, Msg, useBusy, type Notice } from "./ui";

type Info = { count: number; at: string | null; sheet: string };
type Checked = { pin: string; choices: number[]; no_service: boolean } | null;
export default function Pins({ couriers }: { couriers: Courier[] }) {
  const [info, setInfo] = useState<Info | null>(null), [link, setLink] = useState(""), [notice, setNotice] = useState<Notice>(null), { busy, run } = useBusy();
  const [pin, setPin] = useState(""), [found, setFound] = useState<{ pin: string; row: Checked } | null>(null), [pinBad, setPinBad] = useState("");
  const load = () => api<Info>({ action: "pins_info" }).then((r) => { setInfo(r); setLink((l) => l || r.sheet); }, (e) => { setInfo({ count: 0, at: null, sheet: "" }); setNotice({ text: errorText(e), kind: "bad" }); });
  useEffect(() => { void load(); }, []);
  const name = (id: number) => couriers.find((c) => c.id === id)?.name ?? "";
  const save = (body: object) => run(async () => {
    setNotice(null); setFound(null);
    try {
      const { report: r } = await api<{ report: PinReport }>({ action: "pins_save", ...body });
      const l = [...(r.bad ? [`${many(r.bad, "row")} left out: the pin code is not 6 digits.`] : []), ...(r.unknown.length ? [`Courier names not known, so ignored: ${r.unknown.slice(0, 10).join(", ")}`] : []),
        ...(r.empty ? [`${many(r.empty, "pin code")} with no courier. These orders stay "Not set".`] : []), ...(r.clash.length ? [`Different couriers for the same pin code, so the first row was used: ${r.clash.slice(0, 10).join(", ")}${r.clash.length > 10 ? ` and ${r.clash.length - 10} more` : ""}`] : [])];
      setNotice({ text: `${many(r.saved, "pin code")} saved from ${many(r.rows, "row")}.`, kind: l.length ? "warn" : undefined, list: l });
      await load();
    } catch (e) { setNotice({ text: errorText(e), kind: "bad" }); }
  });
  const upload = async (f?: File) => {
    if (!f) return;
    let rows: unknown[][];
    try { const { readSheet } = await import("read-excel-file/browser"); rows = onlyNeeded(await readSheet(f) as unknown[][]); }
    catch { return setNotice({ text: "That file could not be read. Use the sheet downloaded as .xlsx.", kind: "bad" }); }
    await save({ rows });
  };
  const check = () => run(async () => {
    setFound(null);
    if (!/^[1-9]\d{5}$/.test(pin)) return setPinBad("Enter a 6 digit pin code.");
    setPinBad("");
    try { setFound({ pin, row: (await api<{ row: Checked }>({ action: "pin_check", pin })).row }); } catch (e) { setNotice({ text: errorText(e), kind: "bad" }); }
  });
  return <><h1>Pin codes</h1><Msg n={notice} close={() => setNotice(null)} />
    <section className="card"><div><h2>{info ? (info.count ? `${info.count.toLocaleString("en-IN")} pin codes saved` : "No pin codes saved yet") : "Loading…"}</h2><p className="soft">{info?.at ? `Last updated ${dmy(isoDay(new Date(info.at)))} at ${clock(new Date(info.at))}. ` : ""}Each paid order gets the 1st choice courier of its pin code. You can still override it.</p></div>
      <form className="row end" onSubmit={(e) => { e.preventDefault(); void save({ link }); }}><label className="lab" style={{ flex: "1 1 320px" }}>Google Sheet link<input className="in" type="url" required placeholder="https://docs.google.com/spreadsheets/d/…" value={link} onChange={(e) => setLink(e.target.value)} /></label><button className="btn main" disabled={busy}>{busy ? "Working…" : "Update pin codes"}</button></form>
      <p className="soft">Press Update after you change the sheet. The new list replaces the old one. Share the sheet as &ldquo;Anyone with the link: Viewer&rdquo;.</p>
      <div className="row"><label className="btn" htmlFor="pinfile" aria-disabled={busy}>Upload Excel instead</label><input id="pinfile" className="sr" type="file" accept=".xlsx" disabled={busy} onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} /></div></section>
    <section className="card"><h2>Check a pin code</h2>
      <form className="row end" noValidate onSubmit={(e) => { e.preventDefault(); void check(); }}><label className="lab" style={{ flex: "0 1 220px" }}>Pin code<input className="in" inputMode="numeric" maxLength={6} aria-invalid={!!pinBad} value={pin} onChange={(e) => { setPin(e.target.value.replace(/\D/g, "")); setPinBad(""); }} /></label><button className="btn" disabled={busy}>Check</button></form>
      {pinBad && <p className="no" role="alert">{pinBad}</p>}
      {found && <div role="status">{!found.row ? <p><strong>{found.pin}</strong> is not in the list. The courier stays &ldquo;Not set&rdquo;.</p> : found.row.no_service ? <p><strong>{found.pin}</strong> has no service.</p> : <><p><strong>{found.pin}</strong></p><ol className="choices">{found.row.choices.map((c) => <li key={c}><span className="tag">{name(c)}</span></li>)}</ol></>}</div>}</section></>;
}
