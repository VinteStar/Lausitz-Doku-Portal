import { supabase } from "./supabase";

export interface AufgabeIdee {
  titel: string;
  anleitung: string;
  sprechtext: string;
  kamera: "anleitung" | "handykamera";
  kamera_richtung: "vorne" | "hinten";
  ziel_sekunden: number;
}

type Anfrage =
  | { aktion: "caption"; company_id: string; titel: string; notizen?: string; video_id?: string }
  | { aktion: "drehaufgaben"; company_id: string; thema: string; anzahl: number }
  | { aktion: "sprechtext"; company_id: string; titel: string; anleitung?: string; ziel_sekunden?: number | null }
  | { aktion: "untertitel"; video_id: string }
  | { aktion: "feedback"; vorschlag_id: string; uebernommen: boolean };

/** Ruft die KI-Server-Funktion auf (nur für Admins). */
export async function ki<T = any>(anfrage: Anfrage): Promise<T & { vorschlag_id?: string }> {
  const { data, error } = await supabase.functions.invoke("ki", { body: anfrage });
  if (error) {
    // Fehlermeldung der Funktion auslesen, falls vorhanden
    let text = error.message;
    try {
      const body = await (error as any).context?.json?.();
      if (body?.error) text = body.error;
    } catch { /* egal */ }
    throw new Error(text);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

/** Merkt sich, ob ein Vorschlag benutzt wurde (für späteres Training). Fehler sind egal. */
export function kiFeedback(vorschlag_id: string | undefined, uebernommen: boolean) {
  if (!vorschlag_id) return;
  ki({ aktion: "feedback", vorschlag_id, uebernommen }).catch(() => {});
}
