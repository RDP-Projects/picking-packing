"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/supabase";
import { matches, Table, type Col, type Filters } from "./Table";
import { Pick } from "./Pick";
import { errorText, Msg, useAsk, useBusy, type Notice } from "./ui";

type U = { id: string; name: string; email: string; role: "admin" | "staff"; active: boolean; waiting: boolean };
export default function Users({ me, q }: { me: string; q: string }) {
  const [users, setUsers] = useState<U[] | null>(null), [notice, setNotice] = useState<Notice>(null), [link, setLink] = useState<{ name: string; url: string; copied: boolean } | null>(null);
  const [name, setName] = useState(""), [email, setEmail] = useState(""), [role, setRole] = useState("staff"), { busy, run } = useBusy(), [ask, askBox] = useAsk(), [f, setF] = useState<Filters>({});
  const load = useCallback(() => api<{ users: U[] }>({ action: "users" }).then((r) => setUsers(r.users), (e) => { setUsers([]); setNotice({ text: errorText(e), kind: "bad" }); }), []);
  useEffect(() => { void load(); }, [load]);
  const show = (who: string, r: { token: string; type: string }) => { setNotice(null); setLink({ name: who, copied: false, url: `${location.origin}/#set-password=${encodeURIComponent(r.token)}&type=${r.type}` }); };
  const go = (f: () => Promise<void>) => run(async () => { try { await f(); await load(); } catch (e) { setNotice({ text: errorText(e), kind: "bad" }); } });
  const login = (u: U) => (!u.active ? "Switched off" : u.waiting ? "Waiting for password" : "Active");
  const cols: Col<U>[] = [
    { key: "name", label: "Name", width: "18%", text: (u) => u.name }, { key: "email", label: "Email", width: "27%", text: (u) => u.email },
    { key: "role", label: "Access", width: "11%", pick: true, text: (u) => (u.role === "admin" ? "Admin" : "Staff") },
    { key: "login", label: "Login", width: "18%", pick: true, text: login, cell: (u) => <span className={!u.active ? "soft" : u.waiting ? "maybe" : "yes"}>{login(u)}</span> },
    { key: "change", label: "Change", width: "26%", plain: true, text: () => "", cell: (u) => <div className="row" style={{ gap: "0 16px" }}><button className="link" disabled={busy} aria-label={`Get password link for ${u.name}`} onClick={() => go(async () => show(u.name, await api({ action: "password_link", id: u.id })))}>Get password link</button>{u.id !== me && <button className="link" disabled={busy} aria-label={`Switch ${u.active ? "off" : "on"} login for ${u.name}`} onClick={async () => { if (u.active && !(await ask({ title: `Switch off ${u.name}'s login?`, text: "They can't log in here or in the booking app until you switch it on again.", buttons: [["", "Cancel"], ["yes", "Switch off"]] }))) return; await go(async () => { await api({ action: "set_active", id: u.id, active: !u.active }); setNotice({ text: `${u.name}'s login is switched ${u.active ? "off" : "on"}.` }); }); }}>{u.active ? "Switch off" : "Switch on"}</button>}</div> },
  ];
  return <><h1>Users</h1><Msg n={notice} close={() => setNotice(null)} />
    {link && <section className="card" role="status"><div><h2>Password link for {link.name}</h2><p className="soft">Send this to them on WhatsApp or email. They choose their own password with it. It works once, and only for a short time.</p></div>
      <div className="row"><input className="in" style={{ flex: "1 1 320px", width: "auto" }} readOnly aria-label="Password link" value={link.url} onFocus={(e) => e.target.select()} /><button className="btn main" onClick={() => navigator.clipboard.writeText(link.url).then(() => setLink({ ...link, copied: true }), () => setNotice({ text: "Copy the link by hand.", kind: "warn" }))}>{link.copied ? "Copied" : "Copy link"}</button><button className="btn" onClick={() => setLink(null)}>Close</button></div></section>}
    <form className="card" onSubmit={(e) => { e.preventDefault(); void go(async () => { const r = await api<{ token: string; type: string }>({ action: "create_user", name, email, role }); show(name.trim(), r); setName(""); setEmail(""); setRole("staff"); }); }}>
      <div><h2>Create login</h2><p className="soft">The same login works in the booking app too. You get a link to send them. They choose their own password, and you never see it.</p></div>
      <div className="row end"><label className="lab" style={{ flex: "1 1 200px" }}>Name<input className="in" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></label><label className="lab" style={{ flex: "1 1 260px" }}>Email<input className="in" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label><div className="lab" style={{ width: 150 }}><span>Access</span><Pick label="Access" value={role} onChange={setRole} options={[{ value: "staff", label: "Staff" }, { value: "admin", label: "Admin" }]} /></div><button className="btn main" disabled={busy}>Create login</button></div></form>
    <section className="card"><h2>All users</h2><Table label="All users" cols={cols} rows={users ?? []} shown={(users ?? []).filter((u) => matches(cols, f, q, u))} f={f} q={q} setF={setF} empty={<p>{users ? "No users match." : "Loading…"}</p>} /></section>{askBox}</>;
}
