// Untertitel im SRT-Format aus den Zeitabschnitten der Spracherkennung

function zeit(s: number) {
  const ms = Math.max(0, Math.round(s * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const sek = Math.floor((ms % 60000) / 1000);
  const rest = ms % 1000;
  const p = (n: number, l = 2) => String(n).padStart(l, "0");
  return `${p(h)}:${p(m)}:${p(sek)},${p(rest, 3)}`;
}

/** Text auf höchstens 2 Zeilen à ~38 Zeichen umbrechen (gut lesbar auf dem Handy) */
function umbrechen(text: string, max = 38): string[] {
  const woerter = text.trim().split(/\s+/);
  const zeilen: string[] = [];
  let z = "";
  for (const w of woerter) {
    if ((z + " " + w).trim().length > max && z) {
      zeilen.push(z);
      z = w;
    } else z = (z + " " + w).trim();
  }
  if (z) zeilen.push(z);
  return zeilen;
}

export function srtAusSegmenten(segmente: { start: number; end: number; text: string }[]): string {
  const bloecke: { start: number; end: number; text: string }[] = [];
  for (const s of segmente) {
    const zeilen = umbrechen(s.text);
    // Lange Segmente in Stücke à 2 Zeilen teilen, Zeit anteilig verteilen
    const stuecke: string[] = [];
    for (let i = 0; i < zeilen.length; i += 2) stuecke.push(zeilen.slice(i, i + 2).join("\n"));
    const dauer = (s.end - s.start) / Math.max(1, stuecke.length);
    stuecke.forEach((t, i) => bloecke.push({ start: s.start + i * dauer, end: s.start + (i + 1) * dauer, text: t }));
  }
  return bloecke.map((b, i) => `${i + 1}\n${zeit(b.start)} --> ${zeit(b.end)}\n${b.text}\n`).join("\n");
}
