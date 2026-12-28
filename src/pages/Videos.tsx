import { FormEvent, useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import type { Plattform, Video, VideoStatus } from "../lib/types";
import { PLATTFORM_NAME, PLATTFORMEN, STATUS_TEXT } from "../lib/types";
import { dateiPfad, datumZeit, fehlerText, link, vonLokal, zuLokal } from "../lib/helfer";
import { hochladenMitFortschritt } from "../lib/upload";
import { ki, kiFeedback } from "../lib/ki";
import Meldung from "../components/Meldung";
import ArchivStatus from "../components/ArchivStatus";
import SchnittStatus from "../components/SchnittStatus";
import type { BereichProps } from "./Firma";

const FILTER: { name: string; status: VideoStatus[] }[] = [
  { name: "Aktuell", status: ["entwurf", "zur_freigabe", "aenderung", "freigegeben", "geplant", "wird_veroeffentlicht", "fehler"] },
  { name: "Veröffentlicht", status: ["veroeffentlicht"] },
];

export default function Videos({ companyId, istAdmin }: BereichProps) {
  const [videos, setVideos] = useState<Video[]>([]);
  const [filter, setFilter] = useState(0);
  const [fehler, setFehler] = useState("");

  async function laden() {
    const { data, error } = await supabase
      .from("videos")
      .select("*, publications(*)")
      .eq("company_id", companyId)
      .order("created_at", { ascending: false });
    if (error) setFehler(fehlerText(error));
    setVideos((data ?? []) as Video[]);
  }

  useEffect(() => {
    laden();
  }, [companyId]);

  const sichtbar = videos.filter((v) => FILTER[filter].status.includes(v.status));

  return (
    <>
      {istAdmin && <SchnittStatus companyId={companyId} fertig={laden} />}
      {istAdmin && <VideoFormular companyId={companyId} fertig={laden} />}
      <Meldung text={fehler} />

      <div className="zeile zwischen">
        <h2>Videos</h2>
        <div className="reiter klein">
          {FILTER.map((f, i) => (
            <button key={f.name} className={i === filter ? "aktiv" : ""} onClick={() => setFilter(i)}>{f.name}</button>
          ))}
        </div>
      </div>

      {sichtbar.length === 0 && <p className="leise">Hier ist noch nichts.</p>}
      <div className="stapel">
        {sichtbar.map((v) => (
          <VideoKarte key={v.id} video={v} istAdmin={istAdmin} geaendert={laden} />
        ))}
      </div>
    </>
  );
}

// ---------------------------------------------------------------------
function VideoKarte({ video: v, istAdmin, geaendert }: { video: Video; istAdmin: boolean; geaendert: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const [bearbeiten, setBearbeiten] = useState(false);
  const [aenderungText, setAenderungText] = useState("");
  const [zeigeAenderung, setZeigeAenderung] = useState(false);
  const [fehler, setFehler] = useState("");
  const [kopiert, setKopiert] = useState(false);
  const [kiLaeuft, setKiLaeuft] = useState(false);
  const imSpeicher = !!v.storage_path && v.in_supabase;

  async function ansehen() {
    if (imSpeicher) setUrl(await link("videos", v.storage_path!));
  }

  async function untertitelErstellen() {
    setFehler("");
    setKiLaeuft(true);
    try {
      await ki({ aktion: "untertitel", video_id: v.id });
      geaendert();
    } catch (e) {
      setFehler(fehlerText(e));
    } finally {
      setKiLaeuft(false);
    }
  }

  function srtHerunterladen() {
    if (!v.untertitel_srt) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([v.untertitel_srt], { type: "application/x-subrip" }));
    a.download = `${v.titel.replace(/[^\p{L}\p{N} _-]/gu, "").trim() || "untertitel"}.srt`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  async function setze(felder: Partial<Video>) {
    setFehler("");
    const { error } = await supabase.from("videos").update(felder).eq("id", v.id);
    if (error) setFehler(fehlerText(error));
    else geaendert();
  }

  async function bestaetigen() {
    setFehler("");
    const { data, error } = await supabase.rpc("video_bestaetigen", { p_video: v.id });
    if (error) return setFehler(fehlerText(error));
    if (data === "zur_freigabe") alert("Das Video wartet jetzt auf die Freigabe des Kunden.");
    geaendert();
  }

  async function neuSchneiden() {
    const wunsch = prompt("Was soll die KI anders machen? (z. B. „kürzer“, „ohne den zweiten Satz“, „mit dem Ofen-Clip anfangen“)");
    if (wunsch === null) return;
    setFehler("");
    const { error } = await supabase.rpc("schnitt_anfordern", { p_task: v.task_id, p_wunsch: wunsch || null, p_vorlage: v.id });
    if (error) return setFehler(fehlerText(error));
    alert("Die KI schneidet neu. Das dauert ein paar Minuten, oben siehst du den Fortschritt.");
    geaendert();
  }

  async function freigabe(ok: boolean) {
    setFehler("");
    const { error } = await supabase.rpc("video_freigabe", { p_video: v.id, p_ok: ok, p_feedback: ok ? null : aenderungText });
    if (error) setFehler(fehlerText(error));
    else geaendert();
  }

  async function herunterladen() {
    if (!imSpeicher) return;
    const { data } = await supabase.storage.from("videos").createSignedUrl(v.storage_path!, 600, { download: true });
    if (data) window.location.href = data.signedUrl;
  }

  async function textKopieren() {
    await navigator.clipboard.writeText(v.caption);
    setKopiert(true);
    setTimeout(() => setKopiert(false), 2000);
  }

  async function loeschen() {
    const hinweis = v.archiv_status === "archiviert" ? "\n\nDie Kopie auf dem NAS bleibt erhalten." : "";
    if (!confirm(`Video "${v.titel}" löschen?${hinweis}`)) return;
    if (imSpeicher) await supabase.storage.from("videos").remove([v.storage_path!]);
    await supabase.from("videos").delete().eq("id", v.id);
    geaendert();
  }

  function planen() {
    if (!v.plattformen.length || !v.geplant_fuer) {
      setFehler("Bitte zuerst unter „Bearbeiten“ Plattformen und Zeitpunkt festlegen.");
      return;
    }
    setze({ status: "geplant" });
  }

  if (bearbeiten) {
    return <VideoFormular companyId={v.company_id} video={v} fertig={() => { setBearbeiten(false); geaendert(); }} abbrechen={() => setBearbeiten(false)} />;
  }

  const darfBearbeiten = istAdmin && !["wird_veroeffentlicht", "veroeffentlicht"].includes(v.status);

  return (
    <article className="karte video">
      <div className="zeile zwischen">
        <h3>{v.ki_erstellt && <span title="Von der KI geschnitten">🤖 </span>}{v.titel}</h3>
        <span className={`status s-${v.status}`}>{STATUS_TEXT[v.status]}</span>
      </div>

      <div className="video-raster">
        <div className="vorschau">
          {url ? (
            <video src={url} controls playsInline />
          ) : (
            <button className="vorschau-knopf" onClick={ansehen} disabled={!imSpeicher}>
              {imSpeicher ? "Ansehen" : v.storage_path ? "Nur noch im NAS-Archiv" : "Noch keine Datei"}
            </button>
          )}
        </div>

        <div>
          <p className="caption">{v.caption || <span className="leise">Kein Text</span>}</p>
          <p className="klein">
            <strong>Plattformen:</strong> {v.plattformen.length ? v.plattformen.map((p) => PLATTFORM_NAME[p]).join(", ") : "–"}
            <br />
            <strong>Geplant für:</strong> {datumZeit(v.geplant_fuer)}
            {istAdmin && v.storage_path && (
              <>
                <br />
                <strong>Archiv:</strong> <ArchivStatus status={v.archiv_status} inSupabase={v.in_supabase} nasPfad={v.nas_pfad} />
              </>
            )}
          </p>

          {v.feedback && (
            <div className={`meldung ${v.status === "fehler" ? "fehler" : "info"}`}>
              <strong>{v.status === "fehler" ? "Fehler:" : "Rückmeldung:"}</strong> {v.feedback}
            </div>
          )}

          {!!v.publications?.length && (
            <ul className="liste klein">
              {v.publications.map((p) => (
                <li key={p.id}>
                  {PLATTFORM_NAME[p.plattform]}:{" "}
                  {p.status === "ok" ? (
                    p.externe_url ? <a href={p.externe_url} target="_blank" rel="noreferrer">✓ ansehen</a> : "✓ hochgeladen"
                  ) : p.status === "fehler" ? (
                    <span className="rot-text">✗ {p.fehler}</span>
                  ) : (
                    "läuft …"
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <Meldung text={fehler} />

      {/* ---- Kunde: Freigabe ---- */}
      {!istAdmin && v.status === "zur_freigabe" && (
        <div className="freigabe">
          {!zeigeAenderung ? (
            <div className="zeile">
              <button className="knopf gruen" onClick={() => freigabe(true)}>✓ Passt, freigeben</button>
              <button className="knopf zweit" onClick={() => setZeigeAenderung(true)}>Änderung wünschen</button>
            </div>
          ) : (
            <>
              <label>
                Was soll anders sein?
                <textarea rows={3} value={aenderungText} onChange={(e) => setAenderungText(e.target.value)} />
              </label>
              <div className="zeile">
                <button className="knopf" disabled={!aenderungText.trim()} onClick={() => freigabe(false)}>Absenden</button>
                <button className="knopf zweit" onClick={() => setZeigeAenderung(false)}>Abbrechen</button>
              </div>
            </>
          )}
        </div>
      )}

      {/* ---- Admin: Aktionen ---- */}
      {istAdmin && (
        <div className="zeile umbruch aktionen">
          {(v.status === "entwurf" || v.status === "aenderung") && (
            <>
              <button className="knopf gruen" disabled={!v.storage_path} onClick={bestaetigen} title="Wird automatisch zur nächsten Standard-Uhrzeit gepostet (bzw. an den Kunden zur Freigabe geschickt, falls eingestellt)">
                ✓ Passt
              </button>
              {v.ki_erstellt && v.task_id && (
                <button className="knopf zweit" onClick={neuSchneiden}>🔁 Neu schneiden</button>
              )}
            </>
          )}
          {v.status === "freigegeben" && <button className="knopf" onClick={planen}>⏰ Automatisch posten</button>}
          {v.status === "geplant" && <button className="knopf zweit" onClick={() => setze({ status: "freigegeben" })}>Planung stoppen</button>}
          {v.status === "fehler" && (
            <button className="knopf" onClick={() => setze({ status: "geplant", geplant_fuer: new Date().toISOString(), feedback: null })}>
              ↻ Erneut versuchen
            </button>
          )}
          {["freigegeben", "geplant", "fehler"].includes(v.status) && (
            <button className="knopf zweit" onClick={() => setze({ status: "veroeffentlicht" })}>Manuell gepostet ✓</button>
          )}
          {imSpeicher && <button className="knopf zweit" onClick={herunterladen}>⬇ Herunterladen</button>}
          {imSpeicher && (
            <button className="knopf zweit" onClick={untertitelErstellen} disabled={kiLaeuft}>
              {kiLaeuft ? "KI hört zu …" : v.untertitel_srt ? "✨ Untertitel neu" : "✨ Untertitel erstellen"}
            </button>
          )}
          {v.untertitel_srt && <button className="knopf zweit" onClick={srtHerunterladen}>⬇ Untertitel (.srt)</button>}
          <button className="knopf zweit" onClick={textKopieren}>{kopiert ? "Kopiert!" : "Text kopieren"}</button>
          {darfBearbeiten && <button className="knopf zweit" onClick={() => setBearbeiten(true)}>Bearbeiten</button>}
          <button className="knopf gefahr" onClick={loeschen}>Löschen</button>
        </div>
      )}
    </article>
  );
}

// ---------------------------------------------------------------------
function VideoFormular({ companyId, video, fertig, abbrechen }: {
  companyId: string; video?: Video; fertig: () => void; abbrechen?: () => void;
}) {
  const [titel, setTitel] = useState(video?.titel ?? "");
  const [caption, setCaption] = useState(video?.caption ?? "");
  const [plattformen, setPlattformen] = useState<Plattform[]>(video?.plattformen ?? ["instagram", "tiktok"]);
  const [geplant, setGeplant] = useState(zuLokal(video?.geplant_fuer ?? null));
  const [datei, setDatei] = useState<File | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const [fortschritt, setFortschritt] = useState(0);
  const [fehler, setFehler] = useState("");
  const [notizen, setNotizen] = useState("");
  const [kiLaeuft, setKiLaeuft] = useState(false);
  const [kiId, setKiId] = useState<string>();
  const [kiText, setKiText] = useState<string>();

  async function captionVorschlagen() {
    if (!titel.trim()) return setFehler("Bitte zuerst einen Titel eingeben.");
    setFehler("");
    setKiLaeuft(true);
    try {
      const r = await ki<{ caption: string }>({
        aktion: "caption", company_id: companyId, titel, notizen: notizen || undefined, video_id: video?.id,
      });
      setCaption(r.caption);
      setKiId(r.vorschlag_id);
      setKiText(r.caption);
    } catch (e) {
      setFehler(fehlerText(e));
    } finally {
      setKiLaeuft(false);
    }
  }

  const umschalten = (p: Plattform) =>
    setPlattformen((alt) => (alt.includes(p) ? alt.filter((x) => x !== p) : [...alt, p]));

  async function absenden(e: FormEvent) {
    e.preventDefault();
    setFehler("");
    setLaeuft(true);
    try {
      let storage_path = video?.storage_path ?? null;
      if (datei) {
        const neu = dateiPfad(companyId, datei);
        await hochladenMitFortschritt("videos", neu, datei, setFortschritt);
        if (storage_path) await supabase.storage.from("videos").remove([storage_path]);
        storage_path = neu;
      }
      const felder = { titel, caption, plattformen, geplant_fuer: vonLokal(geplant), storage_path };
      const { error } = video
        ? await supabase.from("videos").update(felder).eq("id", video.id)
        : await supabase.from("videos").insert({ ...felder, company_id: companyId });
      if (error) throw error;
      // Merken, ob der KI-Text (fast) unverändert benutzt wurde
      if (kiId) kiFeedback(kiId, caption.trim() === kiText?.trim());

      if (!video) {
        setTitel("");
        setCaption("");
        setGeplant("");
        setDatei(null);
        (e.target as HTMLFormElement).reset();
      }
      fertig();
    } catch (err) {
      setFehler(fehlerText(err));
    } finally {
      setLaeuft(false);
    }
  }

  const inhalt = (
    <form onSubmit={absenden}>
      <label>Titel (intern, bei YouTube der Videotitel)<input value={titel} onChange={(e) => setTitel(e.target.value)} required /></label>
      <label>
        <span className="zeile zwischen">
          <span>Beschreibung / Caption mit Hashtags</span>
          <button type="button" className="knopf klein zweit" onClick={captionVorschlagen} disabled={kiLaeuft}>
            {kiLaeuft ? "KI denkt …" : "✨ Vorschlagen"}
          </button>
        </span>
        <input
          className="klein"
          value={notizen}
          onChange={(e) => setNotizen(e.target.value)}
          placeholder="Stichworte für die KI (optional), z. B. „Stollen ab heute, nur solange Vorrat reicht“"
        />
        <textarea rows={5} value={caption} onChange={(e) => setCaption(e.target.value)} />
        <span className="leise klein">{caption.length} Zeichen (Instagram max. 2.200)</span>
      </label>
      <label>
        {video?.storage_path ? "Videodatei ersetzen (optional)" : "Fertiges Video"}
        <input type="file" accept="video/mp4,video/quicktime,video/*" onChange={(e) => setDatei(e.target.files?.[0] ?? null)} required={!video} />
      </label>
      <fieldset>
        <legend>Posten auf</legend>
        {PLATTFORMEN.map((p) => (
          <label key={p} className="schalter">
            <input type="checkbox" checked={plattformen.includes(p)} onChange={() => umschalten(p)} /> {PLATTFORM_NAME[p]}
          </label>
        ))}
      </fieldset>
      <label>Veröffentlichen am<input type="datetime-local" value={geplant} onChange={(e) => setGeplant(e.target.value)} /></label>
      <Meldung text={fehler} />
      <div className="zeile">
        <button className="knopf" disabled={laeuft}>
          {laeuft ? (datei ? `Lädt hoch … ${fortschritt} %` : "Speichert …") : video ? "Speichern" : "Video anlegen"}
        </button>
        {abbrechen && <button type="button" className="knopf zweit" onClick={abbrechen}>Abbrechen</button>}
      </div>
    </form>
  );

  return video ? (
    <article className="karte"><h3>Video bearbeiten</h3>{inhalt}</article>
  ) : (
    <details className="karte">
      <summary><strong>+ Fertiges Video hochladen</strong></summary>
      {inhalt}
    </details>
  );
}
