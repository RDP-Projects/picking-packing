"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, apiSteps } from "@/lib/supabase";
import { abroad, bookable, either, HAND_SERVICES, couriersAllowed, FETCH_FUL, FETCH_PAY, FIELDS, FIRST_DAY, FUL, MAX_FILE, MAX_TYPED, manualReason, PAY, problems, region, servicesFor, splitIds, WORLD, type Address, type Courier, type Ful, type Found, type Label, type LeftOut, type Pay, type Skipped } from "@/lib/orders";
import { ago, dateError, Dates, days, dmy, errorText, Fold, GroupBy, isoDay, many, Modal, Msg, Parcels, RANGES, toTop, useAsk, useBusy, type Notice, type Range } from "./ui";
import { active, matches, picks, Table, typed as typedIn, Tabs, type Col, type Filters } from "./Table";
import { Labels, printLabels, readyText } from "./Strip";
import { Pick } from "./Pick";

// auto: the 1st choice from the pin code list. first: the courier the order got first. When the courier is something else, that is an override.
type Row = Found & { on: boolean; first: number | null; auto: number | null };
const row = (o: Found): Row => ({ ...o, on: false, first: o.courier_id, auto: o.courier_id });
type Result = { orders: Found[]; note: string; total?: number; left?: LeftOut[]; missing: string[]; refused: string[] };
const ABOUT: Partial<Record<Pay | Ful, string>> = { paid: "Full amount received", partial: "Some amount still due", cod: "Pay on delivery", pending: "Not received yet", unfulfilled: "Not sent yet", on_hold: "Stopped in Shopify", in_process: "Work has started", partly: "Some items sent", scheduled: "To be sent later" };
const NONE = "Not set";
const flip = <T,>(l: T[], v: T) => (l.includes(v) ? l.filter((x) => x !== v) : [...l, v]);
const when = (at: string) => dmy(isoDay(new Date(at)));
const was = (r: Found) => (r.printed ? `Already printed${r.printed.by && ` by ${r.printed.by}`}, ${when(r.printed.at)}` : r.ful === "fulfilled" ? "Already fulfilled in Shopify" : "");
const over = (r: Row) => !!r.courier_id && !!r.first && r.courier_id !== r.first;
const list = (s: Skipped[]) => s.map((x) => `${x.no}: ${x.why}`);
const fresh = (r: Found) => !r.printed && r.ful !== "fulfilled";           // other orders are never ticked for the user

