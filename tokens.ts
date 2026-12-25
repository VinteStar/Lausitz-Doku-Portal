import { admin } from "./basis.ts";
import { adapter, Plattform } from "./plattformen.ts";

export interface Verbindung {
  id: string;
  company_id: string;
  plattform: Plattform;
  externe_konto_id: string;
}

/** Liefert ein gültiges Zugangs-Token und erneuert es bei Bedarf. */
export async function gueltigesToken(v: Verbindung): Promise<string> {
  const { data: t, error } = await admin
    .from("platform_tokens")
    .select("*")
    .eq("connection_id", v.id)
    .single();
  if (error || !t) throw new Error(`Keine Zugangsdaten für ${v.plattform} – Konto neu verbinden`);

  const a = adapter[v.plattform];
  const ablauf = t.laeuft_ab ? new Date(t.laeuft_ab).getTime() : Infinity;
  if (ablauf - Date.now() > a.erneuernVorAblauf) return t.access_token;

  const neu = await a.erneuern(t);
  await admin.from("platform_tokens").update(neu).eq("connection_id", v.id);
  return neu.access_token;
}
