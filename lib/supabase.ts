"use client";
import { createClient } from "@supabase/supabase-js";
// Either name works in Vercel. Never put the secret key in a NEXT_PUBLIC_ value.
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
export const configured = !!(process.env.NEXT_PUBLIC_SUPABASE_URL && key);
export const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL || "https://missing.supabase.co", key || "missing", { auth: { detectSessionInUrl: false } });

const post = async (body: object) => {
  const { data } = await supabase.auth.getSession();
  try {
    return await fetch("/api/booking", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session?.access_token ?? ""}` }, body: JSON.stringify(body) });
  } catch { throw new Error("Could not reach the app. Check your internet connection."); }
};
export async function api<T>(body: object): Promise<T> {
  const r = await post(body), j = await r.json().catch(() => ({ error: "Something went wrong. Please try again." }));
  if (!r.ok) throw new Error(j.error || "Something went wrong. Please try again.");
  return j as T;
}
// Reads the fetch progress line by line: { step } lines, then one { result } or { error }.
export async function apiSteps<T>(body: object, onStep: (step: number, count?: number) => void): Promise<T> {
  const r = await post(body);
  if (!r.ok || !r.body) throw new Error((await r.json().catch(() => ({}))).error || "Something went wrong. Please try again.");
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
  for (let rest = ""; ;) {
    const { value, done } = await reader.read();
    if (done) throw new Error("The connection dropped. Please try again.");
    const lines = (rest + value).split("\n"); rest = lines.pop()!;
    for (const l of lines) {
      const j = JSON.parse(l);
      if (j.error) throw new Error(j.error);
      if (j.result) return j.result as T;
      onStep(j.step, j.count);
    }
  }
}
