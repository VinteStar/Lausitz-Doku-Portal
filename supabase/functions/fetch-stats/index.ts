// Holt einmal am Tag Aufrufe, Likes, Kommentare, Shares und Follower ab.
import { admin, json, pruefeCron } from "../_shared/basis.ts";
import { adapter, Plattform } from "../_shared/plattformen.ts";
import { gueltigesToken } from "../_shared/tokens.ts";

const TAGE_ZURUECK = 90; // nur Videos der letzten 90 Tage aktualisieren

Deno.serve(async (req) => {
  if (!pruefeCron(req)) return json({ error: "Nicht erlaubt" }, 401);

  const { data: verbindungen } = await admin.from("platform_connections").select("*");
  const seit = new Date(Date.now() - TAGE_ZURUECK * 86400_000).toISOString();
  const bericht: Record<string, string> = {};

  for (const k of verbindungen ?? []) {
    const plattform = k.plattform as Plattform;
    try {
      const token = await gueltigesToken(k);
      const a = adapter[plattform];

      // Follower
      const follower = await a.follower(token, k.externe_konto_id);
      await admin.from("account_stats").insert({ connection_id: k.id, follower });

      // Videos dieser Firma auf dieser Plattform
      const { data: pubs } = await admin
        .from("publications")
        .select("id, externe_id, videos!inner(company_id)")
        .eq("plattform", plattform)
        .eq("status", "ok")
        .eq("videos.company_id", k.company_id)
        .gte("veroeffentlicht_am", seit)
        .not("externe_id", "is", null);

      const ids = (pubs ?? []).map((p) => p.externe_id as string);
      const zahlen = ids.length ? await a.videoStats(token, k.externe_konto_id, ids) : {};
      const zeilen = (pubs ?? [])
        .filter((p) => zahlen[p.externe_id as string])
        .map((p) => ({ publication_id: p.id, ...zahlen[p.externe_id as string] }));
      if (zeilen.length) await admin.from("video_stats").insert(zeilen);

      bericht[`${k.konto_name} (${plattform})`] = `${zeilen.length} Videos aktualisiert`;
    } catch (e) {
      bericht[`${k.konto_name} (${plattform})`] = `Fehler: ${e instanceof Error ? e.message : e}`;
    }
  }

  return json(bericht);
});
