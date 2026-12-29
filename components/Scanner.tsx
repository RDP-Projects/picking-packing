"use client";
import { useEffect, useRef, useState } from "react";

const FORMATS = ["Code128", "Code39", "EAN13", "EAN8", "UPCA", "QRCode"] as const;
const GAP = 1000;   // the same barcode counts again only after it was out of sight this long, so one pack is never counted twice
type Reader = (img: ImageData) => Promise<string>;
let reader: Promise<Reader> | null = null;
const getReader = () => (reader ??= import("zxing-wasm/reader").then(async ({ prepareZXingModule, readBarcodes }) => {
  await prepareZXingModule({ overrides: { locateFile: (f: string, dir: string) => (f.endsWith(".wasm") ? "/zxing_reader.wasm" : dir + f) }, fireImmediately: true });
  return async (img: ImageData) => (await readBarcodes(img, { formats: [...FORMATS], tryHarder: true, maxNumberOfSymbols: 1 }))[0]?.text ?? "";
}).catch((e) => { reader = null; throw e; }));

// The camera. It opens above the page and calls onCode once for each barcode it is shown. While `paused`, it only watches.
export function Camera({ title, line, paused, onCode, onClose, children }: { title: string; line?: React.ReactNode; paused: boolean; onCode: (code: string) => void; onClose: () => void; children?: React.ReactNode }) {
  const box = useRef<HTMLDialogElement>(null), video = useRef<HTMLVideoElement>(null), now = useRef({ paused, onCode }), track = useRef<MediaStreamTrack | null>(null);
  const [bad, setBad] = useState(""), [live, setLive] = useState(false), [torch, setTorch] = useState<boolean | null>(null);
  useEffect(() => { now.current = { paused, onCode }; });
  useEffect(() => {
    const d = box.current!, v = video.current!, canvas = document.createElement("canvas"), g = canvas.getContext("2d", { willReadFrequently: true })!;
    let on = true, stream: MediaStream | null = null, timer = 0, last = "", seen = 0;
    if (!d.open) d.showModal();
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("none");
        const loading = getReader();
        loading.catch(() => {});
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
        if (!on) return stream.getTracks().forEach((t) => t.stop());
        const t = (track.current = stream.getVideoTracks()[0]);
        t.applyConstraints({ advanced: [{ focusMode: "continuous" } as MediaTrackConstraintSet] }).catch(() => {});
        if ((t.getCapabilities?.() as { torch?: boolean } | undefined)?.torch) setTorch(false);
        v.srcObject = stream;
        await v.play();
        const read = await loading;
        if (!on) return;
        setLive(true);
        const look = async () => {
          if (!on) return;
          const w = v.videoWidth, h = v.videoHeight;
          if (w && h) {
            // Only what is inside the frame on the screen is read, so a barcode lying beside it is not picked up.
            const shown = v.clientWidth / v.clientHeight, vw = Math.min(w, h * shown), vh = Math.min(h, w / shown), cw = vw * 0.88, ch = vh * 0.56;
            canvas.width = Math.min(1280, cw); canvas.height = (canvas.width * ch) / cw;
            g.drawImage(v, (w - cw) / 2, (h - ch) / 2, cw, ch, 0, 0, canvas.width, canvas.height);
            const code = (await read(g.getImageData(0, 0, canvas.width, canvas.height)).catch(() => "")).trim(), at = performance.now();
            if (!on) return;
            if (code) { const again = code === last && at - seen < GAP; if (again) seen = at; else if (!now.current.paused) { last = code; seen = at; now.current.onCode(code); } }
          }
          timer = window.setTimeout(look, 90);
        };
        void look();
      } catch (e) {
        if (!on) return;
        const n = (e as Error).name;
        setBad(n === "NotAllowedError" ? "The camera is blocked. Allow the camera for this site in your browser settings, then try again." : n === "NotFoundError" || (e as Error).message === "none" ? "No camera was found on this device." : n === "NotReadableError" ? "The camera is being used by another app. Close it and try again." : "The camera could not start. Close this and try again.");
      }
    })();
    return () => { on = false; clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); track.current = null; };
  }, []);
  const light = () => { const to = !torch; track.current?.applyConstraints({ advanced: [{ torch: to } as MediaTrackConstraintSet] }).then(() => setTorch(to), () => {}); };
  return <dialog ref={box} className="cam" aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }}>
    <div className="row between"><div><h2>{title}</h2>{line && <p className="soft">{line}</p>}</div><button className="btn" onClick={onClose}>Close</button></div>
    {bad ? <p className="msg bad" role="alert">{bad}</p> : <div className="view"><video ref={video} playsInline muted /><i className={live ? "live" : ""} aria-hidden="true" />{!live && <span>Starting the camera…</span>}</div>}
    {!bad && <div className="row between"><p className="soft">Hold the barcode inside the frame.</p>{torch !== null && <button className="btn" aria-pressed={torch} onClick={light}>{torch ? "Light off" : "Light on"}</button>}</div>}
    {children}
  </dialog>;
}
// A hand scanner types like a keyboard: very fast, then Enter. This listens for that anywhere on the page.
export function useHandScanner(onCode: (code: string) => void) {
  const f = useRef(onCode);
  useEffect(() => { f.current = onCode; });
  useEffect(() => {
    let text = "", at = 0;
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest?.("input,textarea,select") || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.timeStamp - at > 120) text = "";
      at = e.timeStamp;
      if (e.key.length === 1) text += e.key;
      else if (e.key === "Enter" && text.length > 2) { e.preventDefault(); e.stopPropagation(); f.current(text); text = ""; }
    };
    addEventListener("keydown", key, true);
    return () => removeEventListener("keydown", key, true);
  }, []);
}
export function TypeCode({ label, busy, onCode }: { label: string; busy: boolean; onCode: (code: string) => void }) {
  const [v, setV] = useState("");
  return <form className="type" onSubmit={(e) => { e.preventDefault(); if (v.trim()) { onCode(v.trim()); setV(""); } }}><input className="in" aria-label={label} placeholder={label} autoCapitalize="characters" autoComplete="off" autoCorrect="off" spellCheck={false} enterKeyHint="done" value={v} onChange={(e) => setV(e.target.value)} /><button className="btn" disabled={busy || !v.trim()}>Enter</button></form>;
}
export const CameraIcon = () => <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 8h3l1.6-2.5h6.8L17 8h3a1 1 0 0 1 1 1v9.5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" /><circle cx="12" cy="13.4" r="3.6" /></svg>;

