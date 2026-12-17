// Edge Function entry point. Called by pg_cron every few minutes with a shared
// secret; each call does the hourly listing sweep when due, then works the queue.
import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import { run } from "./sweep.ts";

const WORK_SECONDS = 110; // the platform stops a run at 150 s wall clock

Deno.serve(async (req) => {
  const secret = Deno.env.get("CRON_SECRET");
  if (!secret || req.headers.get("x-cron-secret") !== secret) {
    return new Response("forbidden", { status: 403 });
  }
  const body = await req.json().catch(() => ({}));
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  const result = await run(db, {
    deadline: Date.now() + WORK_SECONDS * 1000,
    forceSweep: body?.sweep === true,
  });
  return Response.json(result);
});
