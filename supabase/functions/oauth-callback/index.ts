// Hierher leiten Instagram, TikTok und Google nach dem Login zurück.
// Speichert die Zugangsdaten und schickt den Nutzer zurück ins Portal.
import { admin, env } from "../_shared/basis.ts";
import { adapter, Plattform } from "../_shared/plattformen.ts";

function zurueck(ok: boolean, meldung: string) {
  const ziel = `${env("APP_URL")}/#/konten?${new URLSearchParams({ ok: ok ? "1" : "0", meldung })}`;
  return Response.redirect(ziel, 302);
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const fehler = url.searchParams.get("error_description") ?? url.searchParams.get("error");

  if (fehler) return zurueck(false, `Abgebrochen: ${fehler}`);
  if (!code || !state) return zurueck(false, "Ungültige Rückmeldung der Plattform");

  try {
    const { data: s } = await admin.from("oauth_states").select("*").eq("state", state).single();
    if (!s) return zurueck(false, "Anmeldung abgelaufen, bitte neu versuchen");
    await admin.from("oauth_states").delete().eq("state", state);
    if (Date.now() - new Date(s.created_at).getTime() > 15 * 60 * 1000) {
      return zurueck(false, "Anmeldung abgelaufen, bitte neu versuchen");
    }

    const plattform = s.plattform as Plattform;
    const a = adapter[plattform];
    const tokens = await a.codeEinloesen(code);
    const konto = await a.konto(tokens.access_token);

    const { data: verbindung, error } = await admin
      .from("platform_connections")
      .upsert(
        { company_id: s.company_id, plattform, ...konto, verbunden_am: new Date().toISOString() },
        { onConflict: "company_id,plattform" },
      )
      .select()
      .single();
    if (error) throw error;

    await admin.from("platform_tokens").upsert({ connection_id: verbindung.id, ...tokens });
    return zurueck(true, `${konto.konto_name} verbunden`);
  } catch (e) {
    console.error(e);
    return zurueck(false, `Verbinden fehlgeschlagen: ${e instanceof Error ? e.message : e}`.slice(0, 300));
  }
});
