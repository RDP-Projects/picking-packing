// Lays out and draws the 4 x 6 inch labels. The preview and the PDF use the same layout.
import { PDFDocument, StandardFonts, type PDFFont } from "pdf-lib";
import { code128 } from "./barcode";
import type { Label } from "./orders";

export const W = 288, H = 432;                       // 4 x 6 inches in points
const LEFT = 18, TOP = 16, DOT = 72 / 203;           // one dot of a 203 dpi thermal printer
const FROM = ["FROM :", "RAMADEVI FOODS NPU", "4/494,Survey No.256/1,", "Kaluva Katta Road", "Gopavaram Panchayat", "Proddatur ,516360 AP", "8008559838"];
export type Drawing = { lines: { text: string; x: number; y: number; size: number }[]; bars: { x: number; y: number; w: number; h: number }[] };

let shared: Promise<PDFFont> | null = null;
export const measureFont = () => (shared ??= PDFDocument.create().then((d) => d.embedFont(StandardFonts.HelveticaBold)));

function wrap(text: string, size: number, font: PDFFont) {
  const max = W - LEFT * 2, wide = (t: string) => font.widthOfTextAtSize(t, size) > max, out: string[] = [];
  let line = "";
  for (let word of text.split(" ").filter(Boolean)) {
    while (wide(word)) {                             // one very long word
      let k = word.length;
      while (k > 1 && wide(word.slice(0, k))) k--;
      if (line) { out.push(line); line = ""; }
      out.push(word.slice(0, k)); word = word.slice(k);
    }
    const t = line ? line + " " + word : word;
    if (wide(t)) { out.push(line); line = word; } else line = t;
  }
  if (line) out.push(line);
  return out;
}
export function layout(l: Label, courier: string, font: PDFFont): Drawing {
  const a = l.address, to = ["TO", a.name, a.address1, a.address2, `${a.zip} ${a.city} ${a.state}`, a.country, a.phone];
  const code = code128(l.no), modules = code.reduce((x, y) => x + y, 0);
  // Every bar is a whole number of printer dots, with clear space on both sides, so scanners read it easily.
  const dots = Math.max(1, Math.min(4, Math.floor((W - LEFT) / DOT / (modules + 20)))), unit = dots * DOT;
  for (let scale = 1; ; scale -= 0.04) {             // shrink only when a long address needs it
    const big = 16.5 * scale, small = 11.5 * scale, tall = Math.max(30, 46 * scale), lines: Drawing["lines"] = [], bars: Drawing["bars"] = [];
    let y = H - TOP - big * 0.75;
    const put = (t: string, size: number, step: number) => { for (const text of wrap(t, size, font)) { lines.push({ text, x: LEFT, y, size }); y -= size * step; } };
    for (const t of to) put(t, big, 1.2);
    y -= big * 0.6;
    put(`Order ID: ${l.no}`, big, 1.2);
    const top = y + big * 0.72;
    let x = Math.ceil(Math.max(LEFT, 10 * unit) / DOT) * DOT;
    code.forEach((w, i) => { if (i % 2 === 0) bars.push({ x, y: top - tall, w: w * unit, h: tall }); x += w * unit; });
    y = top - tall - big * 1.15;
    put(courier, big, 1.2);
    y -= big * 0.5;
    for (const t of FROM) { lines.push({ text: t, x: LEFT, y, size: small }); y -= small * 1.25; }
    if (lines[lines.length - 1].y >= 14 || scale < 0.4) return { lines, bars };
  }
}
export async function buildPdf(labels: Label[], courier: (id: number) => string) {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.HelveticaBold);
  doc.setTitle("Address labels");
  for (const l of labels) {
    const page = doc.addPage([W, H]), d = layout(l, courier(l.courier_id), font);
    for (const t of d.lines) page.drawText(t.text, { x: t.x, y: t.y, size: t.size, font });
    for (const b of d.bars) page.drawRectangle({ x: b.x, y: b.y, width: b.w, height: b.h });
  }
  return new Blob([(await doc.save()) as BlobPart], { type: "application/pdf" });
}
