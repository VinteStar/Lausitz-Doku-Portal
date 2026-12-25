import { Fragment, useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import type { RawClip, Task } from "../lib/types";
import { datumZeit, groesse } from "../lib/helfer";
import ArchivStatus from "../components/ArchivStatus";
import type { BereichProps } from "./Firma";

/** Nur für Admins: alles Rohmaterial, das der Kunde hochgeladen hat. */
export default function Rohclips({ companyId }: BereichProps) {
  const [clips, setClips] = useState<(RawClip & { url?: string })[]>([]);
  const [aufgaben, setAufgaben] = useState<Record<string, string>>({});
  const [offen, setOffen] = useState<string | null>(null);

  async function laden() {
    const [{ data: c }, { data: t }] = await Promise.all([
      supabase.from("raw_clips").select("*").eq("company_id", companyId).order("created_at", { ascending: false }),
      supabase.from("tasks").select("id,titel").eq("company_id", companyId),
    ]);
    const liste = (c ?? []) as RawClip[];
    const imSpeicher = liste.filter((x) => x.in_supabase);
    const { data: links } = imSpeicher.length
      ? await supabase.storage.from("rohclips").createSignedUrls(imSpeicher.map((x) => x.storage_path), 3600, { download: true })
      : { data: [] };
    const linkVon = new Map(imSpeicher.map((x, i) => [x.id, links?.[i]?.signedUrl ?? undefined]));
    setClips(liste.map((x) => ({ ...x, url: linkVon.get(x.id) })));
    setAufgaben(Object.fromEntries(((t ?? []) as Pick<Task, "id" | "titel">[]).map((a) => [a.id, a.titel])));
  }

  useEffect(() => {
    laden();
  }, [companyId]);

  async function loeschen(c: RawClip) {
    const hinweis = c.archiv_status === "archiviert" ? "\n\nDie Kopie auf dem NAS bleibt erhalten." : "";
    if (!confirm(`"${c.dateiname}" löschen?${hinweis}`)) return;
    if (c.in_supabase) await supabase.storage.from("rohclips").remove([c.storage_path]);
    await supabase.from("raw_clips").delete().eq("id", c.id);
    laden();
  }

  // Nach Aufgabe gruppieren
  const gruppen = new Map<string, typeof clips>();
  for (const c of clips) {
    const k = c.task_id ? aufgaben[c.task_id] ?? "Gelöschte Aufgabe" : "Ohne Aufgabe";
    gruppen.set(k, [...(gruppen.get(k) ?? []), c]);
  }

  return (
    <>
      <h2>Rohmaterial</h2>
      <p className="leise klein">
        Neue Clips kopiert der Raspberry Pi automatisch aufs NAS. Nach einiger Zeit werden sie hier aus dem
        Online-Speicher gelöscht und liegen dann nur noch auf dem NAS (Pfad mit der Maus über „auf dem NAS“).
      </p>
      {clips.length === 0 && <p className="leise">Noch nichts hochgeladen.</p>}
      {[...gruppen.entries()].map(([titel, liste]) => (
        <section key={titel} className="karte">
          <h3>{titel} <span className="leise klein">({liste.length})</span></h3>
          <div className="scroll">
            <table className="tabelle">
              <tbody>
                {liste.map((c) => (
                  <Fragment key={c.id}>
                    <tr>
                      <td>
                        {c.dateiname}
                        {!!c.pruefung?.warnungen?.length && (
                          <button className="link-knopf" onClick={() => setOffen(offen === c.id ? null : c.id)} title="Hinweise aus der Prüfung">
                            {" "}⚠️ {c.pruefung.warnungen.length}
                          </button>
                        )}
                        <div className="leise klein">
                          {c.pruefung?.breite ? `${c.pruefung.breite}×${c.pruefung.hoehe} · ${c.pruefung.dauer} s · ` : ""}
                          {groesse(c.groesse)} · {datumZeit(c.created_at)}
                        </div>
                      </td>
                      <td><ArchivStatus status={c.archiv_status} inSupabase={c.in_supabase} nasPfad={c.nas_pfad} /></td>
                      <td className="rechts">
                        {c.url && <a className="knopf klein zweit" href={c.url}>Herunterladen</a>}{" "}
                        <button className="knopf klein gefahr" onClick={() => loeschen(c)}>Löschen</button>
                      </td>
                    </tr>
                    {(offen === c.id || c.archiv_status === "fehler") && (
                      <tr>
                        <td colSpan={3} className="klein">
                          {c.pruefung?.warnungen?.map((w) => <div key={w}>⚠️ {w}</div>)}
                          {c.archiv_fehler && <div className="rot-text">Archiv: {c.archiv_fehler}</div>}
                          {c.nas_pfad && <div className="leise">NAS: <code>{c.nas_pfad}</code></div>}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </>
  );
}
