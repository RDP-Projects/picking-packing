// The app's server. The browser never sees the Supabase secret key or the Shopify keys.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { fingerprint, openOrders, ordersById, ordersByNumber, Problem } from "@/lib/shopify";
import { pickActions } from "@/lib/picking-server";
import { csvRows, readPins } from "@/lib/pins";
import { abroad, couriersAllowed, FETCH_FUL, FETCH_PAY, FIRST_DAY, FUL, HAND_SERVICES, manualReason, MAX_FILE, PAY, plain, problems, type Address, type Courier, type Found, type Label, type Order, type Skipped, WORLD } from "@/lib/orders";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

let client: SupabaseClient | null = null;
function db() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Problem("The Supabase values are missing in Vercel. Add them and redeploy.", 500);
  return (client ??= createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }));
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
type Me = { id: string; role: string };

async function activeCouriers(): Promise<Courier[]> {
  const { data, error } = await db().from("couriers").select("id,name").eq("active", true).order("id");
  if (error) throw error;
  return data as Courier[];
}
// ---- Courier for a pin code (paid orders only) ----
// The first choice in the pin code list. A pin code that is not in the list gets no courier, and the user chooses it.
async function couriersFor(pins: string[]) {
  const out: Record<string, number> = {};
  for (let i = 0; i < pins.length; i += 200) {
    const { data, error } = await db().from("pincodes").select("pin, choices, no_service").in("pin", pins.slice(i, i + 200));
    if (noTable(error)) return out;
    if (error) throw error;
    for (const p of data as Any[]) if (!p.no_service && p.choices[0]) out[p.pin] = p.choices[0];
  }
  return out;
}

// The first time, the list is empty, so the sheet is read by itself. Gives back a message for the user when that did not work.
async function fillPins() {
  const { data, error } = await db().from("pincodes").select("pin").limit(1);
  if (noTable(error)) return NEED6;
  if (error) throw error;
  if (data.length) return "";
  try {
    const { data: s } = await db().from("settings").select("key, value");
    const link = (s as Any[] | null)?.find((x) => x.key === "pincode_sheet")?.value;
    if (!link) throw new Problem("No sheet link is saved.");
    await savePins(await sheetRows(link), link);
    return "";
  } catch (e) { return `The pin code list is empty, so no courier was filled in. ${readable(e).error} An admin can load it on the Pin codes page.`; }
}

type Seen = Record<string, { by: string; at: string }>;
type Hand = Record<string, { by: string; at: string; service: string }>;
async function printedBefore(ids: string[], me: Me) {
  const out: Seen = {};
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await db().from("printed_orders").select("shopify_order_id, print_batches(created_at, staff(name))").eq("is_reprint", false).in("shopify_order_id", ids.slice(i, i + 100));
    if (error) throw error;
    for (const r of data as Any[]) out[r.shopify_order_id] = { by: me.role === "admin" ? r.print_batches.staff.name : "", at: r.print_batches.created_at };
  }
  return out;
}
// Orders marked as booked by hand. Works as an empty list until 4-manual-bookings.sql is run.
const noTable = (e: { code?: string } | null) => e?.code === "42P01" || e?.code === "PGRST205";
const noColumn = (e: { code?: string } | null) => e?.code === "42703" || e?.code === "PGRST204";
async function bookedByHand(ids: string[], me: Me) {
  const out: Hand = {};
  for (let i = 0; i < ids.length; i += 100) {
    const read = (cols: string) => db().from("manual_bookings").select(cols).in("shopify_order_id", ids.slice(i, i + 100));
    let { data, error } = await read("shopify_order_id, created_at, service, staff(name)");
    if (noColumn(error)) ({ data, error } = await read("shopify_order_id, created_at, staff(name)"));   // until 6-pin-codes.sql is run
    if (noTable(error)) return out;
    if (error) throw error;
    for (const r of data as Any[]) out[r.shopify_order_id] = { by: me.role === "admin" ? r.staff.name : "", at: r.created_at, service: r.service ?? "" };
  }
  return out;
}
async function present(orders: Order[], printed: Seen, booked: Hand, step: (n: number) => void): Promise<Found[]> {
  step(3);
  const all = await activeCouriers(), on = new Set(couriersAllowed("paid", all).map((c) => c.id)), map = await couriersFor([...new Set(orders.filter((o) => o.pay === "paid").map((o) => o.address.zip))]);
  step(4);
  return orders.map((o) => {
    const { id, no, pay, ful, due, created, address } = o, manual = manualReason(o), first = pay === "paid" ? map[address.zip] : couriersAllowed(pay, all)[0]?.id;
    return { id, no, pay, ful, due, created, address, manual, courier_id: !manual && !printed[id] && first && (pay !== "paid" || on.has(first)) ? first : null, printed: printed[id] ?? null, booked: booked[id] ?? null, seen: fingerprint(o) };
  });
}

