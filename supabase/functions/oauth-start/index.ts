// Startet das Verbinden eines Instagram-, TikTok- oder YouTube-Kontos.
// Aufruf aus dem Portal (eingeloggt): { company_id, plattform } -> { url }
import { createClient } from "npm:@supabase/supabase-js@2";
import { admin, cors, env, json } from "../_shared/basis.ts";
import { adapter, Plattform } from "../_shared/plattformen.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const { company_id, plattform } = await req.json() as { company_id: string; plattform: Plattform };
    if (!adapter[plattform]) return json({ error: "Unbekannte Plattform" }, 400);

    // Prüfen, ob der eingeloggte Nutzer zu dieser Firma gehört (oder Admin ist)
    const nutzer = createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"), {
      global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    });
    const { data: darf, error } = await nutzer.rpc("darf_firma", { cid: company_id });
    if (error || !darf) return json({ error: "Kein Zugriff auf diese Firma" }, 403);

    const state = crypto.randomUUID();
    await admin.from("oauth_states").insert({ state, company_id, plattform });
    return json({ url: adapter[plattform].authUrl(state) });
  } catch (e) {
    return json({ error: String(e instanceof Error ? e.message : e) }, 500);
  }
});
