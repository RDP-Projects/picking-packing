// The server side of picking and packing. The rules (never count too many, never finish early) are kept by the database: supabase/7-picking.sql.
import type { SupabaseClient } from "@supabase/supabase-js";
import { orderStates, orderToPick, productBySku, Problem } from "./shopify";
import { picked, samplesFor, type PickLists, type PickOrder, type PickRow, type ScanResult } from "./picking";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
type Me = { id: string; role: string };
const uuid = (v: unknown) => { const s = String(v ?? ""); if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(s)) throw new Problem("Please scan again."); return s; };
const codeOf = (v: unknown) => { const s = String(v ?? "").replace(/[^\x20-\x7e]/g, "").trim(); if (!s || s.length > 80) throw new Problem("That barcode could not be read. Scan again."); return s; };

export function pickActions(db: () => SupabaseClient): Record<string, (b: Any, me: Me) => Promise<unknown>> {
  async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    const { data, error } = await db().rpc(name, args);
    if (error?.code === "PGRST202" || error?.code === "42883") throw new Problem("Run 7-picking.sql in Supabase first, then refresh this page.");
    if (error) throw error;
    return data as T;
  }
  const load = async (id: unknown) => { const o = await rpc<PickOrder | null>("pick_get", { p_order: String(id ?? "") }); if (!o) throw new Problem("That order was not found. Scan the order barcode again.", 404); return o; };
  return {
    async pick_lists(_b, me): Promise<PickLists> {
      let rows = await rpc<PickRow[]>("pick_lists"), note = "";
      const gone: PickLists["left"] = [];
      try {
        const live = await orderStates(rows.filter((r) => r.state !== "fulfilment").map((r) => r.id));
        rows = rows.filter((r) => {
          const s = live.get(r.id), why = s === "cancelled" ? "Cancelled or refunded in Shopify" : s === "fulfilled" && (r.state === "to_pick" || r.state === "picking") ? "Already fulfilled in Shopify" : "";
          if (why) gone.push({ no: r.no, why });
          return !why;
        });
      } catch (e) { console.error(e); note = "Shopify could not be reached, so cancelled orders may still show in these lists."; }
      if (me.role !== "admin") rows = rows.map((r) => ({ ...r, picked_by: "", packed_by: "" }));
      return { rows, left: gone, note };
    },
    // Opens an order by the number in its barcode, with the products as they are in Shopify now.
    async pick_open(b, me) {
      const no = codeOf(b.no).replace(/^#/, "");
      const { data, error } = await db().from("printed_orders").select("shopify_order_id, order_no").eq("is_reprint", false).eq("order_no", no).limit(1);
      if (error) throw error;
      const p = data[0];
      if (!p) throw new Problem(`${no} is not a printed order. Scan the barcode on the courier label.`, 404);
      const old = await rpc<PickOrder | null>("pick_get", { p_order: p.shopify_order_id });
      if (old && old.state !== "picking") throw new Problem(old.state === "packing" ? `Order ${no} is already picked. It is in Packing.` : `Order ${no} is already packed.`);
      const { state, total, items } = await orderToPick(p.shopify_order_id);
      if (state === "cancelled") throw new Problem(`Order ${no} is cancelled or refunded in Shopify. Do not pick it.`);
      if (state === "fulfilled") throw new Problem(`Order ${no} is already fulfilled in Shopify.`);
      if (!items.length) throw new Problem(`Order ${no} has no products to pick in Shopify.`);
      const order = await rpc<PickOrder>("pick_open", { p_staff: me.id, p_order: p.shopify_order_id, p_no: p.order_no, p_total: total, p_allowed: samplesFor(total), p_items: items });
      if (order.state !== "picking") throw new Problem(`Order ${no} was just picked by someone else. It is in Packing.`);
      return { order };
    },
    async pick_get(b) { return { order: await load(b.id) }; },
    async pick_scan(b, me): Promise<ScanResult> {
      const code = codeOf(b.code), r = await rpc<ScanResult>("pick_scan", { p_staff: me.id, p_order: String(b.id), p_scan: uuid(b.scan), p_code: code });
      return { ...r, name: r.result === "not_required" ? ((await productBySku(code).catch(() => null))?.name ?? "") : r.order?.items.find((i) => i.id === r.line)?.name };
    },
    async pick_sample(b, me): Promise<ScanResult> {
      const code = codeOf(b.code), order = await load(b.id), here = order.items.find((i) => i.sku.toUpperCase() === code.toUpperCase());
      const p = here ? { name: here.name } : await productBySku(code);     // null: Shopify has no such SKU. An empty name: Shopify did not let us look.
      if (!p || code === order.no) return { result: "sample_unknown", order };
      return { ...(await rpc<ScanResult>("pick_sample", { p_staff: me.id, p_order: order.id, p_scan: uuid(b.scan), p_code: code, p_name: p.name })), name: p.name };
    },
    async pick_sample_remove(b) { return { order: await rpc<PickOrder>("pick_sample_remove", { p_order: String(b.id), p_sample: uuid(b.sample) }) }; },
    // Reads the order from Shopify once more, so a product added or an order cancelled during picking is noticed.
    async pick_finish(b, me) {
      const o = await load(b.id), { state, total, items } = await orderToPick(o.id);
      if (state === "cancelled") throw new Problem(`Order ${o.no} is cancelled or refunded in Shopify. Do not pack it.`);
      if (items.length) await rpc("pick_open", { p_staff: me.id, p_order: o.id, p_no: o.no, p_total: total, p_allowed: samplesFor(total), p_items: items });
      if (!(await rpc<boolean>("pick_finish", { p_staff: me.id, p_order: o.id }))) throw new Problem(picked(o) ? "This order changed, in Shopify or by another user. Check the list again." : "Scan every product first, then finish picking.");
      return { ok: true };
    },
    async pick_restart(b, me) {
      if (!(await rpc<boolean>("pick_restart", { p_staff: me.id, p_order: String(b.id) }))) throw new Problem("This order is already packed, so it can't be picked again.");
      return { ok: true };
    },
    async pack_finish(b, me) {
      const ids = (Array.isArray(b.ids) ? b.ids.map(String) : []).slice(0, 250) as string[];
      if (!ids.length) throw new Problem("Select at least one order.");
      const live = await orderStates(ids), ok = ids.filter((id) => live.get(id) !== "cancelled");
      return { done: await rpc<string[]>("pack_finish", { p_staff: me.id, p_orders: ok }), cancelled: ids.filter((id) => !ok.includes(id)) };
    },
  };
}
