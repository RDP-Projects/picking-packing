// States booked manually (Blue Dart, Delhivery or India Post), so this app must not book them (OR is Odisha).
// Their orders are not counted. They are listed at the end of the Booking page to be booked by hand.
export const MANUAL_STATES: string[] = ["AR", "AS", "BR", "CG", "GA", "HP", "JH", "MP", "MN", "ML", "MZ", "NL", "OR", "PB", "RJ", "SK", "TR", "UK", "WB"];

export const STATES: Record<string, string> = {
  AN: "Andaman and Nicobar", AP: "Andhra Pradesh", AR: "Arunachal Pradesh", AS: "Assam", BR: "Bihar", CH: "Chandigarh", CG: "Chhattisgarh", DN: "Dadra and Nagar Haveli", DD: "Daman and Diu", DL: "Delhi", GA: "Goa", GJ: "Gujarat",
  HR: "Haryana", HP: "Himachal Pradesh", JK: "Jammu and Kashmir", JH: "Jharkhand", KA: "Karnataka", KL: "Kerala", LA: "Ladakh", LD: "Lakshadweep", MP: "Madhya Pradesh", MH: "Maharashtra", MN: "Manipur", ML: "Meghalaya", MZ: "Mizoram", NL: "Nagaland",
  OR: "Odisha", PY: "Puducherry", PB: "Punjab", RJ: "Rajasthan", SK: "Sikkim", TN: "Tamil Nadu", TS: "Telangana", TR: "Tripura", UP: "Uttar Pradesh", UK: "Uttarakhand", WB: "West Bengal",
};
const SAME: Record<string, string> = { TG: "TS", OD: "OR", UT: "UK", UA: "UK", CT: "CG", DH: "DN" };
export function stateCode(v: string) {
  const t = v.trim().toUpperCase(), code = SAME[t] ?? t;
  return STATES[code] ? code : Object.keys(STATES).find((k) => STATES[k].toUpperCase() === t) ?? "";
}
// The state a pin code belongs to, or "" where the first digits are shared by two states (then the order's own state is used).
const PINS: [number, number, string][] = [
  [110, 110, "DL"], [121, 136, "HR"], [141, 159, "PB"], [171, 177, "HP"], [180, 193, "JK"], [194, 194, "LA"], [201, 243, "UP"], [248, 249, "UK"], [250, 261, "UP"], [263, 263, "UK"], [264, 285, "UP"], [301, 345, "RJ"], [360, 395, "GJ"],
  [400, 402, "MH"], [403, 403, "GA"], [404, 445, "MH"], [450, 488, "MP"], [490, 497, "CG"], [500, 509, "TS"], [515, 535, "AP"], [560, 591, "KA"], [600, 604, "TN"], [606, 643, "TN"], [670, 672, "KL"], [674, 681, "KL"], [683, 695, "KL"],
  [700, 736, "WB"], [737, 737, "SK"], [741, 743, "WB"], [744, 744, "AN"], [751, 770, "OR"], [781, 788, "AS"], [790, 792, "AR"], [793, 794, "ML"], [795, 795, "MN"], [796, 796, "MZ"], [797, 798, "NL"], [799, 799, "TR"], [800, 813, "BR"], [814, 816, "JH"], [821, 821, "BR"], [822, 822, "JH"], [823, 824, "BR"], [825, 835, "JH"], [841, 848, "BR"], [852, 855, "BR"],
];
export const pinState = (zip: string) => { const n = Number(zip.slice(0, 3)); return /^\d{6}$/.test(zip) ? PINS.find(([a, b]) => n >= a && n <= b)?.[2] ?? "" : ""; };
export const stateName = (a: { state: string; zip: string }) => STATES[stateCode(a.state) || pinState(a.zip)] ?? a.state;
// The state on the list that stops this address from being booked here, by its state or by its pin code.
export const blockedState = (a: { state: string; zip: string }, list = MANUAL_STATES) => STATES[[stateCode(a.state), pinState(a.zip)].find((s) => s && list.includes(s)) ?? ""] ?? "";
