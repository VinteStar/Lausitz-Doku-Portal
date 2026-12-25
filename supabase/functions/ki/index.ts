// KI-Funktionen fürs Portal (nur für Admins):
//   caption       – Beschreibung + Hashtags für ein Video
//   drehaufgaben  – Ideen für Drehaufgaben mit Anleitung und Sprechtext
//   sprechtext    – Text für den Teleprompter
//   untertitel    – Video mitschreiben (Voxtral) und SRT-Untertitel erzeugen
//   feedback      – merken, ob ein Vorschlag benutzt wurde (für späteres Training)
//
// Nutzt Mistral (Frankreich) über die EU-Adresse. Secrets:
//   MISTRAL_API_KEY            (Pflicht)
//   MISTRAL_BASE_URL           (Standard: https://api.eu.mistral.ai)
//   MISTRAL_MODEL              (Standard: mistral-large-latest)
//   MISTRAL_TRANSCRIBE_MODEL   (Standard: voxtral-mini-latest)
//   MISTRAL_TRANSCRIBE_URL     (Standard: wie MISTRAL_BASE_URL)

import { createClient } from "npm:@supabase/supabase-js@2";
import { admin, cors, env, json } from "../_shared/basis.ts";
import { srtAusSegmenten } from "../_shared/srt.ts";

const BASIS = Deno.env.get("MISTRAL_BASE_URL") ?? "https://api.eu.mistral.ai";
const MODELL = Deno.env.get("MISTRAL_MODEL") ?? "mistral-large-latest";
const TRANSKRIPT_MODELL = Deno.env.get("MISTRAL_TRANSCRIBE_MODEL") ?? "voxtral-mini-latest";
const TRANSKRIPT_BASIS = Deno.env.get("MISTRAL_TRANSCRIBE_URL") ?? BASIS;

// ---------------------------------------------------------------------
async function mistralJson(system: string, nutzer: string): Promise<any> {
  const res = await fetch(`${BASIS}/v1/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env("MISTRAL_API_KEY")}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: MODELL,
      temperature: 0.7,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: system },
        { role: "user", content: nutzer },
      ],
    }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Mistral ${res.status}: ${text.slice(0, 300)}`);
  const roh = JSON.parse(text).choices?.[0]?.message?.content ?? "{}";
  // Manche Modelle liefern den Inhalt als Liste von Teilen (z. B. "thinking" + "text")
  const inhalt = Array.isArray(roh)
    ? roh.filter((t: any) => t?.type === "text" || typeof t === "string").map((t: any) => (typeof t === "string" ? t : t.text)).join("")
    : String(roh);
  const ergebnis = jsonAusText(inhalt);
  if (!ergebnis) {
    console.error("KI-Antwort ohne gültiges JSON:", inhalt.slice(0, 1000));
    throw new Error("Die KI hat kein gültiges Ergebnis geliefert, bitte nochmal versuchen");
  }
  return ergebnis;
}

/** Holt JSON auch dann heraus, wenn die KI es in ```json ... ``` oder in Text verpackt */
function jsonAusText(text: string): any | null {
  const versuche = [
    text,
    text.replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/, ""),
  ];
  const start = text.indexOf("{");
  const ende = text.lastIndexOf("}");
  if (start >= 0 && ende > start) versuche.push(text.slice(start, ende + 1));
  for (const v of versuche) {
    try {
      const j = JSON.parse(v.trim());
      if (j && typeof j === "object") return j;
    } catch { /* nächster Versuch */ }
  }
  return null;
}

async function firmenProfil(company_id: string): Promise<string> {
  const { data: f } = await admin.from("companies").select("name, branche, tonfall, ki_hinweise").eq("id", company_id).single();
  if (!f) throw new Error("Firma nicht gefunden");
  return [
    `Firma: ${f.name}`,
    f.branche && `Branche/Ort: ${f.branche}`,
    f.tonfall && `Tonfall: ${f.tonfall}`,
    f.ki_hinweise && `Wichtig/No-Gos:\n${f.ki_hinweise}`,
  ].filter(Boolean).join("\n");
}

const GRUNDREGELN = `Du arbeitest für eine kleine Social-Media-Agentur aus der Lausitz (Forst, Cottbus),
die für lokale Betriebe Kurzvideos (TikTok, Instagram Reels, YouTube Shorts) macht.
Schreibe auf Deutsch, natürlich und lokal, ohne übertriebene Werbesprache.
Erfinde keine Fakten, Preise, Termine oder Angebote, die nicht genannt wurden.
Halte dich an Tonfall und No-Gos der Firma. Antworte ausschließlich als JSON.`;

async function protokoll(company_id: string | null, art: string, eingabe: unknown, ausgabe: unknown, nutzer: string) {
  const { data } = await admin.from("ki_vorschlaege")
    .insert({ company_id, art, eingabe, ausgabe, erstellt_von: nutzer })
    .select("id").single();
  return data?.id as string | undefined;
}

