// The app's server. The browser never sees the Supabase secret key or the Shopify keys.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { Problem } from "@/lib/shopify";
import { pickActions } from "@/lib/picking-server";
import { plain } from "@/lib/text";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

let client: SupabaseClient | null = null;
function db() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Problem("The Supabase values are missing in Vercel. Add them and redeploy.", 500);
  return (client ??= createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }));
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
type Me = { id: string; role: string };

const actions = pickActions(db);
// Users are shared with the booking app.
const adminActions: typeof actions = {
  async users() {
    const { data, error } = await db().from("staff").select("id,name,email,role,active").order("name");
    if (error) throw error;
    const { data: a, error: e2 } = await db().auth.admin.listUsers({ perPage: 1000 });
    if (e2) throw e2;
    const seen = new Set(a.users.filter((u) => u.last_sign_in_at).map((u) => u.id));
    return { users: data.map((u: Any) => ({ ...u, waiting: !seen.has(u.id) })) };
  },
  async create_user(b) {
    const name = plain(b.name), email = String(b.email ?? "").trim().toLowerCase();
    if (!name || name.length > 80 || !/^\S+@\S+\.\S+$/.test(email)) throw new Problem("Enter a name and a correct email.");
    const { data, error } = await db().auth.admin.generateLink({ type: "invite", email });
    if (error) throw new Problem(/already/i.test(error.message) ? "This email already has a login." : error.message);
    const { error: e2 } = await db().from("staff").insert({ id: data.user.id, name, email, role: b.role === "admin" ? "admin" : "staff" });
    if (e2) { await db().auth.admin.deleteUser(data.user.id); throw e2; }
    return { token: data.properties.hashed_token, type: "invite" };
  },
  async password_link(b) {
    const { data: u } = await db().from("staff").select("email").eq("id", String(b.id)).maybeSingle();
    if (!u) throw new Problem("That user was not found.", 404);
    const { data, error } = await db().auth.admin.generateLink({ type: "recovery", email: u.email });
    if (error) throw new Problem(error.message);
    return { token: data.properties.hashed_token, type: "recovery" };
  },
  async set_active(b, me) {
    if (b.id === me.id) throw new Problem("You can't switch off your own login.");
    const { error } = await db().from("staff").update({ active: b.active === true }).eq("id", String(b.id));
    if (error) throw error;
    return { ok: true };
  },
};
const readable = (e: unknown) => {
  if (e instanceof Problem) return { error: e.message, status: e.status };
  console.error(e);
  return { error: "Something went wrong. Please try again.", status: 500 };
};

export async function POST(req: Request) {
  try {
    const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer /, "");
    const { data } = jwt ? await db().auth.getUser(jwt) : { data: null };
    if (!data?.user) throw new Problem("Please log in again.", 401);
    const { data: me, error } = await db().from("staff").select("id, role").eq("id", data.user.id).eq("active", true).maybeSingle();
    if (error) throw error;
    if (!me) throw new Problem("This login is switched off.", 403);
    const b: Any = await req.json().catch(() => ({})), name = String(b?.action);
    if (Object.hasOwn(actions, name)) return Response.json(await actions[name](b, me as Me));
    if (Object.hasOwn(adminActions, name)) {
      if (me.role !== "admin") throw new Problem("Only an admin can do this.", 403);
      return Response.json(await adminActions[name](b, me as Me));
    }
    throw new Problem("Unknown action.");
  } catch (e) { const { error, status } = readable(e); return Response.json({ error }, { status }); }
}
