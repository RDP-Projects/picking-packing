"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { configured, supabase } from "@/lib/supabase";
import { Msg, Parcels, useBusy, type Notice } from "@/components/ui";
import Users from "@/components/Users";
import Warehouse from "@/components/Warehouse";

type Me = { id: string; name: string; role: "admin" | "staff" };
const Logo = () => <span className="logo" style={{ alignSelf: "flex-start" }}>{/* eslint-disable-next-line @next/next/no-img-element */}<img src="/logo.jpg" alt="Ramadevi Foods" /></span>;

export default function App() {
  const [me, setMe] = useState<Me | null>(null), [view, setView] = useState<"wait" | "login" | "password" | "app">("wait"), [notice, setNotice] = useState<Notice>(null), token = useRef({ hash: "", type: "invite" as "invite" | "recovery" });
  const enter = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    if (!data.session) return setView("login");
    const { data: row, error } = await supabase.from("staff").select("id,name,role,active").eq("id", data.session.user.id).maybeSingle();
    if (error) { setNotice({ text: "Could not open the app. Check your internet connection and refresh the page.", kind: "bad" }); return setView("login"); }
    if (!row?.active) { await supabase.auth.signOut({ scope: "local" }); setNotice({ text: row ? "This login is switched off. Ask the admin." : "This email is not added as a user yet. Ask the admin.", kind: "bad" }); return setView("login"); }
    setNotice(null); setMe(row as Me); setView("app");
  }, []);
  useEffect(() => {
    const h = new URLSearchParams(location.hash.slice(1)), t = h.get("set-password");
    if (t) { token.current = { hash: t, type: h.get("type") === "recovery" ? "recovery" : "invite" }; history.replaceState(null, "", location.pathname); setView("password"); }
    else void enter();
    const { data } = supabase.auth.onAuthStateChange((e) => { if (e === "SIGNED_OUT") { setMe(null); setView("login"); } });
    return () => data.subscription.unsubscribe();
  }, [enter]);
  if (!configured) return <main className="page"><Msg n={{ text: "The Supabase values are missing. Add them in Vercel > Settings > Environment Variables, then redeploy.", kind: "bad" }} /></main>;
  if (view === "wait") return <main className="page" aria-busy="true"><p>Loading…</p></main>;
  if (view === "password") return <SetPassword token={token.current} done={enter} login={() => setView("login")} />;
  if (view === "login" || !me) return <Login notice={notice} setNotice={setNotice} done={enter} />;
  return <Inside me={me} key={me.id} />;
}

function Login({ notice, setNotice, done }: { notice: Notice; setNotice: (n: Notice) => void; done: () => Promise<void> }) {
  const [email, setEmail] = useState(""), [pw, setPw] = useState(""), { busy, run } = useBusy();
  return <main className="login"><section className="brand"><Logo /><div><Parcels /><h1 style={{ marginTop: 20 }}>Every order, picked and packed right</h1><p style={{ marginTop: 8, color: "var(--yellow)" }}>Picking and packing for Ramadevi Foods</p></div></section>
    <section className="form"><form onSubmit={(e) => { e.preventDefault(); void run(async () => { const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password: pw }); if (error) setNotice({ text: error.status === 400 ? "Wrong email or password." : error.status === 429 ? "Too many tries. Wait a few minutes." : "Could not log in. Check your internet connection.", kind: "bad" }); else await done(); }); }}>
      <h2 style={{ fontSize: 24 }}>Log in</h2><Msg n={notice} /><label className="lab">Email<input className="in" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></label><label className="lab">Password<input className="in" type="password" autoComplete="current-password" required value={pw} onChange={(e) => setPw(e.target.value)} /></label><button className="btn main" disabled={busy}>{busy ? "Logging in…" : "Log in"}</button><p className="soft">Forgot your password? Ask the admin to send you a new link.</p></form></section></main>;
}
function SetPassword({ token, done, login }: { token: { hash: string; type: "invite" | "recovery" }; done: () => Promise<void>; login: () => void }) {
  const [a, setA] = useState(""), [b, setB] = useState(""), [notice, setNotice] = useState<Notice>(null), used = useRef(false), { busy, run } = useBusy();
  return <main className="setpw"><form onSubmit={(e) => { e.preventDefault(); void run(async () => {
    if (a !== b) return setNotice({ text: "The two passwords are not the same.", kind: "bad" });
    if (!used.current) { const { error } = await supabase.auth.verifyOtp({ token_hash: token.hash, type: token.type }); if (error) return setNotice({ text: "This link has expired or was already used. Ask the admin for a new one.", kind: "bad" }); used.current = true; }
    const { error } = await supabase.auth.updateUser({ password: a });
    if (error && error.code !== "same_password") return setNotice({ text: error.code === "weak_password" ? "That password is too easy. Use a longer one with letters and numbers." : "The password could not be saved. Please try again.", kind: "bad" });
    await done(); }); }}>
    {/* eslint-disable-next-line @next/next/no-img-element */}<img src="/logo.jpg" alt="Ramadevi Foods" style={{ width: 64, height: 78, objectFit: "contain" }} /><div><h1>Set your password</h1><p className="soft" style={{ marginTop: 8 }}>Choose your own password. Only you will know it.</p></div><Msg n={notice} />
    <label className="lab">New password<input className="in" type="password" autoComplete="new-password" required minLength={8} value={a} onChange={(e) => setA(e.target.value)} /></label><label className="lab">Type it again<input className="in" type="password" autoComplete="new-password" required minLength={8} value={b} onChange={(e) => setB(e.target.value)} /></label><p className="soft">Use at least 8 characters.</p><button className="btn main" disabled={busy}>{busy ? "Saving…" : "Save and log in"}</button><button type="button" className="link" onClick={login}>Go to log in</button></form></main>;
}
function Inside({ me }: { me: Me }) {
  const [tab, setTab] = useState<"pick" | "users">("pick"), [qs, setQs] = useState<Record<string, string>>({}), admin = me.role === "admin";   // each page keeps its own search
  return <div className="app"><header className="nav"><div className="brandname"><Logo /><strong>Ramadevi Foods</strong></div>{admin ? <nav aria-label="Main">{([["pick", "Pick and pack"], ["users", "Users"]] as const).map(([k, l]) => <button key={k} aria-current={tab === k ? "page" : undefined} onClick={() => setTab(k)}>{l}</button>)}</nav> : <span />}<div className="me"><input className="in find" type="search" aria-label="Search this page" placeholder={tab === "users" ? "Search users" : "Search orders"} value={qs[tab] ?? ""} onChange={(e) => setQs({ ...qs, [tab]: e.target.value })} /><span className="who">{me.name}</span><button className="out" onClick={() => supabase.auth.signOut({ scope: "local" })}>Log out</button></div></header>
    <main className="page">{tab === "users" && admin ? <Users me={me.id} q={qs.users ?? ""} /> : <Warehouse admin={admin} q={qs.pick ?? ""} />}</main></div>;
}
