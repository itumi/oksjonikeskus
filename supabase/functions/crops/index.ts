// Called by the app when an item's photo gallery opens: measures the photos of
// that auction that are not measured yet and returns { url: box } for all of them.
import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import { type Box, measure } from "../sweep/crops.ts";

const MAX = 40;
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const url = Deno.env.get("SUPABASE_URL")!;
  // Only signed-in users of the app (the platform checks the JWT; double-check it is a user).
  const user = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    auth: { persistSession: false },
  });
  const { data: who } = await user.auth.getUser();
  if (!who?.user) return new Response("sign in first", { status: 401, headers: CORS });

  const okid = Number((await req.json().catch(() => ({})))?.okid);
  if (!Number.isInteger(okid)) return new Response("okid required", { status: 400, headers: CORS });
  const db = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: a } = await db.from("ok_auctions").select("images,crops").eq("okid", okid).maybeSingle();
  if (!a) return Response.json({}, { headers: CORS });

  const crops: Record<string, Box> = { ...(a.crops ?? {}) };
  const todo = (a.images ?? []).filter((u: string) => !(u in crops)).slice(0, MAX);
  for (let i = 0; i < todo.length; i += 4) {
    const part = todo.slice(i, i + 4);
    const res = await Promise.all(part.map((u: string) => measure(u).catch(() => ({ box: null, ms: 0 }))));
    part.forEach((u: string, j: number) => (crops[u] = res[j].box));
  }
  if (todo.length) await db.from("ok_auctions").update({ crops }).eq("okid", okid);
  return Response.json(crops, { headers: CORS });
});
