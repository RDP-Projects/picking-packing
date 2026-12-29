"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/supabase";
import { ANY, left, picked, sampleTurn, type PickItem, type PickLists, type PickOrder, type PickRow, type ScanResult } from "@/lib/picking";
import { clock, dmy, errorText, isoDay, many, Modal, Msg, toTop, useAsk, useBusy, type Notice } from "./ui";
import { Tabs } from "./Table";
import { Camera, CameraIcon, ScanPopup, TypeCode, useHandScanner, type Shown } from "./Scanner";

const at = (iso: string) => `${dmy(isoDay(new Date(iso)))}, ${clock(new Date(iso))}`;
const TICK = <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg>;
const colour = (i: PickItem) => (i.scanned >= i.needed ? "full" : i.scanned ? "half" : "");
// Sends a scan. If the internet drops, the same scan is sent again with the same number, so it can only count once.
async function sendScan(body: object) {
  const scan = crypto.randomUUID();
  for (let i = 0; ; i++) try { return await api<ScanResult>({ ...body, scan }); } catch (e) { if (i > 1 || !errorText(e).startsWith("Could not reach")) throw e; await new Promise((ok) => setTimeout(ok, 700)); }
}

export default function Warehouse({ admin, q }: { admin: boolean; q: string }) {
  const [tab, setTab] = useState("to_pick"), [lists, setLists] = useState<PickLists | null>(null), [notice, setNotice] = useState<Notice>(null), [order, setOrder] = useState<PickOrder | null>(null), [denied, setDenied] = useState(false), [look, setLook] = useState<PickOrder | null>(null);
  const [sel, setSel] = useState<string[]>([]), leftBox = useRef<HTMLDialogElement>(null), [ask, askBox] = useAsk(), { busy, run } = useBusy();
  const fail = useCallback((e: unknown) => { setNotice({ text: errorText(e), kind: "bad" }); toTop(); }, []);
  const load = useCallback(() => api<PickLists>({ action: "pick_lists" }).then((l) => { setLists(l); setSel((s) => s.filter((id) => l.rows.some((r) => r.id === id && r.state === "packing"))); }, (e) => { setLists((l) => l ?? { rows: [], left: [], note: "" }); fail(e); }), [fail]);
  useEffect(() => { void load(); const back = () => { if (document.visibilityState === "visible") void load(); }; document.addEventListener("visibilitychange", back); return () => document.removeEventListener("visibilitychange", back); }, [load]);

  const words = q.toLowerCase().split(/\s+/).filter(Boolean), all = lists?.rows ?? [];
  const of = (t: string) => all.filter((r) => (t === "to_pick" ? r.state === "to_pick" || r.state === "picking" : r.state === t) && words.every((w) => `${r.no} ${r.courier}`.toLowerCase().includes(w.replace(/^#/, ""))));
  const rows = of(tab), chosen = of("packing").filter((r) => sel.includes(r.id));
  const go = (t: string) => { setTab(t); setSel([]); setNotice(null); };

  const pack = (l: { id: string; no: string }[]) => run(async () => {
    if (!(await ask({ title: `Finish packing ${l.length === 1 ? `order ${l[0].no}` : many(l.length, "order")}?`, text: `${l.length === 1 ? "It" : "They"} will move to Packed, ready for fulfilment.`, list: l.length > 1 ? l.map((r) => r.no) : undefined, buttons: [["", "Cancel"], ["yes", "Finish packing"]] }))) return;
    try {
      const r = await api<{ done: string[]; cancelled: string[] }>({ action: "pack_finish", ids: l.map((x) => x.id) }), no = (ids: string[]) => l.filter((x) => ids.includes(x.id)).map((x) => x.no), stuck = l.filter((x) => !r.done.includes(x.id) && !r.cancelled.includes(x.id)).map((x) => x.no);
      setNotice({ text: `${many(r.done.length, "order")} packed and ready for fulfilment.${r.cancelled.length + stuck.length ? " Not packed:" : ""}`, kind: r.cancelled.length + stuck.length ? "warn" : undefined, list: [...no(r.cancelled).map((n) => `${n}: cancelled or refunded in Shopify`), ...stuck.map((n) => `${n}: already moved by someone else`)] });
      setLook(null); setSel([]); await load();
    } catch (e) { fail(e); }
    toTop();
  });
  const back = (o: PickOrder) => run(async () => {
    if (!(await ask({ title: `Send order ${o.no} back to picking?`, text: "Every product must be scanned again.", buttons: [["", "Cancel"], ["yes", "Send back"]] }))) return;
    try { await api({ action: "pick_restart", id: o.id }); setLook(null); setNotice({ text: `Order ${o.no} is back in picking.` }); await load(); setTab("to_pick"); } catch (e) { fail(e); }
    toTop();
  });
  const see = (r: PickRow) => run(async () => { try { setLook((await api<{ order: PickOrder }>({ action: "pick_get", id: r.id })).order); setNotice(null); toTop(); } catch (e) { fail(e); } });

  if (order) return <Picking order={order} setOrder={setOrder} denied={denied} setDenied={setDenied} done={(n) => { setOrder(null); setNotice(n); void load(); toTop(); }} />;
  if (look) return <><div className="row between"><h1>Order {look.no}</h1><button className="btn" onClick={() => setLook(null)}>Back to list</button></div><Msg n={notice} close={() => setNotice(null)} />
    <Items order={look} />{look.samples.length > 0 && <section className="goods" aria-label="Samples"><h2>Samples</h2><ul>{look.samples.map((s) => <li key={s.id} className="full"><span className="mark">{TICK}</span><div><strong>{s.name || "Sample"}</strong><small>{s.code}</small></div></li>)}</ul></section>}
    {look.state === "packing" && <div className="foot"><strong>Check the box, then finish packing</strong><div className="row"><button className="btn" disabled={busy} onClick={() => back(look)}>Send back to picking</button><button className="btn main" disabled={busy} onClick={() => pack([look])}>Finish packing</button></div></div>}{askBox}</>;
  return <><div className="row between"><h1>Pick and pack</h1><button className="btn" disabled={busy} onClick={() => run(load)}>Refresh</button></div>
    <Msg n={notice} close={() => setNotice(null)} />{lists?.note && <Msg n={{ text: lists.note, kind: "warn" }} />}
    <Tabs at={tab} set={go} list={[["to_pick", "Picking", of("to_pick").length], ["packing", "Packing", of("packing").length], ["fulfilment", "Packed", of("fulfilment").length]]} />
    {tab === "to_pick" && <OpenOrder busy={busy} opened={(o, no) => { setNotice(null); setDenied(no); setOrder(o); toTop(); }} rows={rows} empty={!lists ? "Loading…" : words.length ? "No orders match." : "No orders are waiting to be picked."} />}
    {tab === "packing" && <><p className="soft">Press and hold an order to select it. Tap an order to see what is inside.</p><Holding rows={rows} sel={sel} setSel={setSel} open={see} admin={admin} empty={!lists ? "Loading…" : words.length ? "No orders match." : "Nothing to pack yet. Orders come here when picking is finished."} />
      {chosen.length > 0 && <div className="foot"><strong>{many(chosen.length, "order")} selected</strong><div className="row"><button className="btn" onClick={() => setSel([])}>Clear</button><button className="btn main" disabled={busy} onClick={() => pack(chosen)}>Finish packing</button></div></div>}</>}
    {tab === "fulfilment" && <><p className="soft">Packed in the last 30 days, ready for fulfilment.</p><List rows={[...rows].reverse()} empty={!lists ? "Loading…" : words.length ? "No orders match." : "No packed orders yet."} open={see} line={(r) => `${r.courier}. Packed ${at(r.packed_at!)}${admin && r.packed_by ? ` by ${r.packed_by}` : ""}`} /></>}
    {tab === "to_pick" && !!lists?.left.length && <button className="link" onClick={() => leftBox.current!.showModal()}>{many(lists.left.length, "order")} left out. See why</button>}
    <Modal box={leftBox} title="Orders left out" line="These were printed or booked, but don't need picking."><ul className="why">{lists?.left.map((l) => <li key={l.no}><strong>{l.no}</strong> {l.why}</li>)}</ul></Modal>{askBox}</>;
}

function List({ rows, open, line, empty }: { rows: PickRow[]; open: (r: PickRow) => void; line: (r: PickRow) => string; empty: string }) {
  if (!rows.length) return <div className="card empty"><p>{empty}</p></div>;
  return <ul className="orders">{rows.map((r) => <li key={r.id}><button onClick={() => open(r)}><strong>{r.no}</strong><span>{line(r)}</span>{r.state === "picking" && <b className="part">{r.scanned} of {r.needed}</b>}</button></li>)}</ul>;
}
// Packing: press and hold to select, or use the tick box. Once one is selected, a tap selects the next.
function Holding({ rows, sel, setSel, open, admin, empty }: { rows: PickRow[]; sel: string[]; setSel: (f: (s: string[]) => string[]) => void; open: (r: PickRow) => void; admin: boolean; empty: string }) {
  const timer = useRef(0), held = useRef(false), from = useRef([0, 0]);
  const flip = (id: string) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id])), stop = () => clearTimeout(timer.current);
  useEffect(() => () => clearTimeout(timer.current), []);
  if (!rows.length) return <div className="card empty"><p>{empty}</p></div>;
  return <ul className="orders hold">{rows.map((r) => <li key={r.id} className={sel.includes(r.id) ? "on" : ""}><label><input type="checkbox" aria-label={`Select order ${r.no}`} checked={sel.includes(r.id)} onChange={() => flip(r.id)} /></label>
    <button onContextMenu={(e) => e.preventDefault()} onPointerDown={(e) => { if (e.button) return; held.current = false; from.current = [e.clientX, e.clientY]; stop(); timer.current = window.setTimeout(() => { held.current = true; try { navigator.vibrate?.(40); } catch { /* not on this phone */ } flip(r.id); }, 450); }}
      onPointerMove={(e) => { if (Math.hypot(e.clientX - from.current[0], e.clientY - from.current[1]) > 10) stop(); }} onPointerUp={stop} onPointerCancel={stop} onPointerLeave={stop} onClick={() => { stop(); if (held.current) { held.current = false; return; } if (sel.length) flip(r.id); else open(r); }}>
      <strong>{r.no}</strong><span>{r.courier}. {many(r.needed, "pack")}{r.samples > 0 && `, ${many(r.samples, "sample")}`}. Picked {r.picked_at && at(r.picked_at)}{admin && r.picked_by && ` by ${r.picked_by}`}</span></button></li>)}</ul>;
}
function OpenOrder({ opened, rows, empty, busy: off }: { opened: (o: PickOrder, denied: boolean) => void; rows: PickRow[]; empty: string; busy: boolean }) {
  const [cam, setCam] = useState(false), [pop, setPop] = useState<Shown | null>(null), { busy, run } = useBusy();
  const open = (no: string) => { if (off || pop) return; void run(async () => { try { const r = await api<{ order: PickOrder; denied: boolean }>({ action: "pick_open", no }); setCam(false); opened(r.order, r.denied); } catch (e) { setPop({ good: false, title: "Order not opened", text: errorText(e) }); } }); };
  useHandScanner(open);
  return <><section className="card start"><button className="btn main scanbtn" disabled={busy} onClick={() => setCam(true)}><CameraIcon />{busy ? "Opening…" : "Scan order barcode"}</button><TypeCode label="Or type the order ID" busy={busy} onCode={open} /></section>
    <List rows={rows} empty={empty} open={(r) => open(r.no)} line={(r) => `${r.courier}. ${r.by_hand ? "Booked manually" : "Printed"} ${at(r.ready_at)}`} />
    {cam && <Camera title="Scan the order barcode" line="It is on the label printed from the booking app. For manually booked orders, tap the order or type its ID." paused={busy || !!pop} onCode={open} onClose={() => setCam(false)} />}{pop && <ScanPopup s={pop} close={() => setPop(null)} />}</>;
}
function Items({ order, onScan }: { order: PickOrder; onScan?: (i: PickItem) => void }) {
  const turn = sampleTurn(order);
  return <section className="goods" aria-label="Products"><ul>{order.items.map((i) => <li key={i.id} className={i.sku ? colour(i) : "none"}>
    {/* eslint-disable-next-line @next/next/no-img-element */}
    {i.image ? <img src={i.image} alt="" loading="lazy" /> : null}<div><strong>{i.name}</strong><small>{i.sku === ANY ? (turn || !onScan ? "Any product" : "Any product, after the others are picked") : i.sku || "No SKU"}</small></div>
    <span className="qty" aria-label={`${i.scanned} of ${i.needed} scanned`}>{i.scanned}/{i.needed}</span>
    {i.sku && i.scanned >= i.needed ? <span className="mark" title="Picked">{TICK}</span> : onScan && i.sku ? <button className="btn cambtn" disabled={i.sku === ANY && !turn} aria-label={`Scan ${i.name}`} onClick={() => onScan(i)}><CameraIcon /></button> : null}</li>)}</ul></section>;
}

function Picking({ order, setOrder, denied, setDenied, done }: { order: PickOrder; setOrder: (o: PickOrder) => void; denied: boolean; setDenied: (v: boolean) => void; done: (n: Notice) => void }) {
  // cam: the product whose camera button was pressed, or "all" to keep scanning until everything is picked
  const [cam, setCam] = useState(""), [pop, setPop] = useState<Shown | null>(null), [bad, setBad] = useState<Notice>(null), [ask, askBox] = useAsk(), { busy, run } = useBusy();
  const ready = picked(order), more = left(order), total = order.items.reduce((n, i) => n + i.needed, 0), noSku = order.items.filter((i) => !i.sku), space = order.allowed - order.samples.length, one = order.items.find((i) => i.id === cam);
  const fresh = async () => { try { const r = await api<{ order: PickOrder; denied: boolean }>({ action: "pick_open", no: order.no }); setOrder(r.order); setDenied(r.denied); } catch { /* the message is already on the screen */ } };
  const scan = (code: string) => { if (pop && !pop.good) return; void run(async () => {
    setBad(null);
    try {
      const sample = ready && space > 0, r = await sendScan({ action: sample ? "pick_sample" : "pick_scan", id: order.id, code }), o = r.order;
      if (o) setOrder(o);
      const i = o?.items.find((x) => x.id === r.line);
      if (r.result === "matched" && i && o) { setPop({ good: true, title: i.scanned >= i.needed ? (i.sku === ANY ? "Sample added" : "Picked") : `${i.scanned} of ${i.needed} picked`, name: i.name, code: i.sku === ANY ? code : i.sku, text: i.scanned < i.needed ? `Scan ${i.needed - i.scanned} more` : undefined }); if (picked(o) || (cam !== "all" && i.scanned >= i.needed)) setCam(""); }
      else if (r.result === "sample" && o) { setPop({ good: true, title: "Sample added", name: r.name, code, text: `${o.samples.length} of ${o.allowed} samples` }); if (o.samples.length >= o.allowed) setCam(""); }
      else setPop({ good: false, code, name: r.name, ...(r.result === "too_many" ? { title: "Already picked", text: `This order needs only ${i?.needed}. Take the extra pack out.` } : r.result === "not_required" ? noSku.length ? { title: "Could not check this pack", text: "Some products in this order have no SKU here yet, so this pack may still be correct. Don't take it out. Tell the admin." } : { title: "Not required", text: "This is not in the order. Please take it out." }
        : r.result === "order_barcode" ? { title: "This is the order barcode", text: "Scan the barcode on the sample pack." } : r.result === "samples_full" ? { title: "No more samples", text: `This order gets only ${order.allowed}.` } : r.result === "not_ready" ? { title: "Scan the products first", text: "Samples come after every product is picked." } : { title: "Order already moved", text: "Someone else finished picking this order." }) });
    } catch (e) { setPop({ good: false, title: "Not counted", text: errorText(e) }); await fresh(); }
  }); };
  useHandScanner(scan);
  const finish = async () => {
    if (space > 0 && !(await ask({ title: order.samples.length ? `Only ${order.samples.length} of ${order.allowed} samples added` : "No sample added", text: `This order can get ${many(order.allowed, "sample")}. Finish picking anyway?`, buttons: [["", "Go back"], ["yes", "Finish picking"]] }))) return;
    await run(async () => { try { await api({ action: "pick_finish", id: order.id }); done({ text: `Order ${order.no} is picked and moved to Packing.` }); } catch (e) { setBad({ text: errorText(e), kind: "bad" }); toTop(); await fresh(); } });
  };
  const restart = async () => { if (await ask({ title: "Start this order again?", text: "All scans of this order go back to zero.", buttons: [["", "Cancel"], ["yes", "Start again"]] })) await run(async () => { try { await api({ action: "pick_restart", id: order.id }); await fresh(); } catch (e) { setBad({ text: errorText(e), kind: "bad" }); } }); };
  const drop = (id: string) => run(async () => { try { setOrder((await api<{ order: PickOrder }>({ action: "pick_sample_remove", id: order.id, sample: id })).order); } catch (e) { setBad({ text: errorText(e), kind: "bad" }); } });
  return <><div className="row between"><div><h1>Order {order.no}</h1><p className="soft" role="status">{total - more} of {many(total, "pack")} picked. Order value ₹{order.total.toLocaleString("en-IN")}</p></div><button className="btn" onClick={() => done(null)}>Back to orders</button></div>
    <Msg n={bad} close={() => setBad(null)} />
    {denied && <div className="msg bad" role="alert"><div>Shopify is not letting this app read your products, so the SKUs here may be old or missing. The admin must add the read_products permission to the Shopify app, release it and approve it in the store.</div><button className="btn" disabled={busy} onClick={() => run(fresh)}>Check again</button></div>}
    {!denied && noSku.length > 0 && <div className="msg bad" role="alert"><div>{many(noSku.length, "product")} can&apos;t be scanned, because the SKU is missing in Shopify. Add it there, then press Check again.</div><button className="btn" disabled={busy} onClick={() => run(fresh)}>Check again</button></div>}
    <Items order={order} onScan={(i) => setCam(i.id)} />
    {order.allowed > 0 && <section className="goods" aria-label="Samples"><div><h2>Samples: {order.samples.length} of {order.allowed}</h2><p className="soft">{ready ? "Scan any product as the sample." : "Scan all the products first."}</p></div>
      <ul>{order.samples.map((s) => <li key={s.id} className="full"><div><strong>{s.name || "Sample"}</strong><small>{s.code}</small></div><button className="link" disabled={busy} aria-label={`Remove sample ${s.name || s.code}`} onClick={() => drop(s.id)}>Remove</button><span className="mark">{TICK}</span></li>)}
        {Array.from({ length: Math.max(0, space) }, (_, k) => <li key={k} className={ready ? "" : "wait"}><div><strong>Sample {order.samples.length + k + 1}</strong><small>Any product</small></div><button className="btn cambtn" disabled={!ready} aria-label={`Scan sample ${order.samples.length + k + 1}`} onClick={() => setCam("sample")}><CameraIcon /></button></li>)}</ul></section>}
    {(!ready || space > 0) && <TypeCode label={ready ? "Or type the sample SKU" : "Or type the SKU"} busy={busy} onCode={scan} />}
    {(total > more || order.samples.length > 0) && <button className="link" disabled={busy} onClick={restart}>Start this order again</button>}
    <div className="foot"><strong>{!ready ? (more ? `${many(more, "pack")} left` : "SKU missing") : space > 0 ? `${many(space, "sample")} can be added` : "Everything is picked"}</strong><div className="row">{(more > 0 || (ready && space > 0)) && <button className="btn" onClick={() => setCam("all")}><CameraIcon />{ready ? "Scan sample" : "Scan"}</button>}<button className="btn main" disabled={!ready || busy} onClick={finish}>Finish picking</button></div></div>
    {cam && <Camera title={ready ? "Scan a sample" : one ? one.name : "Scan the products"} line={ready ? `${order.samples.length} of ${order.allowed} samples` : one ? `${one.sku === ANY ? "Any product" : one.sku}. ${one.scanned} of ${one.needed} picked` : `${total - more} of ${total} picked`} paused={busy || !!pop} onCode={scan} onClose={() => setCam("")} />}
    {pop && <ScanPopup s={pop} close={() => setPop(null)} />}{askBox}</>;
}