export default function Booking({ couriers: everyCourier, q, clearSearch, onPrinted }: { couriers: Courier[]; q: string; clearSearch: () => void; onPrinted: (n: Notice) => void }) {
  const couriers = useMemo(() => bookable(everyCourier), [everyCourier]), [hand, setHand] = useState<Row[]>([]), [openA, setOpenA] = useState(true), [openB, setOpenB] = useState(true);
  const [pay, setPay] = useState<Pay[]>(["paid"]), [ful, setFul] = useState<Ful[]>(["unfulfilled"]), [range, setRange] = useState<Range>("any"), [from, setFrom] = useState(ago(6)), [to, setTo] = useState(ago(0)), [typed, setTyped] = useState(""), [file, setFile] = useState<{ name: string; ids: string[] } | null>(null), [fileBad, setFileBad] = useState("");
  const [stage, setStage] = useState<"start" | "fetch" | "found" | "preview" | "ready">("start"), [step, setStep] = useState({ n: 0, count: 0, manual: false });
  const [rows, setRows] = useState<Row[]>([]), [gone, setGone] = useState<Row[]>([]), [seen, setSeen] = useState<Row[]>([]), [f, setFilters] = useState<Filters>({}), [hf, setHf] = useState<Filters>({}), [tab, setTab] = useState("print"), [group, setGroup] = useState(false), [labels, setLabels] = useState<Label[]>([]), [notice, setNotice] = useState<Notice>(null);
  const [edit, setEdit] = useState<{ r: Row; a: Address; c: number | null } | null>(null), editBox = useRef<HTMLDialogElement>(null), chooseBox = useRef<HTMLDialogElement>(null), manualBox = useRef<HTMLDialogElement>(null), markBox = useRef<HTMLDialogElement>(null), tile = useRef<HTMLElement>(null), [service, setService] = useState(""), [editBad, setEditBad] = useState<string[]>([]), pickBox = useRef<HTMLDialogElement>(null), leftBox = useRef<HTMLDialogElement>(null), [tally, setTally] = useState<{ total: number; print: number; hand: number; left: LeftOut[] } | null>(null);
  const [ask, askBox] = useAsk(), { busy, run } = useBusy();
  const name = useMemo(() => { const m = new Map(everyCourier.map((c) => [c.id, c.name])); return (id: number) => m.get(id) ?? ""; }, [everyCourier]);
  useEffect(() => { if (!rows.length) return; const f = (e: BeforeUnloadEvent) => e.preventDefault(); addEventListener("beforeunload", f); return () => removeEventListener("beforeunload", f); }, [rows.length]);

  const ids = file ? file.ids : splitIds(typed), limit = file ? MAX_FILE : MAX_TYPED, tooMany = ids.length > limit;
  const due = (r: Row) => PAY[r.pay] + (r.pay !== "paid" && r.due > 0 ? ` (₹${r.due.toLocaleString("en-IN")} due)` : "");
  const place = (r: Row) => [r.address.address1, r.address.address2, r.address.city].filter(Boolean).join(", ") || "Missing";
  const bad = (r: Row) => problems(r.address, r.courier_id), cols: Col<Row>[] = columns(), shown = rows.filter((r) => matches(cols, f, q, r)), sel = shown.filter((r) => r.on), ready = sel.filter((r) => !bad(r).length);
  // Printed orders never count and cannot be ticked. They only show when their order ID was asked for.
  const onScreen = new Set(rows.map((r) => r.id)), old = [...gone, ...seen.filter((s) => !gone.some((g) => g.id === s.id))].filter((r) => !onScreen.has(r.id)), oldShown = old.filter((r) => matches(cols, f, q, r));
  function columns(): Col<Row>[] {
    return [
      { key: "no", label: "Order ID", width: "9%", text: (r) => r.no + (over(r) ? " (O)" : ""), cell: (r) => <>{r.no}{r.created && <small className="when">{when(r.created)}</small>}{over(r) && <span className="over" title="You overrode the courier"> (O)</span>}</> },
      { key: "name", label: "Name", width: "14%", text: (r) => r.address.name || "Missing" },
      { key: "state", label: "State", width: "12%", pick: true, text: (r) => region(r.address) || "Missing" },
      { key: "zip", label: "Pin code", width: "9%", text: (r) => r.address.zip || "Missing" },
      { key: "courier", label: "Courier", width: "10%", pick: true, text: (r) => (r.courier_id ? name(r.courier_id) : NONE), cell: (r) => <span className={"tag" + (r.courier_id ? "" : " none")}>{r.courier_id ? name(r.courier_id) : NONE}</span> },
      { key: "place", label: "Address", width: "25%", text: place, cell: (r) => <span className="addr"><span>{place(r)}</span>{!r.printed && <button className="link" aria-label={`Edit order ${r.no}`} onClick={() => { setEdit({ r, a: { ...r.address }, c: r.courier_id }); setEditBad([]); editBox.current!.showModal(); }}>Edit</button>}</span> },
      { key: "pay", label: "Payment", width: "9%", pick: true, text: due },
      { key: "check", label: "Status", width: "12%", pick: true, text: (r) => (r.printed ? "Already printed" : bad(r).length ? "Needs fixing" : was(r) ? "Fulfilled" : r.ful === "unfulfilled" ? "Ready" : `Ready, ${FUL[r.ful].toLowerCase()}`),
        cell: (r) => { if (r.printed) return <span className="soft">{was(r)}</span>; const p = bad(r), w = was(r); return <span className={p.length ? "no" : w ? "maybe" : "yes"}>{[w, ...(p.length ? p : w ? ["Tick to print"] : [r.ful === "unfulfilled" ? "Ready" : `Ready. ${FUL[r.ful]}`])].filter(Boolean).join(". ")}</span>; } },
    ];
  }
  // Nothing is ticked at first. Choosing from a dropdown or a courier button ticks exactly what it shows, and going back to All unticks it.
  // Typing in a search box only narrows the list, so ticks made by hand are kept.
  const setF = (nf: Filters) => {
    const c = columns(), lists = c.filter((x) => x.pick);
    setFilters(nf);
    if (lists.some((x) => picks(nf, x.key).join("\n") !== picks(f, x.key).join("\n"))) { const any = lists.some((x) => picks(nf, x.key).length); setRows((l) => l.map((r) => ({ ...r, on: any && fresh(r) && matches(c, nf, q, r) }))); }
  };
  const order = (l: Row[]) => (group ? couriers.flatMap((c) => l.filter((r) => r.courier_id === c.id)) : l);
  const update = (test: (r: Row) => boolean, p: Partial<Row>) => setRows((l) => l.map((r) => (test(r) ? { ...r, ...p } : r)));
  const kinds = (l: Row[]) => couriers.map((c) => ({ c, n: l.filter((r) => r.courier_id === c.id).length })).filter((k) => k.n);

  // The courier buttons switch to one courier. To choose several, use the dropdown under Courier.
  const at = picks(f, "courier"), only = (c: string) => setF({ ...f, courier: at.length === 1 && at[0] === c ? [] : [c] });
  // Searching an order ID that was already printed shows it as a row that cannot be ticked.
  const asked = stage === "found" && tab === "print" ? [...typedIn(f, "no").split(/[\s,]+/), ...q.split(/\s+/)].map((w) => w.trim().replace(/^#/, "")).filter((w) => /\d{3}/.test(w) && /^[\w-]+$/.test(w)).slice(0, 10).join(",") : "";
  useEffect(() => {
    if (!asked) return setSeen([]);
    let on = true;
    const t = setTimeout(() => { api<{ orders: Found[] }>({ action: "printed", q: asked }).then((r) => { if (on) setSeen(r.orders.map(row)); }, () => {}); }, 300);
    return () => { on = false; clearTimeout(t); };
  }, [asked]);
  // The table headings stop just below the tile, so they need its height.
  useEffect(() => {
    const t = tile.current;
    if (!t) return;
    const see = new ResizeObserver(() => t.parentElement!.style.setProperty("--tile", `${t.getBoundingClientRect().height}px`));
    see.observe(t);
    return () => see.disconnect();
  }, [stage]);

  // ---- fetching ----
  const fetchOrders = async (body: object, manual: boolean, box: React.RefObject<HTMLDialogElement | null>) => {
    if (rows.length + hand.length && !(await ask({ title: "Replace the orders on screen?", text: `${many(rows.length + hand.length, "order")} on screen will be cleared, along with the couriers and address changes you made. Printed orders are not affected.`, buttons: [["", "Keep them"], ["yes", "Clear and fetch"]] }))) return;
    box.current?.close();
    let byHand: Found[] = [], lost: string[] = [];
    await run(async () => {
      setNotice(null); setTally(null); setRows([]); setGone([]); setHand([]); setLabels([]); setFilters({}); setHf({}); setTab("print"); clearSearch(); setStep({ n: 0, count: 0, manual }); setStage("fetch");
      try {
        const r = await apiSteps<Result>(body, (n, count) => setStep((s) => ({ ...s, n, count: count ?? s.count })));
        byHand = r.orders.filter((o) => o.manual && !o.booked && !o.printed);
        setRows(r.orders.filter((o) => !o.manual && !o.printed).map(row)); setGone(r.orders.filter((o) => o.printed).map(row)); setHand(r.orders.filter((o) => o.manual && !o.printed).map(row));
        if (r.left) setTally({ total: r.total!, hand: r.orders.filter((o) => o.manual).length, print: r.orders.filter((o) => !o.manual).length, left: r.left });
        if (r.note) setNotice({ text: r.note, kind: "warn" });
        lost = [...r.missing.map((x) => `${x}: not found in Shopify`), ...r.refused.map((x) => `${x}: cancelled or refunded`)];
        setStage(manual && !r.orders.length ? "start" : "found");
      } catch (e) { setNotice({ text: errorText(e), kind: "bad" }); setStage("start"); }
    });
    if (lost.length) await ask({ title: lost.length === 1 ? "Order ID not found" : `${lost.length} order IDs not found`, text: "Check these order IDs and try again:", list: lost, buttons: [["", "OK"]] });
    if (!byHand.length) return;
    const states = new Map<string, number>();
    for (const o of byHand) { const k = o.manual.split(/ is |:/)[0]; states.set(k, (states.get(k) ?? 0) + 1); }
    if (await ask({ title: `${many(byHand.length, "order")} to book manually`, text: `These go with ${either(HAND_SERVICES)}, and parcels outside India go with ${WORLD}. They get no label here and are not in the count. Find them in the Book manually tab, and tick them after you book them.`, list: [...states].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k}: ${n}`), buttons: [["view", "View them"], ["", "Go to orders to print"]] })) setTab("hand");
  };
  const pickFile = async (f?: File) => {
    if (!f) return;
    setFileBad("");
    try {
      let cells: unknown[];
      if (/\.csv$/i.test(f.name)) cells = (await f.text()).split(/\r?\n/).map((l) => l.split(/[,;\t]/)[0].replace(/^\ufeff|"/g, ""));
      else { const { readSheet } = await import("read-excel-file/browser"); cells = (await readSheet(f)).map((r) => r[0]); }
      const found = splitIds(cells.map((c) => String(c ?? "").trim().replace(/\s+/g, "-")).filter((c) => /\d/.test(c)).join(" "));
      if (!found.length) return setFileBad("No order IDs were found in the first column.");
      setFile({ name: f.name, ids: found }); setTyped("");
    } catch { setFile(null); setFileBad("That file could not be read. Use .xlsx or .csv, or the sample file."); }
  };

  // ---- couriers: select orders first, then set, change or remove ----
  const openPicker = async () => {
    const k = kinds(sel);
    if (k.length > 1) {
      const v = await ask({ title: "These orders have different couriers", text: `You selected ${k.map((x) => `${x.c.name} (${x.n})`).join(", ")}. Select orders with one courier only, then change it. Which ones do you want to keep selected?`, buttons: [["", "Cancel"], ...k.map((x): [string, string] => [String(x.c.id), `Only ${x.c.name}`])] });
      if (v) setF({ ...f, courier: [name(Number(v))] });
      return;
    }
    pickBox.current!.showModal();
  };
  const setCourier = async (c: Courier) => {
    pickBox.current!.close();
    const change = sel.filter((r) => r.courier_id && r.courier_id !== c.id), from = change[0] && name(change[0].courier_id!);
    if (change.length && !(await ask({ title: `Override ${from} with ${c.name}?`, text: `${many(change.length, "order")} will change from ${from} to ${c.name}.${sel.length > change.length ? ` ${many(sel.length - change.length, "order")} without a courier will also get ${c.name}.` : ""} Overridden orders show (O) next to the order ID.`, buttons: [["", "Cancel"], ["yes", "Override courier"]] }))) return;
    const ids = new Set(sel.map((r) => r.id));
    setRows((l) => l.map((r) => ({ ...r, on: ids.has(r.id), ...(ids.has(r.id) ? { courier_id: c.id, first: r.first ?? c.id } : {}) })));
    if (at.length) setFilters({ ...f, courier: [c.name] });
  };
  const removeCourier = async (l: Row[], title: string) => {
    const n = l.filter((r) => r.courier_id).length, keep = new Set(l.map((r) => r.id));
    if (await ask({ title, text: `${many(n, "order")} will have no courier until you set one again.`, list: kinds(l).map((k) => `${k.c.name}: ${k.n}`), buttons: [["", "Cancel"], ["yes", "Remove courier"]] })) { setRows((x) => x.map((r) => (keep.has(r.id) ? { ...r, courier_id: null, first: r.auto } : r))); if (at.length) setFilters({ ...f, courier: [NONE] }); }
  };
  const unpaid = sel.filter((r) => r.pay !== "paid").length;

  // ---- orders booked by hand ----
  const handCols: Col<Row>[] = [
    { key: "no", label: "Order ID", width: "9%", text: (r) => r.no, cell: (r) => <>{r.no}{r.created && <small className="when">{when(r.created)}</small>}</> },
    { key: "name", label: "Name", width: "14%", text: (r) => r.address.name || "Missing" },
    { key: "state", label: "State", width: "12%", pick: true, text: (r) => region(r.address) || "Missing" },
    { key: "zip", label: "Pin code", width: "9%", text: (r) => r.address.zip || "Missing" },
    { key: "phone", label: "Phone", width: "12%", text: (r) => r.address.phone || "Missing" },
    { key: "place", label: "Address", width: "19%", text: place },
    { key: "pay", label: "Payment", width: "8%", pick: true, text: due },
    { key: "service", label: "Service", width: "10%", pick: true, text: (r) => (r.booked ? r.booked.service || "Not saved" : either(servicesFor(r.address))), cell: (r) => (r.booked ? <span className="tag">{r.booked.service || "Not saved"}</span> : either(servicesFor(r.address))) },
    { key: "done", label: "Booking", width: "11%", pick: true, text: (r) => (r.booked ? "Booked" : "To book"),
      cell: (r) => r.booked ? <span className="yes">✓ Booked{r.booked.by && ` by ${r.booked.by}`}, {when(r.booked.at)} <button className="link" disabled={busy} onClick={() => undo(r)}>Undo</button></span> : <span className="no" title={r.manual}>To book</span> },
  ];
  const handShown = hand.filter((r) => matches(handCols, hf, q, r)), toMark = handShown.filter((r) => r.on && !r.booked), open = handShown.filter((r) => !r.booked);
  const world = toMark.filter((r) => abroad(r.address)), home = toMark.filter((r) => !abroad(r.address));
  const mark = async () => {
    markBox.current!.close();
    await run(async () => { try { const r = await api<{ done: { id: string; service: string }[] }>({ action: "mark_manual", ids: toMark.map((x) => x.id), service }); { const at = new Date().toISOString(), used = new Map(r.done.map((d) => [d.id, d.service])); setHand((l) => l.map((x) => (used.has(x.id) ? { ...x, on: false, booked: { by: "you", at, service: used.get(x.id)! } } : x))); } setNotice({ text: `${many(r.done.length, "order")} marked as booked manually.` }); } catch (e) { setNotice({ text: errorText(e), kind: "bad" }); } toTop(); });
  };
  const undo = (r: Row) => run(async () => { try { await api({ action: "undo_manual", id: r.id }); setHand((l) => l.map((x) => (x.id === r.id ? { ...x, booked: null } : x))); setNotice({ text: `Order ${r.no} is open again.` }); } catch (e) { setNotice({ text: errorText(e), kind: "bad" }); toTop(); } });
  const copyIds = () => navigator.clipboard.writeText(open.map((r) => r.no).join(", ")).then(() => setNotice({ text: "Order IDs copied." }), () => ask({ title: "Copy these order IDs", text: open.map((r) => r.no).join(", "), buttons: [["", "Close"]] }));

  // ---- labels ----
  const sure = async () => {                         // stops when a selected order is not ready
    const not = sel.filter((r) => bad(r).length);
    if (!not.length) return ready;
    const l = not.map((r) => `${r.no}: ${bad(r).join(". ")}`);
    if (!ready.length) { await ask({ title: "The selected orders are not ready", text: "Fix these first:", list: l, buttons: [["", "OK"]] }); return null; }
    if (!(await ask({ title: `${many(not.length, "order")} not ready`, text: `Continue with the other ${ready.length}? These will be unselected:`, list: l, buttons: [["", "Go back"], ["yes", `Continue with ${ready.length}`]] }))) return null;
    update((r) => not.includes(r), { on: false });
    return ready;
  };
  const send = (l: Row[]) => order(l).map((r) => ({ id: r.id, no: r.no, seen: r.seen, courier_id: r.courier_id, address: r.address, override: over(r) }));
  const sorted = (l: Label[]) => { const at = new Map(order(rows).map((r, i) => [r.id, i])); return [...l].sort((a, b) => at.get(a.id)! - at.get(b.id)!); };
  const drop = (s: Skipped[]) => { const g = new Set(s.map((x) => x.gone)); setRows((l) => l.filter((r) => !g.has(r.id))); };   // printed by someone else meanwhile
  const preview = async () => { const l = await sure(); if (l) { setLabels(order(l).map((r) => ({ id: r.id, no: r.no, courier_id: r.courier_id!, address: r.address }))); setNotice(null); setStage("preview"); toTop(); } };
  const approve = async () => { const l = await sure(); if (l) await run(async () => {
    try {
      const r = await api<{ labels: Label[]; skipped: Skipped[] }>({ action: "approve", orders: send(l) });
      setNotice(r.skipped.length ? { text: "Some orders were left out:", kind: "warn", list: list(r.skipped) } : null);
      drop(r.skipped);
      if (r.labels.length) { setLabels(sorted(r.labels)); setStage("ready"); } else setStage("found");
      toTop();
    } catch (e) { setNotice({ text: errorText(e), kind: "bad" }); toTop(); }
  }); };
  const print = async () => {
    if (!(await ask({ title: `Print ${many(labels.length, "label")}?`, text: "They will be marked as printed and moved to Printed orders. In the print window, use 4 × 6 paper and 100% size.", buttons: [["", "Cancel"], ["yes", "Print labels"]] }))) return;
    await run(async () => {
      try {
        const keep = new Set(labels.map((l) => l.id)), r = await api<{ labels: Label[]; skipped: Skipped[] }>({ action: "print", orders: send(rows.filter((x) => keep.has(x.id))) });
        if (!r.labels.length) { drop(r.skipped); setNotice({ text: "Nothing was printed:", kind: "warn", list: list(r.skipped) }); setStage("found"); return; }
        let link: string | undefined;
        try { link = await printLabels(sorted(r.labels), name); } catch (e) { console.error(e); }
        const done = new Set([...r.labels.map((l) => l.id), ...r.skipped.map((s) => s.gone)]), left = rows.filter((x) => !done.has(x.id));
        onPrinted({ text: `${many(r.labels.length, "label")} sent to print and moved here.${left.length ? ` ${many(left.length, "order")} still on the Booking page.` : ""}${link ? "" : " The print window did not open: use Reprint."}${r.skipped.length ? " Not printed:" : ""}`, kind: r.skipped.length || !link ? "warn" : undefined, list: list(r.skipped), link });
        setRows(left.map((r) => ({ ...r, on: false }))); setFilters({}); clearSearch(); setLabels([]); setNotice(null); setTyped(""); setFile(null); setStage(left.length || hand.length ? "found" : "start");
      } catch (e) { setNotice({ text: errorText(e) + " Before trying again, check Printed orders.", kind: "bad" }); toTop(); }
    });
  };

  const steps = [step.manual ? "Finding your order IDs in Shopify" : "Fetching orders from Shopify", "Reading order IDs and addresses", "Checking which orders are already printed", "Mapping pin codes to couriers", "Getting your list ready"];
  const none = rows.filter((r) => !r.courier_id).length, off = busy || stage === "fetch", filtered = active(f) || !!q.trim();
  const reset = () => { setF({}); clearSearch(); };   // also unticks what a dropdown ticked

  const [day1, day2] = days(range, from, to), badDate = range === "custom" ? dateError(from, to) || (from < FIRST_DAY ? `Choose dates from ${dmy(FIRST_DAY)} onwards. Older orders can be fetched by order ID.` : "") : "";
  const words = pay.length && ful.length ? [...pay.map((p) => PAY[p]), ...ful.map((f) => FUL[f])].join(" + ") : "Tick a payment type and an order status";
  const choose = <div className="choose"><div className="opts">
    <fieldset><legend>Payment</legend><div className="tiles">{FETCH_PAY.map((k) => <label className="tile" key={k}><input type="checkbox" checked={pay.includes(k)} onChange={() => { if (FETCH_PAY.length > 1) setPay(flip(pay, k)); }} /><span><strong>{PAY[k]}</strong><small>{ABOUT[k]}</small></span></label>)}</div></fieldset>
    <fieldset><legend>Order status</legend><div className="tiles">{FETCH_FUL.map((k) => <label className="tile" key={k}><input type="checkbox" checked={ful.includes(k)} onChange={() => setFul(flip(ful, k))} /><span><strong>{FUL[k]}</strong><small>{ABOUT[k]}</small></span></label>)}</div></fieldset>
    <fieldset><legend>Order date in Shopify</legend><div className="row">{RANGES.map(([k, l]) => <button key={k} type="button" className="chip" aria-pressed={range === k} onClick={() => setRange(k)}>{l}</button>)}</div>{range === "custom" && <div className="row" style={{ marginTop: 10 }}><Dates from={from} to={to} setFrom={setFrom} setTo={setTo} bad={!!badDate} min={FIRST_DAY} /></div>}{badDate && <p className="no" role="alert" style={{ marginTop: 6 }}>{badDate}</p>}</fieldset></div>
    <div className="go"><Parcels /><p>{words}<br />{badDate ? "Check the dates" : day1 === day2 ? dmy(day1) : `${dmy(day1)} to ${dmy(day2)}`}</p><button className="btn main" disabled={off || !pay.length || !ful.length || !!badDate} onClick={() => fetchOrders({ action: "start", pay, ful, from: day1, to: day2 }, false, chooseBox)}>Start booking</button></div></div>;
  const manual = <div className="manual">
    <div className="drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void pickFile(e.dataTransfer.files[0]); }}><strong>{file ? file.name : "Upload Excel"}</strong><small>{file ? many(file.ids.length, "order ID") + " found" : `One order ID in each row, up to ${MAX_FILE}`}</small><label className="btn" htmlFor="xl">Choose file</label><input id="xl" className="sr" type="file" accept=".xlsx,.csv" onChange={(e) => { void pickFile(e.target.files?.[0]); e.target.value = ""; }} /><a href="/sample-order-ids.xlsx" download>Download sample file</a></div>
    <div className="typed"><label className="lab">Order IDs, with spaces or commas<textarea id="ids" className="in" rows={3} placeholder="60281, 60285 60288" value={typed} onChange={(e) => { setTyped(e.target.value); setFile(null); setFileBad(""); }} /></label>
      {fileBad && <Msg n={{ text: fileBad, kind: "bad" }} />}
      <div className="row between"><small role="status" style={tooMany ? { color: "#8a1a09" } : undefined}>{tooMany ? `${ids.length} order IDs. Only ${limit} are allowed at a time.` : `${ids.length} of ${limit} order IDs`}</small><button className="btn main" disabled={off || !ids.length || tooMany} onClick={() => fetchOrders({ action: "find", ids }, true, manualBox)}>Find orders</button></div></div></div>;
  const missed = tally ? tally.left.reduce((n, l) => n + l.nos.length, 0) : 0;
  const leftLink = tally && missed > 0 && <button className="link" onClick={() => leftBox.current!.showModal()}>{missed} left out of {tally.total}. See why</button>;
  const landing = stage === "start", MANUAL = "Upload an Excel file, or type the order IDs. Payment and order status are not used here.";

  return <>
    <div className="row between"><h1>Booking</h1><div className="row" hidden={landing}><button className="btn main" disabled={off} onClick={() => chooseBox.current!.showModal()}>Choose orders</button><button className="btn" disabled={off} onClick={() => manualBox.current!.showModal()}>Fetch orders manually</button></div></div>
    <Msg n={notice} close={() => setNotice(null)} />

    {landing && <><Fold title="Choose orders" line="Only paid orders are fetched. Choose the order status and date." open={openA} onFlip={() => setOpenA(!openA)}>{choose}</Fold><Fold title="Fetch orders manually" line={MANUAL} open={openB} onFlip={() => setOpenB(!openB)}>{manual}</Fold></>}
    {stage === "fetch" && <section className="card" aria-live="polite"><div className="row" style={{ flexWrap: "nowrap" }}><span className="spin" aria-hidden="true" /><div><h2>{steps[step.n]}…</h2><p className="soft">{step.count ? many(step.count, "order") + " read so far." : "Please keep this page open."}</p></div></div>
      <div className="prog"><i style={{ width: `${(step.n + 1) * 20 - 8}%` }} /></div><ol className="steps">{steps.map((t, i) => <li key={t} className={i < step.n ? "done" : i === step.n ? "now" : ""}><b aria-hidden="true">{i < step.n ? "✓" : i + 1}</b>{t}</li>)}</ol></section>}

    {stage === "found" && <div className="fill flow">
      <section ref={tile} className="tools split" aria-label="Orders and couriers">
        <div className="row between"><div className="row"><Tabs at={tab} set={setTab} list={[["print", "To print", rows.length], ["hand", "Book manually", hand.filter((r) => !r.booked).length]]} />
          {tab === "print" && <><button className="chip" aria-pressed={!at.length} onClick={() => setF({ ...f, courier: [] })}>All {rows.length}</button>{none > 0 && <button className="chip" aria-pressed={at.includes(NONE)} onClick={() => only(NONE)}>No courier {none}</button>}{kinds(rows).map(({ c, n }) => <button key={c.id} className="chip" aria-pressed={at.includes(c.name)} onClick={() => only(c.name)}>{c.name} {n}</button>)}</>}</div>
          {tab === "print" ? <GroupBy on={group} set={setGroup} /> : <div className="row"><p className="soft">Book these with the service shown, then tick them.</p>{leftLink}</div>}</div>
        {tab === "print" && <div className="row between"><div className="row"><p role="status"><strong>{filtered ? `${shown.length} of ${many(rows.length, "order")}` : many(rows.length, "order")}</strong>, {sel.length} selected</p>{filtered && <button className="link" onClick={reset}>Clear filters</button>}{leftLink}</div>
          <div className="row"><button className="btn main" disabled={!sel.length} onClick={openPicker}>{kinds(sel).length ? "Override courier" : "Set courier"}</button><button className="btn" disabled={!sel.some((r) => r.courier_id)} onClick={() => removeCourier(sel, "Remove courier from the selected orders?")}>Remove from selected</button><button className="btn" disabled={none === rows.length} onClick={() => removeCourier(rows, "Clear the courier for all orders?")}>Clear for all</button></div></div>}
      </section>
      {tab === "print" ? <>
        <Table label="Orders to print" cols={cols} rows={[...rows, ...old]} shown={[...shown, ...oldShown]} f={f} q={q} setF={setF} rowClass={(r) => (r.printed ? "gone" : was(r) ? "again" : "")} ticks={{ on: (r) => r.on, off: (r) => !!r.printed, name: (r) => `order ${r.no}`, set: (l, on) => { const t = new Set(l.map((r) => r.id)); update((r) => t.has(r.id), { on }); } }}
          groupBy={group ? (r) => (r.courier_id ? name(r.courier_id) : NONE) : undefined} groups={[NONE, ...everyCourier.map((c) => c.name)]} empty={<p>{rows.length ? "No orders match." : hand.length ? "No orders to print here. See Book manually." : "No new orders to print. Choose other options, or fetch orders by ID."}</p>} />
        {rows.length > 0 && <div className="foot"><strong>{many(sel.length, "order")} selected, {ready.length} ready</strong><div className="row"><button className="btn" disabled={!sel.length || busy} onClick={preview}>View preview</button><button className="btn main" disabled={!sel.length || busy} onClick={approve}>{busy ? "Checking…" : "Approve and generate PDF"}</button></div></div>}
      </> : <>
        <Table label="Orders to book manually" cols={handCols} rows={hand} shown={handShown} f={hf} q={q} setF={setHf} rowClass={(r) => (r.booked ? "done" : "")} ticks={{ on: (r) => r.on || !!r.booked, off: (r) => !!r.booked, name: (r) => `order ${r.no}`, set: (l, on) => { const t = new Set(l.map((r) => r.id)); setHand((h) => h.map((r) => (t.has(r.id) ? { ...r, on } : r))); } }} empty={<p>{hand.length ? "No orders match." : "Nothing to book manually."}</p>} />
        {hand.length > 0 && <div className="foot"><strong>{active(hf) || q.trim() ? `${handShown.length} of ${many(hand.length, "order")}` : many(hand.length, "order")}, {toMark.length} selected</strong><div className="row"><button className="btn" disabled={!open.length} onClick={copyIds}>Copy order IDs</button><button className="btn main" disabled={!toMark.length || busy} onClick={() => { setService(""); markBox.current!.showModal(); }}>Mark as booked</button></div></div>}
      </>}</div>}

    {(stage === "preview" || stage === "ready") && <div className="fill">
      <div className="tools"><div className="row between"><div><h2 className="big">{stage === "ready" ? readyText(labels.length) : `Preview of ${many(labels.length, "label")}`}</h2><p className="soft">{stage === "ready" ? "4 × 6 inch thermal labels. They move to Printed orders after you print." : "Check the names, addresses and couriers before you approve."}</p></div>
        <div className="row"><button className="btn" disabled={busy} onClick={() => { setStage("found"); setNotice(null); }}>Back to orders</button>{stage === "preview" ? <button className="btn main" disabled={busy} onClick={approve}>{busy ? "Checking…" : "Approve and generate PDF"}</button> : <button className="btn gold" disabled={busy} onClick={print}>{busy ? "Printing…" : "Print labels"}</button>}</div></div></div>
      <div className="scroll"><Labels labels={labels} courier={name} /></div></div>}

    <Modal box={chooseBox} title="Choose orders" line="Only paid orders are fetched. Choose the order status and date.">{!landing && choose}</Modal>
    <Modal box={manualBox} title="Fetch orders manually" line={MANUAL}>{!landing && manual}</Modal>
    <Modal box={leftBox} title={`Shopify gave ${many(tally?.total ?? 0, "order")}`} line="Every open order for the dates you chose, and where it is now.">{tally && <><ul className="tally"><li><strong>To print</strong><b>{tally.print}</b></li><li><strong>Book manually</strong><b>{tally.hand}</b></li>{tally.left.map((l) => <li key={l.why}><div><strong>Left out: {l.why}</strong><p className="soft">{l.nos.join(", ")}</p></div><b>{l.nos.length}</b></li>)}</ul>
      <p className="soft">To use a left out order, copy its ID and press Fetch orders manually. For On hold orders, tick On hold in Choose orders.</p></>}</Modal>
    <Modal box={markBox} title={`Which service did you use for ${many(toMark.length, "order")}?`} line="Do this only after you have booked them. They will not come up in the next booking.">
      {home.length > 0 && <fieldset><legend>{world.length ? `In India: ${home.map((r) => r.no).join(", ")}` : home.map((r) => r.no).join(", ")}</legend><div className="tiles">{servicesFor(home[0].address).map((s) => <label className="tile" key={s}><input type="radio" name="service" checked={service === s} onChange={() => setService(s)} /><span><strong>{s}</strong></span></label>)}</div></fieldset>}
      {world.length > 0 && <fieldset><legend>Outside India: {world.map((r) => r.no).join(", ")}</legend><div className="tiles"><label className="tile"><input type="radio" name="world" checked readOnly /><span><strong>{WORLD}</strong><small>The only service for parcels outside India</small></span></label></div></fieldset>}
      <div className="acts"><button className="btn" onClick={() => markBox.current!.close()}>Cancel</button><button className="btn main" disabled={busy || !toMark.length || (home.length > 0 && !service)} onClick={mark}>Mark as booked</button></div></Modal>
    <Modal box={pickBox} title={`Courier for ${many(sel.length, "order")}`} line={kinds(sel)[0] ? `Now: ${kinds(sel)[0].c.name}` : "None set yet"}>
      {unpaid > 0 && <div className="msg warn">{many(unpaid, "selected order")} {unpaid === 1 ? "is" : "are"} COD, partially paid or payment pending, so only Blue Dart and Delhivery can be used.{unpaid < sel.length && <> <button className="link" onClick={() => update((r) => r.pay !== "paid", { on: false })}>Unselect {unpaid === 1 ? "it" : "them"}</button></>}</div>}
      <div className="picks">{couriers.map((c) => <button key={c.id} className="btn" disabled={unpaid > 0 && !couriersAllowed("cod", couriers).includes(c)} onClick={() => setCourier(c)}>{c.name}</button>)}</div></Modal>
    <dialog ref={editBox} onClose={() => setEdit(null)} aria-labelledby="edit-title">{edit && <form method="dialog" className="stack" noValidate onSubmit={(e) => {
      const address = Object.fromEntries(Object.entries(edit.a).map(([k, v]) => [k, v.trim().replace(/\s+/g, " ")])) as Address, hand = manualReason({ pay: edit.r.pay, address }), wrong = [...problems(address, 1), ...(hand ? [`${hand}, so it can't be printed here`] : [])];
      if (wrong.length) { e.preventDefault(); return setEditBad(wrong); }
      update((r) => r.id === edit.r.id, { courier_id: edit.c, first: edit.r.first ?? edit.c, address });
    }}>
      <div><h2 id="edit-title" className="big">Edit order {edit.r.no}</h2><p className="soft">This changes the label only, not Shopify.</p></div>
      <div className="two">{FIELDS.map(([k, l]) => <label key={k} className={"lab" + (k === "name" || k.startsWith("address") ? " wide" : "")}>{l}<input className="in" maxLength={200} value={edit.a[k]} onChange={(e) => setEdit({ ...edit, a: { ...edit.a, [k]: e.target.value } })} /></label>)}</div>
      <div className="lab"><span>Courier</span><Pick label="Courier" value={edit.c ? String(edit.c) : ""} onChange={(v) => setEdit({ ...edit, c: Number(v) || null })} options={[...(edit.c ? [] : [{ value: "", label: NONE }]), ...couriersAllowed(edit.r.pay, couriers).map((c) => ({ value: String(c.id), label: c.name }))]} />{edit.c && edit.r.first && edit.c !== edit.r.first ? <small>Override: {name(edit.r.first)} becomes {name(edit.c)}. The order will show (O).</small> : null}</div>
      {editBad.length > 0 && <Msg n={{ text: "Correct these first:", kind: "bad", list: editBad }} />}
      <div className="acts"><button type="button" className="btn" onClick={() => editBox.current!.close()}>Cancel</button><button className="btn main">Save</button></div></form>}</dialog>
    {askBox}
  </>;
}
