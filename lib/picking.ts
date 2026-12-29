// Picking and packing. Shared by the browser and the server.

// How many samples an order may get: the order value it starts from, in rupees, and the number of samples. The first line that fits is used.
export const SAMPLE_RULES: { from: number; samples: number }[] = [
  { from: 1000, samples: 3 },
  { from: 800, samples: 2 },
  { from: 400, samples: 1 },
];
export const samplesFor = (total: number) => SAMPLE_RULES.find((r) => total >= r.from)?.samples ?? 0;

// A free sample that Shopify adds to the order as a product, such as "Free Best Selling Podi Sample". For now any barcode can be scanned for it,
// but only after the other products are done, so a wrong pack is never taken for the sample. Its SKU is saved as ANY.
export const ANY = "*";
export const isFreeSample = (name: string) => /\bfree\b.*\bsample\b/i.test(name);
export const sampleTurn = (o: PickOrder) => o.items.every((i) => i.sku === ANY || (i.sku && i.scanned >= i.needed));

export type PickItem = { id: string; name: string; sku: string; image: string; needed: number; scanned: number };
export type PickOrder = { id: string; no: string; state: "picking" | "packing" | "fulfilment"; total: number; allowed: number; items: PickItem[]; samples: { id: string; code: string; name: string }[] };
export type PickRow = { id: string; no: string; courier: string; ready_at: string; by_hand: boolean; state: "to_pick" | PickOrder["state"]; picked_at: string | null; packed_at: string | null; picked_by: string; packed_by: string; needed: number; scanned: number; samples: number };
export type PickLists = { rows: PickRow[]; left: { no: string; why: string }[]; note: string };
export type ScanResult = { result: "matched" | "too_many" | "not_required" | "sample" | "order_barcode" | "samples_full" | "not_ready" | "closed"; line?: string; name?: string; order?: PickOrder };
export const left = (o: PickOrder) => o.items.reduce((n, i) => n + i.needed - i.scanned, 0);
export const picked = (o: PickOrder) => o.items.length > 0 && !left(o) && o.items.every((i) => i.sku);