// The pop-up after a scan. Green closes by itself after 2 seconds. Red stays until it is read.
export type Shown = { good: boolean; title: string; name?: string; code?: string; text?: string };
export function ScanPopup({ s, close }: { s: Shown; close: () => void }) {
  const box = useRef<HTMLDialogElement>(null), end = useRef(close);
  useEffect(() => { end.current = close; });
  useEffect(() => {
    if (!box.current!.open) box.current!.showModal();
    try { navigator.vibrate?.(s.good ? 80 : [200, 90, 200]); } catch { /* not on this phone */ }
    if (!s.good) return;
    const t = setTimeout(() => end.current(), 2000);
    return () => clearTimeout(t);
  }, [s]);
  return <dialog ref={box} className={"scan " + (s.good ? "good" : "bad")} aria-label={s.title} onCancel={(e) => { e.preventDefault(); close(); }}>
    <svg viewBox="0 0 96 96" aria-hidden="true"><circle cx="48" cy="48" r="43" />{s.good ? <path d="M28 50l14 14 27-30" /> : <path d="M33 33l30 30M63 33L33 63" />}</svg>
    <div role={s.good ? "status" : "alert"}><h2 className="big">{s.title}</h2>{s.name && <p><strong>{s.name}</strong></p>}{s.code && <p className="code">{s.code}</p>}{s.text && <p>{s.text}</p>}</div>
    {!s.good && <button className="btn" autoFocus onClick={close}>OK</button>}</dialog>;
}
