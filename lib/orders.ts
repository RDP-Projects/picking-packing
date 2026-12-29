// Shared by the browser and the server.
import { blockedState, stateName } from "./states";

export type Address = { name: string; address1: string; address2: string; city: string; state: string; zip: string; country: string; phone: string };
export type Pay = "paid" | "partial" | "cod" | "pending";
export type Ful = "unfulfilled" | "on_hold" | "in_process" | "partly" | "scheduled" | "fulfilled";
export type Order = { id: string; no: string; pay: Pay; ful: Ful; due: number; created: string; address: Address };
export type Found = Order & { courier_id: number | null; seen: string; manual: string; booked: { by: string; at: string; service: string } | null; printed: { by: string; at: string } | null };   // by is empty for staff: only an admin sees names
export type Label = { id: string; no: string; courier_id: number; address: Address };
export type Skipped = { no: string; why: string; gone?: string };   // gone: the order ID to take off the Booking page
export type Courier = { id: number; name: string };

export const PAY: Record<Pay, string> = { paid: "Paid", partial: "Partially paid", cod: "COD", pending: "Payment pending" };
export const FUL: Record<Ful, string> = { unfulfilled: "Unfulfilled", on_hold: "On hold", in_process: "In process", partly: "Partly fulfilled", scheduled: "Scheduled", fulfilled: "Fulfilled" };
export const FIELDS: [keyof Address, string][] = [["name", "Name"], ["address1", "Address line 1"], ["address2", "Address line 2"], ["city", "City"], ["zip", "Pin code"], ["state", "State"], ["country", "Country"], ["phone", "Phone"]];
// "Choose orders" never goes further back than this day. Older orders can still be fetched by order ID.
export const FIRST_DAY = "2026-12-01";
export type LeftOut = { why: string; nos: string[] };
export const MAX_TYPED = 25, MAX_FILE = 100;

// What "Choose orders" can fetch. To bring an option back, remove the // in front of it.
export const FETCH_PAY: Pay[] = [
  "paid",
  // "partial",
  // "cod",
  // "pending",
];
export const FETCH_FUL: Ful[] = [
  "unfulfilled",
  "on_hold",
  // "in_process",
  // "partly",
  // "scheduled",
];

// Couriers switched off for booking. To bring them back, put // in front of the two names below.
export const OFF_COURIERS: string[] = [
  "Blue Dart",
  "Delhivery",
];
export const bookable = (all: Courier[]) => all.filter((c) => !OFF_COURIERS.includes(c.name));

// COD, payment pending and partially paid orders use only these two, in this order. Paid orders use the pin code master.
export const UNPAID_COURIERS = ["Blue Dart", "Delhivery"];
export const couriersAllowed = (pay: Pay, all: Courier[]) => (pay === "paid" ? bookable(all) : UNPAID_COURIERS.flatMap((n) => bookable(all).filter((c) => c.name === n)));
// Parcels outside India go only with World First. The rest of the manual list goes with one of the others.
export const WORLD = "World First", HAND_SERVICES = ["Blue Dart", "Delhivery", "India Post"];
export const either = (l: string[]) => (l.length > 1 ? `${l.slice(0, -1).join(", ")} or ${l[l.length - 1]}` : l[0]);   // "Blue Dart, Delhivery or India Post"
export const abroad = (a: Address) => !!a.country && !/^(india|in|ind|bharat)$/i.test(a.country.trim());
export const region = (a: Address) => (abroad(a) ? [a.state, a.country].filter(Boolean).join(", ") : stateName(a));
export const servicesFor = (a: Address) => (abroad(a) ? [WORLD] : HAND_SERVICES);
// Why this order must be booked by hand, or "" when it can be booked here.
export function manualReason(o: { pay: Pay; address: Address }) {
  if (abroad(o.address)) return `${o.address.country} is outside India: only ${WORLD}`;
  const state = blockedState(o.address);
  if (state) return `${state} is booked manually with ${either(HAND_SERVICES)}`;
  return o.pay !== "paid" && UNPAID_COURIERS.every((n) => OFF_COURIERS.includes(n)) ? `${PAY[o.pay]}: booked manually with ${either(HAND_SERVICES)}` : "";
}

export const splitIds = (text: string) => [...new Set(text.split(/[\s,;]+/).map((x) => x.replace(/^#/, "")).filter(Boolean))];

export function problems(a: Address, courier: number | null) {
  const p: string[] = [];
  if (!courier) p.push("Choose a courier");
  if (!a.name) p.push("Name missing");
  if (!a.address1 && !a.address2) p.push("Address missing");
  if (!/^[1-9]\d{5}$/.test(a.zip)) p.push("Pin code missing or wrong");
  if (a.phone.replace(/\D/g, "").length < 10) p.push("Phone missing or too short");
  if (/[^\x20-\x7e\xa0-\xff]/.test(Object.values(a).join(""))) p.push("Type the address in English letters");
  return p;
}
// Tidies spaces and turns curly quotes, long dashes and accents into plain letters the label font has.
export const plain = (v: unknown) => String(v ?? "").replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2010-\u2015]/g, "-")
  .normalize("NFKD").replace(/[\u0300-\u036f\u200b-\u200f\ufeff]/g, "").replace(/\s+/g, " ").trim();
