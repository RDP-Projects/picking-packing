"use client";
import { useEffect, useState } from "react";
import { buildPdf, H, layout, measureFont, W, type Drawing } from "@/lib/labels";
import type { Label } from "@/lib/orders";
import { many } from "./ui";

// The label preview: four in a row, scrolling down.
export function Labels({ labels, courier }: { labels: Label[]; courier: (id: number) => string }) {
  const [drawn, setDrawn] = useState<Drawing[]>([]);
  useEffect(() => { let on = true; measureFont().then((f) => { if (on) setDrawn(labels.map((l) => layout(l, courier(l.courier_id), f))); }); return () => { on = false; }; }, [labels, courier]);
  return <div className={"labels" + (labels.length === 1 ? " one" : "")}>{labels.map((l, i) => <svg key={l.id} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Label for order ${l.no}: ${Object.values(l.address).join(", ")}`} fontFamily="Helvetica, Arial, sans-serif" fontWeight="700">
    {drawn[i]?.lines.map((t, k) => <text key={k} x={t.x} y={H - t.y} fontSize={t.size}>{t.text}</text>)}{drawn[i]?.bars.map((b, k) => <rect key={k} x={b.x} y={H - b.y - b.h} width={b.w} height={b.h} />)}</svg>)}</div>;
}
// Opens the print window for the labels and returns a link to the same PDF.
export async function printLabels(labels: Label[], courier: (id: number) => string) {
  const url = URL.createObjectURL(await buildPdf(labels, courier));
  document.getElementById("print-frame")?.remove();
  const f = Object.assign(document.createElement("iframe"), { id: "print-frame", src: url, title: "Labels to print" });
  f.style.cssText = "position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0";
  f.onload = () => { setTimeout(() => { try { f.contentWindow!.focus(); f.contentWindow!.print(); } catch { window.open(url, "_blank"); } }, 300); };
  document.body.append(f);
  return url;
}
export const readyText = (n: number) => `${many(n, "label")} ${n === 1 ? "is" : "are"} ready`;