type Step = (step: number, count?: number) => void;
const strings = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);

const day = (v: unknown) => { const s = String(v ?? ""); if (s && (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(Date.parse(s)))) throw new Problem("Choose a correct date."); return s; };
async function start(b: Any, step: Step, me: Me) {
  const asked = day(b.from), from = asked > FIRST_DAY ? asked : FIRST_DAY, to = day(b.to);
  if (to && from > to) throw new Problem(asked > to ? "The From date must not be after the To date." : "Choose dates from 1 December 2026 onwards.");
  const pay = FETCH_PAY.filter((x) => strings(b.pay).includes(x)) as string[], ful = FETCH_FUL.filter((x) => strings(b.ful).includes(x)) as string[];
  step(0);
  const { orders: all, dropped } = await openOrders((n) => step(0, n), from, to);
  step(1);
  const match = all.filter((o) => pay.includes(o.pay) && ful.includes(o.ful));
  step(2);
  const printed = await printedBefore(match.map((o) => o.id), me);
  const note = await fillPins(), booked = await bookedByHand(match.map((o) => o.id), me), left = match.filter((o) => !printed[o.id] && !booked[o.id]);
  // Every order Shopify gave that is not on the screen, with the reason, so the two counts can be compared.
  const why = new Map<string, string[]>(), out = (reason: string, no: string) => why.set(reason, [...(why.get(reason) ?? []), no]);
  for (const o of all) {
    if (!pay.includes(o.pay)) out(PAY[o.pay], o.no);
    else if (!ful.includes(o.ful)) out(`${FUL[o.ful]} in Shopify`, o.no);
    else if (printed[o.id]) out("Label already printed", o.no);
    else if (booked[o.id]) out("Already booked manually", o.no);
  }
  for (const d of dropped) out(d.why, d.no);
  return { orders: await present(left, {}, {}, step), total: all.length + dropped.length, left: [...why].map(([w, nos]) => ({ why: w, nos })), note, missing: [], refused: [] };
}
async function find(b: Any, step: Step, me: Me) {
  const ids = [...new Set(strings(b.ids).map((x) => x.trim().replace(/^#/, "")).filter(Boolean))];
  if (!ids.length) throw new Problem("Enter at least one order ID.");
  if (ids.length > MAX_FILE) throw new Problem(`Only ${MAX_FILE} order IDs are allowed at a time.`);
  const odd = ids.filter((x) => !/^[\w-]{1,30}$/.test(x));
  if (odd.length) throw new Problem("These are not order IDs: " + odd.slice(0, 5).join(", ").slice(0, 100));
  step(0);
  const f = await ordersByNumber(ids);
  step(1); step(2);
  const all = f.orders.map((o) => o.id), note = await fillPins();
  return { orders: await present(f.orders, await printedBefore(all, me), await bookedByHand(all, me), step), note, missing: f.missing, refused: f.refused };
}
// Checks the chosen orders against Shopify again, just before labels are made or printed.
async function check(b: Any) {
  const asked = new Map<string, Any>((Array.isArray(b.orders) ? b.orders : []).map((o: Any) => [String(o.id), o]));
  if (!asked.size) throw new Problem("Select at least one order.");
  if (asked.size > 500) throw new Problem("Print at most 500 labels at a time.");
  const live = await ordersById([...asked.keys()]), couriers = await activeCouriers();
  const ready: (Order & Label & { override: boolean })[] = [], skipped: Skipped[] = [];
  for (const [id, r] of asked) {
    const o = live.get(id);
    if (!o) { skipped.push({ no: plain(r.no).slice(0, 30), why: "Now cancelled or refunded in Shopify" }); continue; }
    if (fingerprint(o) !== r.seen) { skipped.push({ no: o.no, why: "Changed in Shopify after you loaded it. Start booking again" }); continue; }
    const address = Object.fromEntries(Object.keys(o.address).map((k) => [k, plain(r.address?.[k]).slice(0, 200)])) as Address;
    const hand = manualReason(o) || manualReason({ pay: o.pay, address });
    if (hand) { skipped.push({ no: o.no, why: `Book manually. ${hand}` }); continue; }
    const courier_id = couriersAllowed(o.pay, couriers).find((c) => c.id === Number(r.courier_id))?.id ?? null, bad = problems(address, courier_id);
    if (bad.length || !courier_id) skipped.push({ no: o.no, why: bad.join(". ") });
    else ready.push({ id: o.id, no: o.no, pay: o.pay, ful: o.ful, due: o.due, created: o.created, address, courier_id, override: r.override === true });
  }
  return { ready, skipped };
}
const label = ({ id, no, courier_id, address }: Label): Label => ({ id, no, courier_id, address });

const actions: Record<string, (b: Any, me: Me) => Promise<unknown>> = {
  async approve(b, me) {
    const { ready, skipped } = await check(b), done = await printedBefore(ready.map((o) => o.id), me);
    const ok = ready.filter((o) => !done[o.id]);
    for (const o of ready) if (!ok.includes(o)) skipped.push({ no: o.no, why: "Already printed" + (done[o.id].by && ` by ${done[o.id].by}`), gone: o.id });
    return { labels: ok.map(label), skipped };
  },
  async print(b, me) {
    const { ready, skipped } = await check(b);
    if (!ready.length) return { labels: [], skipped };
    const { data, error } = await db().rpc("save_print", { p_staff: me.id, p_orders: ready });
    if (error) throw error;
    for (const o of ready) if (data.already_printed.includes(o.id)) skipped.push({ no: o.no, why: "Already printed", gone: o.id });
    return { labels: ready.filter((o) => data.printed.includes(o.id)).map(label), skipped };
  },
  // Printed orders whose ID contains what was searched, so the Booking page can show that they are done: { q }
  async printed(b, me) {
    const words = String(b.q ?? "").split(",").map((w) => w.replace(/[^A-Za-z0-9-]/g, "").slice(0, 30)).filter((w) => w.length >= 3).slice(0, 10);
    if (!words.length) return { orders: [] };
    const { data, error } = await db().from("printed_orders").select("shopify_order_id, order_no, courier_id, payment, order_status, address, print_batches(created_at, staff(name))").eq("is_reprint", false).or(words.map((w) => `order_no.ilike.%${w}%`).join(",")).order("id", { ascending: false }).limit(20);
    if (error) throw error;
    const none: Address = { name: "", address1: "", address2: "", city: "", state: "", zip: "", country: "", phone: "" };
    return { orders: (data as Any[]).map((r): Found => ({ id: r.shopify_order_id, no: r.order_no, pay: r.payment, ful: r.order_status, due: 0, created: "", address: { ...none, ...r.address }, courier_id: r.courier_id, manual: "", booked: null, seen: "", printed: { by: me.role === "admin" ? r.print_batches.staff.name : "", at: r.print_batches.created_at } })) };
  },
  // Remembers orders that were booked by hand: { ids, service }. Parcels outside India are always World First.
  async mark_manual(b, me) {
    const ids = strings(b.ids).slice(0, 500);
    if (!ids.length) throw new Problem("Select at least one order.");
    const live = [...(await ordersById(ids)).values()].filter((o) => manualReason(o)), service = HAND_SERVICES.find((s) => s === b.service);
    if (!service && live.some((o) => !abroad(o.address))) throw new Problem("Choose the service you booked with.");
    const used = (o: Order) => (abroad(o.address) ? WORLD : service!);
    const { error } = await db().from("manual_bookings").upsert(live.map((o) => ({ shopify_order_id: o.id, order_no: o.no, staff_id: me.id, service: used(o) })), { onConflict: "shopify_order_id", ignoreDuplicates: true });
    if (noTable(error) || noColumn(error)) throw new Problem("Run 6-pin-codes.sql in Supabase first, then try again.");
    if (error) throw error;
    return { done: live.map((o) => ({ id: o.id, service: used(o) })) };
  },
  async undo_manual(b, me) {
    let q = db().from("manual_bookings").delete().eq("shopify_order_id", String(b.id));
    if (me.role !== "admin") q = q.eq("staff_id", me.id);
    const { data, error } = await q.select("shopify_order_id");
    if (error) throw error;
    if (!data.length) throw new Problem("Only the person who marked it, or an admin, can undo this.", 403);
    return { ok: true };
  },
  // Prints a saved label again: { id } is the row in printed_orders. With { look: true } it only shows the label.
  async reprint(b, me) {
    const { data: p, error } = await db().from("printed_orders").select("*, print_batches(staff_id)").eq("id", Number(b.id) || 0).maybeSingle();
    if (error) throw error;
    if (!p || (me.role !== "admin" && (p as Any).print_batches.staff_id !== me.id)) throw new Problem("That label was not found.", 404);
    if (!p.address) p.address = (await ordersById([p.shopify_order_id])).get(p.shopify_order_id)?.address;   // cleared after 30 days, so read it from Shopify
    if (!p.address) throw new Problem("This order is cancelled or refunded in Shopify, so it can't be printed again.");
    const o = { id: p.shopify_order_id, no: p.order_no, pay: p.payment, ful: p.order_status, courier_id: p.courier_id, address: p.address, reprint: true, override: p.is_override === true };
    if (b.look === true) return { labels: [label(o)], skipped: [] };
    const { error: e2 } = await db().rpc("save_print", { p_staff: me.id, p_orders: [o] });
    if (e2) throw e2;
    return { labels: [label(o)], skipped: [] };
  },
};
Object.assign(actions, pickActions(db));   // picking and packing
const NEED6 = "Run 6-pin-codes.sql in Supabase first, then try again.";
async function sheetRows(link: string) {
  const id = link.match(/^https:\/\/docs\.google\.com\/spreadsheets\/d\/([\w-]{20,100})/)?.[1], gid = link.match(/[?#&]gid=(\d+)/)?.[1] ?? "0";
  if (!id) throw new Problem("Paste the full Google Sheet link. It starts with https://docs.google.com/spreadsheets/d/");
  for (const path of [`export?format=csv&gid=${gid}`, `gviz/tq?tqx=out:csv&headers=1&gid=${gid}`]) {
    const r = await fetch(`https://docs.google.com/spreadsheets/d/${id}/${path}`, { cache: "no-store" }).catch(() => null);
    if (r?.ok && (r.headers.get("content-type") ?? "").includes("text/csv")) return csvRows(await r.text());
  }
  throw new Problem("The sheet could not be opened. Share it as \"Anyone with the link: Viewer\", or upload it as an Excel file.");
}
async function savePins(rows: unknown[][], link: string) {
  const read = readPins(rows, await activeCouriers());
  if (!read) throw new Problem("The first row must have a Pincode column and a 1st Choice column. Open the correct tab in the sheet, then copy its link.");
  if (!read.pins.length) throw new Problem("No correct pin codes were found, so the old list was kept.");
  const { error } = await db().rpc("save_pincodes", { p_pins: read.pins, p_sheet: link });
  if (error?.code === "PGRST202") throw new Problem(NEED6);
  if (error) throw error;
  return read.report;
}
const adminActions: typeof actions = {
  async pins_info() {
    const { count, error } = await db().from("pincodes").select("pin", { count: "exact", head: true });
    const { data, error: e2 } = await db().from("settings").select("key, value, updated_at");
    if (noTable(e2)) throw new Problem(NEED6);
    if (error || e2) throw error ?? e2;
    const get = (k: string) => (data as Any[]).find((x) => x.key === k);
    return { count: count ?? 0, at: get("pincodes_saved")?.updated_at ?? null, sheet: get("pincode_sheet")?.value ?? "" };
  },
  // Reads the Google Sheet ({ link }) or an uploaded file ({ rows }) and replaces the saved list.
  async pins_save(b) {
    const link = Array.isArray(b.rows) ? "" : String(b.link ?? "").trim(), rows = Array.isArray(b.rows) ? (b.rows as unknown[]).filter(Array.isArray) as unknown[][] : await sheetRows(link);
    return { report: await savePins(rows, link) };
  },
  async pin_check(b) {
    const { data, error } = await db().from("pincodes").select("pin, choices, no_service").eq("pin", String(b.pin)).maybeSingle();
    if (noTable(error)) throw new Problem(NEED6);
    if (error) throw error;
    return { row: data };
  },
  async users() {
    const { data, error } = await db().from("staff").select("id,name,email,role,active").order("name");
    if (error) throw error;
    const { data: a, error: e2 } = await db().auth.admin.listUsers({ perPage: 1000 });
    if (e2) throw e2;
    const seen = new Set(a.users.filter((u) => u.last_sign_in_at).map((u) => u.id));
    return { users: data.map((u: Any) => ({ ...u, waiting: !seen.has(u.id) })) };
  },
  async create_user(b) {
    const name = plain(b.name), email = String(b.email ?? "").trim().toLowerCase();
    if (!name || name.length > 80 || !/^\S+@\S+\.\S+$/.test(email)) throw new Problem("Enter a name and a correct email.");
    const { data, error } = await db().auth.admin.generateLink({ type: "invite", email });
    if (error) throw new Problem(/already/i.test(error.message) ? "This email already has a login." : error.message);
    const { error: e2 } = await db().from("staff").insert({ id: data.user.id, name, email, role: b.role === "admin" ? "admin" : "staff" });
    if (e2) { await db().auth.admin.deleteUser(data.user.id); throw e2; }
    return { token: data.properties.hashed_token, type: "invite" };
  },
  async password_link(b) {
    const { data: u } = await db().from("staff").select("email").eq("id", String(b.id)).maybeSingle();
    if (!u) throw new Problem("That user was not found.", 404);
    const { data, error } = await db().auth.admin.generateLink({ type: "recovery", email: u.email });
    if (error) throw new Problem(error.message);
    return { token: data.properties.hashed_token, type: "recovery" };
  },
  async set_active(b, me) {
    if (b.id === me.id) throw new Problem("You can't switch off your own login.");
    const { error } = await db().from("staff").update({ active: b.active === true }).eq("id", String(b.id));
    if (error) throw error;
    return { ok: true };
  },
};
const readable = (e: unknown) => {
  if (e instanceof Problem) return { error: e.message, status: e.status };
  console.error(e);
  return { error: "Something went wrong. Please try again.", status: 500 };
};

export async function POST(req: Request) {
  try {
    const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer /, "");
    const { data } = jwt ? await db().auth.getUser(jwt) : { data: null };
    if (!data?.user) throw new Problem("Please log in again.", 401);
    const { data: me, error } = await db().from("staff").select("id, role").eq("id", data.user.id).eq("active", true).maybeSingle();
    if (error) throw error;
    if (!me) throw new Problem("This login is switched off.", 403);
    const b: Any = await req.json().catch(() => ({})), name = String(b?.action);
    if (name === "start" || name === "find") {
      const enc = new TextEncoder();
      return new Response(new ReadableStream({
        async start(c) {
          const send = (x: object) => { try { c.enqueue(enc.encode(JSON.stringify(x) + "\n")); } catch { /* the user left the page */ } };
          try { send({ result: await (name === "start" ? start : find)(b, (step, count) => send({ step, count }), me as Me) }); }
          catch (e) { send({ error: readable(e).error }); }
          try { c.close(); } catch { /* already closed */ }
        },
      }), { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store, no-transform" } });
    }
    if (Object.hasOwn(actions, name)) return Response.json(await actions[name](b, me as Me));
    if (Object.hasOwn(adminActions, name)) {
      if (me.role !== "admin") throw new Problem("Only an admin can do this.", 403);
      return Response.json(await adminActions[name](b, me as Me));
    }
    throw new Problem("Unknown action.");
  } catch (e) { const { error, status } = readable(e); return Response.json({ error }, { status }); }
}
