import type { Pruefung } from "./types";

/** Mindestwerte für einen brauchbaren Clip */
export const GRENZEN = {
  minKurzeSeite: 720,   // unter 720p wird es auf großen Handys unscharf
  gutKurzeSeite: 1080,
  minDauer: 2,          // Sekunden
  maxDauer: 180,
  dunkel: 60,           // mittlere Helligkeit 0–255
  hell: 225,
  maxBytes: 50 * 1024 * 1024, // Upload-Limit im Supabase-Gratis-Tarif
};

/** Mittlere Helligkeit eines Bildes (0–255), aus einem kleinen Ausschnitt berechnet */
export function helligkeitVon(quelle: CanvasImageSource, breite: number, hoehe: number, canvas?: HTMLCanvasElement): number {
  const c = canvas ?? document.createElement("canvas");
  const w = 48;
  const h = Math.max(1, Math.round((hoehe / Math.max(1, breite)) * w));
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(quelle, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h).data;
  let summe = 0;
  for (let i = 0; i < px.length; i += 4) summe += 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
  return summe / (px.length / 4);
}

function warte(el: HTMLVideoElement, ereignis: string, ms = 8000) {
  return new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("Zeitüberschreitung")), ms);
    el.addEventListener(ereignis, () => { clearTimeout(t); resolve(); }, { once: true });
  });
}

/**
 * Prüft einen fertigen Clip (Datei oder Aufnahme) direkt im Browser:
 * Hochkant? Auflösung? Länge? Helligkeit?
 */
export async function pruefeVideo(datei: Blob, zielSekunden?: number | null): Promise<Pruefung> {
  const warnungen: string[] = [];
  if (datei.size > GRENZEN.maxBytes) {
    warnungen.push(`Die Datei ist ${(datei.size / 1024 / 1024).toFixed(0)} MB groß (Limit 50 MB). Bitte in 1080p statt 4K filmen oder kürzer.`);
  }

  // Fotos: nur Format prüfen
  if (datei.type.startsWith("image/")) {
    const bild = await createImageBitmap(datei);
    const p: Pruefung = { breite: bild.width, hoehe: bild.height, dauer: 0, helligkeit: helligkeitVon(bild, bild.width, bild.height), warnungen };
    if (bild.width > bild.height) warnungen.push("Das Foto ist quer. Bitte hochkant aufnehmen.");
    return p;
  }

  const url = URL.createObjectURL(datei);
  const v = document.createElement("video");
  v.muted = true;
  v.playsInline = true;
  v.preload = "auto";
  v.src = url;

  try {
    await warte(v, "loadedmetadata");
    let dauer = v.duration;
    // Aufnahmen aus dem Browser (webm) haben manchmal keine Dauer -> nachrechnen
    if (!isFinite(dauer)) {
      v.currentTime = 1e9;
      await warte(v, "seeked").catch(() => {});
      dauer = v.duration;
      v.currentTime = 0;
    }
    const breite = v.videoWidth;
    const hoehe = v.videoHeight;

    // Helligkeit an 3 Stellen messen
    const werte: number[] = [];
    const canvas = document.createElement("canvas");
    for (const anteil of [0.2, 0.5, 0.8]) {
      try {
        v.currentTime = Math.max(0.1, (isFinite(dauer) ? dauer : 3) * anteil);
        await warte(v, "seeked", 4000);
        werte.push(helligkeitVon(v, breite, hoehe, canvas));
      } catch { /* manche Formate erlauben kein Springen */ }
    }
    const helligkeit = werte.length ? werte.reduce((a, b) => a + b, 0) / werte.length : null;

    if (breite > hoehe) warnungen.push("Das Video ist quer. Für TikTok, Reels und Shorts bitte hochkant filmen.");
    const kurz = Math.min(breite, hoehe);
    if (kurz && kurz < GRENZEN.minKurzeSeite) warnungen.push(`Niedrige Auflösung (${breite}×${hoehe}). Besser die normale Handykamera benutzen.`);
    if (isFinite(dauer) && dauer < GRENZEN.minDauer) warnungen.push("Der Clip ist sehr kurz (unter 2 Sekunden).");
    if (isFinite(dauer) && dauer > GRENZEN.maxDauer) warnungen.push("Der Clip ist sehr lang (über 3 Minuten). Kürzere Clips sind leichter zu schneiden.");
    if (zielSekunden && isFinite(dauer) && dauer < zielSekunden * 0.6) warnungen.push(`Gewünscht waren etwa ${zielSekunden} Sekunden.`);
    if (helligkeit !== null && helligkeit < GRENZEN.dunkel) warnungen.push("Das Video ist ziemlich dunkel. Mehr Licht hilft sehr (z. B. zum Fenster drehen).");
    if (helligkeit !== null && helligkeit > GRENZEN.hell) warnungen.push("Das Video ist sehr hell bzw. überbelichtet.");

    return { breite, hoehe, dauer: isFinite(dauer) ? Math.round(dauer * 10) / 10 : 0, helligkeit: helligkeit && Math.round(helligkeit), warnungen };
  } catch {
    return { breite: 0, hoehe: 0, dauer: 0, helligkeit: null, warnungen: ["Das Video konnte nicht geprüft werden (Format wird vom Browser nicht unterstützt). Es wird trotzdem hochgeladen."] };
  } finally {
    URL.revokeObjectURL(url);
  }
}
