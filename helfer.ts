import { supabase } from "./supabase";

export const datum = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" }) : "–";

export const datumZeit = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })
    : "–";

export const zahl = (n: number | null | undefined) => (n == null ? "–" : n.toLocaleString("de-DE"));

export const groesse = (bytes: number | null | undefined) => {
  if (!bytes) return "";
  if (bytes > 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
};

/** ISO-Zeit -> Wert für <input type="datetime-local"> */
export const zuLokal = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export const vonLokal = (wert: string) => (wert ? new Date(wert).toISOString() : null);

/** Sicherer Dateiname für den Speicher */
export const dateiPfad = (ordner: string, datei: File) => {
  const endung = datei.name.includes(".") ? datei.name.split(".").pop()!.toLowerCase() : "mp4";
  return `${ordner}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${endung}`;
};

/** Zeitlich begrenzter Link auf eine private Datei */
export async function link(bucket: string, pfad: string, sekunden = 3600) {
  const { data } = await supabase.storage.from(bucket).createSignedUrl(pfad, sekunden);
  return data?.signedUrl ?? null;
}

export function fehlerText(e: unknown) {
  if (!e) return "";
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message;
  const m = (e as { message?: string }).message;
  return m ?? JSON.stringify(e);
}