async function transkribieren(dateiUrl: string) {
  const form = new FormData();
  form.append("model", TRANSKRIPT_MODELL);
  form.append("file_url", dateiUrl);
  form.append("timestamp_granularities", "segment");
  const res = await fetch(`${TRANSKRIPT_BASIS}/v1/audio/transcriptions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env("MISTRAL_API_KEY")}` },
    body: form,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Voxtral ${res.status}: ${text.slice(0, 300)}`);
  const r = JSON.parse(text);
  const segmente = (r.segments ?? []).map((s: any) => ({ start: Number(s.start), end: Number(s.end), text: String(s.text).trim() }))
    .filter((s: any) => s.text);
  return { text: String(r.text ?? "").trim(), segmente };
}

// ---------------------------------------------------------------------
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  try {
    // Nur Admins
    const nutzerClient = createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"), {
      global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    });
    const { data: { user } } = await nutzerClient.auth.getUser();
    const { data: istAdmin } = await nutzerClient.rpc("is_admin");
    if (!user || !istAdmin) return json({ error: "Nur für Admins" }, 403);

    const b = await req.json();

    switch (b.aktion) {
      case "caption": {
        const profil = await firmenProfil(b.company_id);
        let transkript = "";
        if (b.video_id) {
          const { data: v } = await admin.from("videos").select("transkript").eq("id", b.video_id).single();
          transkript = v?.transkript ?? "";
        }
        const ausgabe = await mistralJson(
          GRUNDREGELN,
          `${profil}\n\nVideo-Titel: ${b.titel}\n` +
            (b.notizen ? `Stichworte: ${b.notizen}\n` : "") +
            (transkript ? `Das wird im Video gesagt: ${transkript.slice(0, 2000)}\n` : "") +
            `\nSchreibe eine Caption für Instagram/TikTok: 1–3 kurze Sätze mit Aufhänger in der ersten Zeile, ` +
            `höchstens 1–2 passende Emojis, eine Handlungsaufforderung (z. B. vorbeikommen, folgen) und am Ende ` +
            `5–8 Hashtags (lokal + Thema). Insgesamt unter 600 Zeichen.\n` +
            `JSON: {"text": "...", "hashtags": ["#..."]}`,
        );
        const tags = (ausgabe.hashtags ?? []).map((h: string) => (h.startsWith("#") ? h : "#" + h)).join(" ");
        const caption = `${String(ausgabe.text ?? "").trim()}\n\n${tags}`.trim();
        const id = await protokoll(b.company_id, "caption", b, { caption }, user.id);
        return json({ caption, vorschlag_id: id });
      }

      case "drehaufgaben": {
        const profil = await firmenProfil(b.company_id);
        const anzahl = Math.min(10, Math.max(1, Number(b.anzahl) || 5));
        const ausgabe = await mistralJson(
          GRUNDREGELN,
          `${profil}\n\nAnlass/Thema: ${b.thema}\n\n` +
            `Schlage ${anzahl} Drehaufgaben vor, die Mitarbeiter des Betriebs SELBST mit dem Handy filmen können ` +
            `(einfach, 3–20 Sekunden pro Clip, ohne Profi-Technik). Pro Aufgabe:\n` +
            `- titel: kurz\n- anleitung: 2–4 nummerierte Schritte, konkret was gefilmt wird und wie (Nähe, Licht, Bewegung)\n` +
            `- sprechtext: was die Person in die Kamera sagt (1–3 kurze Sätze) oder "" wenn nichts gesprochen wird\n` +
            `- kamera: "anleitung" wenn gesprochen wird, sonst "handykamera"\n` +
            `- kamera_richtung: "vorne" wenn die Person spricht, sonst "hinten"\n- ziel_sekunden: Zahl\n` +
            `JSON: {"aufgaben": [{"titel": "", "anleitung": "", "sprechtext": "", "kamera": "", "kamera_richtung": "", "ziel_sekunden": 10}]}`,
        );
        const aufgaben = (ausgabe.aufgaben ?? []).slice(0, anzahl);
        const id = await protokoll(b.company_id, "drehaufgaben", b, { aufgaben }, user.id);
        return json({ aufgaben, vorschlag_id: id });
      }

      case "sprechtext": {
        const profil = await firmenProfil(b.company_id);
        const sek = Number(b.ziel_sekunden) || 10;
        const ausgabe = await mistralJson(
          GRUNDREGELN,
          `${profil}\n\nDrehaufgabe: ${b.titel}\n${b.anleitung ? `Anleitung: ${b.anleitung}\n` : ""}` +
            `\nSchreibe einen Sprechtext für den Teleprompter, den ein Mitarbeiter (kein Profi) in etwa ${sek} Sekunden ` +
            `locker in die Kamera sagt (ca. ${Math.round(sek * 2.3)} Wörter). Kurze Sätze, jeder Satz in eine eigene Zeile.\n` +
            `JSON: {"sprechtext": "..."}`,
        );
        const sprechtext = String(ausgabe.sprechtext ?? "").trim();
        const id = await protokoll(b.company_id, "sprechtext", b, { sprechtext }, user.id);
        return json({ sprechtext, vorschlag_id: id });
      }

      case "untertitel": {
        const { data: v } = await admin.from("videos").select("id, company_id, storage_path, in_supabase").eq("id", b.video_id).single();
        if (!v?.storage_path || !v.in_supabase) throw new Error("Die Videodatei ist nicht (mehr) im Online-Speicher");
        const { data: link } = await admin.storage.from("videos").createSignedUrl(v.storage_path, 900);
        if (!link) throw new Error("Link zur Videodatei konnte nicht erstellt werden");
        const t = await transkribieren(link.signedUrl);
        if (!t.segmente.length && !t.text) throw new Error("Im Video wurde keine Sprache erkannt");
        const srt = t.segmente.length ? srtAusSegmenten(t.segmente) : `1\n00:00:00,000 --> 00:00:05,000\n${t.text}\n`;
        await admin.from("videos").update({ transkript: t.text, untertitel_srt: srt }).eq("id", v.id);
        const id = await protokoll(v.company_id, "untertitel", { video_id: v.id }, { text: t.text }, user.id);
        return json({ transkript: t.text, untertitel_srt: srt, vorschlag_id: id });
      }

      case "feedback": {
        await admin.from("ki_vorschlaege").update({ uebernommen: !!b.uebernommen }).eq("id", b.vorschlag_id);
        return json({ ok: true });
      }

      default:
        return json({ error: "Unbekannte Aktion" }, 400);
    }
  } catch (e) {
    console.error(e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
