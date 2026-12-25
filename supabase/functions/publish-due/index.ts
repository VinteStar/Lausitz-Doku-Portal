// Lädt alle fälligen, freigegebenen Videos automatisch hoch.
// Wird alle 5 Minuten vom Zeitplan (pg_cron) aufgerufen.
import { admin, json, pruefeCron } from "../_shared/basis.ts";
import { adapter, Plattform } from "../_shared/plattformen.ts";
import { gueltigesToken } from "../_shared/tokens.ts";

const PRO_LAUF = 3; // höchstens so viele Videos pro Aufruf (Zeitlimit der Funktion)

Deno.serve(async (req) => {
  if (!pruefeCron(req)) return json({ error: "Nicht erlaubt" }, 401);

  const { data: faellig, error } = await admin
    .from("videos")
    .select("*")
    .eq("status", "geplant")
    .lte("geplant_fuer", new Date().toISOString())
    .order("geplant_fuer")
    .limit(PRO_LAUF);
  if (error) return json({ error: error.message }, 500);

  const ergebnis: unknown[] = [];

  for (const v of faellig ?? []) {
    // Video "reservieren", damit es nie doppelt hochgeladen wird
    const { data: reserviert } = await admin
      .from("videos")
      .update({ status: "wird_veroeffentlicht" })
      .eq("id", v.id)
      .eq("status", "geplant")
      .select("id");
    if (!reserviert?.length) continue;

    let allesOk = true;
    const meldungen: string[] = [];

    if (!v.storage_path) {
      await admin.from("videos").update({ status: "fehler", feedback: "Keine Videodatei hochgeladen" }).eq("id", v.id);
      continue;
    }
    if (v.in_supabase === false) {
      await admin.from("videos").update({
        status: "fehler",
        feedback: "Die Datei liegt nur noch im NAS-Archiv. Bitte das Video unter „Bearbeiten“ erneut hochladen.",
      }).eq("id", v.id);
      continue;
    }

    const { data: link } = await admin.storage.from("videos").createSignedUrl(v.storage_path, 3600);
    let bytesCache: ArrayBuffer | null = null;
    const ladeBytes = async () => {
      if (!bytesCache) {
        const { data, error } = await admin.storage.from("videos").download(v.storage_path);
        if (error || !data) throw new Error("Videodatei konnte nicht geladen werden");
        bytesCache = await data.arrayBuffer();
      }
      return bytesCache;
    };

    for (const plattform of v.plattformen as Plattform[]) {
      // Eintrag für diese Plattform holen oder anlegen
      await admin.from("publications").upsert(
        { video_id: v.id, plattform },
        { onConflict: "video_id,plattform", ignoreDuplicates: true },
      );
      const { data: pub } = await admin
        .from("publications")
        .select("*")
        .eq("video_id", v.id)
        .eq("plattform", plattform)
        .single();
      if (pub?.status === "ok") continue; // schon erledigt (z. B. bei erneutem Versuch)

      await admin.from("publications")
        .update({ status: "laeuft", versuche: (pub?.versuche ?? 0) + 1, fehler: null })
        .eq("id", pub!.id);

      try {
        const { data: verbindung } = await admin
          .from("platform_connections")
          .select("*")
          .eq("company_id", v.company_id)
          .eq("plattform", plattform)
          .maybeSingle();
        if (!verbindung) throw new Error(`Kein ${plattform}-Konto verbunden`);

        const token = await gueltigesToken(verbindung);
        const res = await adapter[plattform].veroeffentlichen({
          accessToken: token,
          kontoId: verbindung.externe_konto_id,
          videoUrl: link!.signedUrl,
          ladeBytes,
          titel: v.titel,
          caption: v.caption,
        });

        await admin.from("publications").update({
          status: "ok",
          externe_id: res.externe_id,
          externe_url: res.externe_url ?? null,
          veroeffentlicht_am: new Date().toISOString(),
        }).eq("id", pub!.id);
        meldungen.push(`${plattform}: ok`);
      } catch (e) {
        allesOk = false;
        const text = e instanceof Error ? e.message : String(e);
        console.error(plattform, text);
        await admin.from("publications").update({ status: "fehler", fehler: text.slice(0, 1000) }).eq("id", pub!.id);
        meldungen.push(`${plattform}: ${text}`);
      }
    }

    await admin.from("videos").update({
      status: allesOk ? "veroeffentlicht" : "fehler",
      feedback: allesOk ? v.feedback : meldungen.join("\n").slice(0, 2000),
    }).eq("id", v.id);

    ergebnis.push({ video: v.id, meldungen });
  }

  return json({ bearbeitet: ergebnis.length, ergebnis });
});
