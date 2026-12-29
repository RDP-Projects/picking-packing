// Talks to Shopify. It only reads orders and never changes anything there. Runs on the server only.
import { plain } from "./text";
import { ANY, isFreeSample } from "./picking";

const VERSION = "2026-10";
export class Problem extends Error { constructor(message: string, public status = 400) { super(message); } }
class Denied extends Problem {}                      // the app has no permission for something it asked for

const store = () => {
  const s = (process.env.SHOPIFY_STORE ?? "").trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "").toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(s)) throw new Problem("SHOPIFY_STORE in Vercel must look like yourstore.myshopify.com.", 500);
  return s;
};
let token = { value: "", until: 0 };
async function getToken(fresh: boolean) {
  if (!fresh && token.until > Date.now()) return token.value;
  const r = await fetch(`https://${store()}/admin/oauth/access_token`, { method: "POST", cache: "no-store",
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: process.env.SHOPIFY_CLIENT_ID ?? "", client_secret: process.env.SHOPIFY_CLIENT_SECRET ?? "" }) });
  if (!r.ok) throw new Problem("Shopify refused the sign-in. Check the three SHOPIFY values in Vercel, and that the app is installed on your store.", 502);
  const j = await r.json();
  token = { value: j.access_token, until: Date.now() + ((j.expires_in ?? 86399) - 300) * 1000 };
  return token.value;
}
const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function gql(query: string, variables: Record<string, unknown>): Promise<any> {
  let renewed = false, fresh = false;
  for (let i = 0; i < 6; i++) {
    const t = await getToken(fresh); fresh = false;
    const r = await fetch(`https://${store()}/admin/api/${VERSION}/graphql.json`, { method: "POST", cache: "no-store",
      headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": t }, body: JSON.stringify({ query, variables }) });
    if (r.status === 401 && !renewed) { renewed = fresh = true; continue; }
    if (r.status === 429 || r.status >= 500) { await wait(400 * 2 ** i); continue; }
    if (!r.ok) throw new Problem(`Shopify refused the request (${r.status}). Check that the app has the read_orders scope.`, 502);
    const j = await r.json();
    if (j.errors) {
      if (Array.isArray(j.errors) && j.errors.some((e: { extensions?: { code?: string } }) => e.extensions?.code === "THROTTLED")) { await wait(2000); continue; }
      if (Array.isArray(j.errors) && j.errors.some((e: { extensions?: { code?: string } }) => e.extensions?.code === "ACCESS_DENIED")) throw new Denied("Shopify said: " + String(j.errors[0]?.message).slice(0, 300), 502);
      throw new Problem("Shopify said: " + String(j.errors[0]?.message ?? j.errors).slice(0, 300), 502);
    }
    return j.data;
  }
  throw new Problem("Shopify is busy. Please try again in a minute.", 502);
}

// ---- Picking ----
// SKUs are read from the product as it is now, because an order keeps the SKU it had on the day it was placed. That needs the read_products scope.
// Without the scope, "full" fails and the SKU saved in the order is used instead.
let renewed = 0;
async function full<T>(ask: () => Promise<T>): Promise<T | null> {
  try { return await ask(); } catch (e) {
    if (!(e instanceof Denied)) throw e;
    if (Date.now() - renewed < 2e4) return null;
    renewed = Date.now(); token.until = 0;            // the scope may have been added after this token was made
    try { return await ask(); } catch (e2) { if (e2 instanceof Denied) return null; throw e2; }
  }
}
export type Live = "open" | "cancelled" | "fulfilled";
const liveState = (n: { cancelledAt: string | null; displayFinancialStatus: string; displayFulfillmentStatus: string } | null | undefined): Live =>
  !n || n.cancelledAt || ["REFUNDED", "VOIDED"].includes(n.displayFinancialStatus) || n.displayFulfillmentStatus === "RESTOCKED" ? "cancelled" : n.displayFulfillmentStatus === "FULFILLED" ? "fulfilled" : "open";
const STATE = "id cancelledAt displayFinancialStatus displayFulfillmentStatus";
export async function orderStates(ids: string[]) {
  const out = new Map<string, Live>();
  for (let i = 0; i < ids.length; i += 250) {
    const part = ids.slice(i, i + 250), d = await gql(`query($i:[ID!]!){nodes(ids:$i){... on Order{${STATE}}}}`, { i: part });
    part.forEach((id, k) => out.set(id, liveState(d.nodes[k])));
  }
  return out;
}
export async function orderToPick(id: string) {
  const read = (more: string) => gql(`query($id:ID!){order(id:$id){${STATE} currentTotalPriceSet{shopMoney{amount}} lineItems(first:250){pageInfo{hasNextPage} nodes{id name sku currentQuantity unfulfilledQuantity requiresShipping isGiftCard ${more}}}}}`, { id });
  const all = await full(() => read("variant{sku} image{url(transform:{maxWidth:160,maxHeight:160})}")), o = (all ?? (await read(""))).order;
  if (o?.lineItems.pageInfo.hasNextPage) throw new Problem("This order has more than 250 products, so it can't be picked here.");
  const part = o?.displayFulfillmentStatus === "PARTIALLY_FULFILLED", items = [];
  for (const l of o?.lineItems.nodes ?? []) {
    const needed = part ? Math.min(l.unfulfilledQuantity, l.currentQuantity) : l.currentQuantity;   // removed and already sent products are not picked
    if (needed < 1 || l.isGiftCard || (!l.requiresShipping && /^tip$/i.test(l.name))) continue;
    items.push({ id: l.id as string, name: plain(l.name), sku: isFreeSample(l.name) ? ANY : plain(l.variant ? l.variant.sku : l.sku), image: String(l.image?.url ?? ""), needed: needed as number });
  }
  return { state: liveState(o), total: Number(o?.currentTotalPriceSet.shopMoney.amount ?? 0), items, denied: !all };   // denied: read_products is missing, so these are the old SKUs
}
// The product with this SKU, or null when Shopify has none. The name is empty when the app may not read products.
export async function productBySku(sku: string): Promise<{ name: string } | null> {
  if (!/^[\w.\/-]+$/.test(sku)) return null;
  const d = await full(() => gql("query($q:String){productVariants(first:10,query:$q){nodes{sku title product{title}}}}", { q: `sku:"${sku}"` }));
  if (!d) return { name: "" };
  const v = d.productVariants.nodes.find((n: { sku: string | null }) => (n.sku ?? "").trim().toUpperCase() === sku.toUpperCase());
  return v ? { name: plain(v.product.title + (v.title === "Default Title" ? "" : ` - ${v.title}`)) } : null;
}
