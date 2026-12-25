import { supabase } from "./supabase";

/**
 * Lädt eine Datei mit Fortschrittsanzeige in einen Supabase-Bucket.
 * (supabase-js kann keinen Fortschritt melden, darum per XMLHttpRequest
 * auf eine signierte Upload-Adresse.)
 */
export async function hochladenMitFortschritt(
  bucket: string,
  pfad: string,
  datei: Blob,
  fortschritt?: (prozent: number) => void,
): Promise<void> {
  const { data, error } = await supabase.storage.from(bucket).createSignedUploadUrl(pfad);
  if (error || !data) throw error ?? new Error("Upload-Adresse konnte nicht erstellt werden");

  const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", data.signedUrl);
    xhr.setRequestHeader("apikey", key);
    xhr.setRequestHeader("x-upsert", "false");
    xhr.setRequestHeader("content-type", datei.type || "application/octet-stream");
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && fortschritt) fortschritt(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else {
        let text = xhr.responseText;
        try { text = JSON.parse(text).message ?? text; } catch { /* egal */ }
        if (xhr.status === 413) text = "Datei zu groß für den Speicher (Größenlimit in Supabase prüfen)";
        reject(new Error(`Upload fehlgeschlagen (${xhr.status}): ${text}`));
      }
    };
    xhr.onerror = () => reject(new Error("Keine Verbindung – bitte Internet prüfen und erneut versuchen"));
    xhr.send(datei);
  });
}
