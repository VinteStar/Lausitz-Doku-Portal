import { FormEvent, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import type { Pruefung, Task } from "../lib/types";
import { dateiPfad, datum, fehlerText } from "../lib/helfer";
import { pruefeVideo } from "../lib/pruefung";
import { hochladenMitFortschritt } from "../lib/upload";
import { ki, kiFeedback, type AufgabeIdee } from "../lib/ki";
import Meldung from "../components/Meldung";
import SchnittStatus from "../components/SchnittStatus";
import type { BereichProps } from "./Firma";

export default function Aufgaben({ companyId, istAdmin }: BereichProps) {
  const [aufgaben, setAufgaben] = useState<Task[]>([]);
  const [anzahlClips, setAnzahlClips] = useState<Record<string, number>>({});
  const [fehler, setFehler] = useState("");
  const [alleZeigen, setAlleZeigen] = useState(false);

  async function laden() {
    const [{ data: t }, { data: c }] = await Promise.all([
      supabase.from("tasks").select("*").eq("company_id", companyId)
        .order("erledigt").order("faellig_am", { nullsFirst: false }),
      supabase.from("raw_clips").select("task_id").eq("company_id", companyId),
    ]);
    setAufgaben((t ?? []) as Task[]);
    const z: Record<string, number> = {};
    for (const r of c ?? []) if (r.task_id) z[r.task_id] = (z[r.task_id] ?? 0) + 1;
    setAnzahlClips(z);
  }

  useEffect(() => {
    laden();
  }, [companyId]);

  const sichtbar = alleZeigen ? aufgaben : aufgaben.filter((a) => !a.erledigt);

  return (
    <>
      {istAdmin && (
        <>
          <SchnittStatus companyId={companyId} />
          <AufgabeFormular companyId={companyId} fertig={laden} />
          <KiIdeen companyId={companyId} fertig={laden} />
        </>
      )}
      <Meldung text={fehler} />

      <div className="zeile zwischen">
        <h2>Drehaufgaben</h2>
        <label className="schalter">
          <input type="checkbox" checked={alleZeigen} onChange={(e) => setAlleZeigen(e.target.checked)} /> erledigte zeigen
        </label>
      </div>

      {sichtbar.length === 0 && <p className="leise">Keine offenen Aufgaben.</p>}
      <div className="stapel">
        {sichtbar.map((a) => (
          <AufgabeKarte
            key={a.id}
            aufgabe={a}
            clips={anzahlClips[a.id] ?? 0}
            istAdmin={istAdmin}
            geaendert={laden}
            fehler={setFehler}
          />
        ))}
      </div>
    </>
  );
}

// ---------------------------------------------------------------------
function AufgabeKarte({ aufgabe, clips, istAdmin, geaendert, fehler }: {
  aufgabe: Task; clips: number; istAdmin: boolean; geaendert: () => void; fehler: (t: string) => void;
}) {
  const { session } = useAuth();
  const navigate = useNavigate();
  const input = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState("");
  const [warnungen, setWarnungen] = useState<{ datei: File; pruefung: Pruefung }[]>([]);
  const [bearbeiten, setBearbeiten] = useState(false);

  async function hochladenEine(datei: File, pruefung: Pruefung | null) {
    const pfad = dateiPfad(`${aufgabe.company_id}/${aufgabe.id}`, datei);
    await hochladenMitFortschritt("rohclips", pfad, datei, (p) => setStatus(`Lade „${datei.name}“ hoch … ${p} %`));
    const { error } = await supabase.from("raw_clips").insert({
      company_id: aufgabe.company_id,
      task_id: aufgabe.id,
      storage_path: pfad,
      dateiname: datei.name,
      groesse: datei.size,
      hochgeladen_von: session?.user.id,
      pruefung,
    });
    if (error) throw error;
  }

  /** Handykamera-Weg: erst prüfen, bei Problemen nachfragen, dann hochladen */
  async function dateienGewaehlt(dateien: FileList | null) {
    if (!dateien?.length) return;
    fehler("");
    const probleme: { datei: File; pruefung: Pruefung }[] = [];
    let fertig = 0;
    try {
      for (const datei of Array.from(dateien)) {
        setStatus(`Prüfe „${datei.name}“ …`);
        const p = await pruefeVideo(datei, aufgabe.ziel_sekunden);
        if (p.warnungen.length) {
          probleme.push({ datei, pruefung: p });
          continue;
        }
        await hochladenEine(datei, p);
        fertig++;
      }
      setStatus(fertig ? `✓ ${fertig} Clip(s) hochgeladen` : "");
    } catch (e) {
      fehler(fehlerText(e));
      setStatus("");
    }
    setWarnungen(probleme);
    if (input.current) input.current.value = "";
    geaendert();
  }

  async function trotzdemHochladen() {
    try {
      for (const w of warnungen) await hochladenEine(w.datei, w.pruefung);
      setStatus(`✓ ${warnungen.length} Clip(s) hochgeladen`);
      setWarnungen([]);
      geaendert();
    } catch (e) {
      fehler(fehlerText(e));
    }
  }

  async function abhaken(erledigt: boolean) {
    const { error } = await supabase.rpc("aufgabe_erledigt", { p_task: aufgabe.id, p_erledigt: erledigt });
    if (error) fehler(fehlerText(error));
    // Fertig gefilmt -> KI soll gleich schneiden (falls es neue Clips gibt)
    if (erledigt && clips > 0) await supabase.rpc("schnitt_anfordern", { p_task: aufgabe.id });
    geaendert();
  }

  async function kiVideo() {
    fehler("");
    const { error } = await supabase.rpc("schnitt_anfordern", { p_task: aufgabe.id });
    if (error) return fehler(fehlerText(error));
    setStatus("🎬 KI-Video angefordert – der Raspberry Pi schneidet es in den nächsten Minuten. Es erscheint dann unter „Videos“.");
  }

  async function loeschen() {
    if (!confirm(`Aufgabe "${aufgabe.titel}" löschen?`)) return;
    await supabase.from("tasks").delete().eq("id", aufgabe.id);
    geaendert();
  }

  if (bearbeiten) {
    return (
      <AufgabeFormular
        companyId={aufgabe.company_id}
        aufgabe={aufgabe}
        fertig={() => { setBearbeiten(false); geaendert(); }}
        abbrechen={() => setBearbeiten(false)}
      />
    );
  }

  const ziel = istAdmin ? `/aufnahme/${aufgabe.id}` : `/aufnahme/${aufgabe.id}`;
  const empfohlenAnleitung = aufgabe.kamera === "anleitung";

  return (
    <article className={`karte aufgabe ${aufgabe.erledigt ? "erledigt" : ""}`}>
      <div className="zeile zwischen">
        <h3>{aufgabe.titel}</h3>
        <span className="leise klein">bis {datum(aufgabe.faellig_am)}</span>
      </div>
      {aufgabe.anleitung && <p className="anleitung">{aufgabe.anleitung}</p>}
      {aufgabe.sprechtext && (
        <div className="sprechtext">
          <span className="leise klein">🗣 Das sagst du (läuft beim Filmen oben mit):</span>
          <p>{aufgabe.sprechtext}</p>
        </div>
      )}

      <div className="tipp">
        📱 Hochkant · 💡 gutes Licht · ✋ ruhig halten
        {aufgabe.ziel_sekunden ? ` · ⏱ ca. ${aufgabe.ziel_sekunden} Sekunden` : ""}
        {aufgabe.kamera_richtung === "vorne" ? " · 🤳 Frontkamera" : " · 📷 Hauptkamera"}
      </div>

      <input
        ref={input}
        type="file"
        accept="video/*,image/*"
        capture={aufgabe.kamera_richtung === "vorne" ? "user" : "environment"}
        multiple
        hidden
        onChange={(e) => dateienGewaehlt(e.target.files)}
      />
      <div className="zeile umbruch">
        <button className={`knopf ${empfohlenAnleitung ? "" : "zweit"}`} onClick={() => navigate(ziel)}>
          🎬 Mit Anleitung filmen
        </button>
        <button className={`knopf ${empfohlenAnleitung ? "zweit" : ""}`} onClick={() => input.current?.click()}>
          📱 Mit Handykamera / Datei
        </button>
        <span className="leise klein">{clips} Clip(s) hochgeladen</span>
      </div>
      <p className="leise klein">
        {empfohlenAnleitung
          ? "Empfohlen: „Mit Anleitung“ – mit Text zum Ablesen und Hinweisen beim Filmen."
          : "Empfohlen: normale Handykamera – beste Bildqualität, z. B. für Produkte oder wenig Licht."}
      </p>
      {status && <p className="klein">{status}</p>}

      {warnungen.length > 0 && (
        <div className="meldung info">
          {warnungen.map((w) => (
            <div key={w.datei.name}>
              <strong>{w.datei.name}:</strong>
              {w.pruefung.warnungen.map((t) => <div key={t}>⚠️ {t}</div>)}
            </div>
          ))}
          <div className="zeile">
            <button className="knopf klein zweit" onClick={() => setWarnungen([])}>Verwerfen &amp; neu filmen</button>
            <button className="knopf klein" onClick={trotzdemHochladen}>Trotzdem hochladen</button>
          </div>
        </div>
      )}

      <div className="zeile">
        <label className="schalter">
          <input type="checkbox" checked={aufgabe.erledigt} onChange={(e) => abhaken(e.target.checked)} /> erledigt
        </label>
        {istAdmin && clips > 0 && <button className="knopf klein" onClick={kiVideo}>🎬 KI-Video erstellen</button>}
        {istAdmin && <button className="knopf klein zweit" onClick={() => setBearbeiten(true)}>Bearbeiten</button>}
        {istAdmin && <button className="knopf klein gefahr" onClick={loeschen}>Löschen</button>}
      </div>
    </article>
  );
}

// ---------------------------------------------------------------------
function AufgabeFormular({ companyId, aufgabe, fertig, abbrechen }: {
  companyId: string; aufgabe?: Task; fertig: () => void; abbrechen?: () => void;
}) {
  const [titel, setTitel] = useState(aufgabe?.titel ?? "");
  const [anleitung, setAnleitung] = useState(aufgabe?.anleitung ?? "");
  const [sprechtext, setSprechtext] = useState(aufgabe?.sprechtext ?? "");
  const [kamera, setKamera] = useState<Task["kamera"]>(aufgabe?.kamera ?? "anleitung");
  const [richtung, setRichtung] = useState<Task["kamera_richtung"]>(aufgabe?.kamera_richtung ?? "vorne");
  const [zielSek, setZielSek] = useState(aufgabe?.ziel_sekunden?.toString() ?? "10");
  const [faellig, setFaellig] = useState(aufgabe?.faellig_am ?? "");
  const [fehler, setFehler] = useState("");
  const [kiLaeuft, setKiLaeuft] = useState(false);
  const [kiId, setKiId] = useState<string>();

  async function sprechtextVorschlagen() {
    if (!titel.trim()) return setFehler("Bitte zuerst einen Titel eingeben.");
    setFehler("");
    setKiLaeuft(true);
    try {
      const r = await ki<{ sprechtext: string }>({
        aktion: "sprechtext", company_id: companyId, titel, anleitung, ziel_sekunden: Number(zielSek) || null,
      });
      setSprechtext(r.sprechtext);
      setKiId(r.vorschlag_id);
    } catch (e) {
      setFehler(fehlerText(e));
    } finally {
      setKiLaeuft(false);
    }
  }

  async function absenden(e: FormEvent) {
    e.preventDefault();
    setFehler("");
    const felder = {
      titel,
      anleitung: anleitung || null,
      sprechtext: sprechtext || null,
      kamera,
      kamera_richtung: richtung,
      ziel_sekunden: Number(zielSek) || null,
      faellig_am: faellig || null,
    };
    const { error } = aufgabe
      ? await supabase.from("tasks").update(felder).eq("id", aufgabe.id)
      : await supabase.from("tasks").insert({ ...felder, company_id: companyId });
    if (error) return setFehler(fehlerText(error));
    kiFeedback(kiId, true);
    if (!aufgabe) {
      setTitel(""); setAnleitung(""); setSprechtext(""); setFaellig(""); setKiId(undefined);
    }
    fertig();
  }

  const inhalt = (
    <form onSubmit={absenden}>
      <label>Titel<input value={titel} onChange={(e) => setTitel(e.target.value)} placeholder="Brötchen aus dem Ofen" required /></label>
      <label>
        Anleitung
        <textarea
          rows={4}
          value={anleitung}
          onChange={(e) => setAnleitung(e.target.value)}
          placeholder={"1. Nah an den Ofen, Handy hochkant\n2. Blech langsam herausziehen (5 Sek.)\n3. Kurz in die Kamera sprechen"}
        />
      </label>
      <label>
        <span className="zeile zwischen">
          <span>Sprechtext (Teleprompter)</span>
          <button type="button" className="knopf klein zweit" onClick={sprechtextVorschlagen} disabled={kiLaeuft}>
            {kiLaeuft ? "KI denkt …" : "✨ Vorschlagen"}
          </button>
        </span>
        <textarea
          rows={3}
          value={sprechtext}
          onChange={(e) => setSprechtext(e.target.value)}
          placeholder="Frisch aus dem Ofen! Unsere Weihnachtsstollen gibt's ab heute – kommt vorbei!"
        />
        <span className="leise klein">Jeder Satz wird beim Filmen einzeln eingeblendet. Leer lassen, wenn nichts gesprochen wird.</span>
      </label>
      <div className="raster-2">
        <label>
          Empfohlen filmen
          <select value={kamera} onChange={(e) => setKamera(e.target.value as Task["kamera"])}>
            <option value="anleitung">Mit Anleitung (Teleprompter, Hinweise)</option>
            <option value="handykamera">Normale Handykamera (beste Qualität)</option>
          </select>
        </label>
        <label>
          Kamera
          <select value={richtung} onChange={(e) => setRichtung(e.target.value as Task["kamera_richtung"])}>
            <option value="vorne">Vorne (Selfie, Person spricht)</option>
            <option value="hinten">Hinten (Produkt, Raum, Ablauf)</option>
          </select>
        </label>
        <label>Länge (Sekunden)<input type="number" min={2} max={180} value={zielSek} onChange={(e) => setZielSek(e.target.value)} /></label>
        <label>Fällig am<input type="date" value={faellig} onChange={(e) => setFaellig(e.target.value)} /></label>
      </div>
      <Meldung text={fehler} />
      <div className="zeile">
        <button className="knopf">{aufgabe ? "Speichern" : "Aufgabe anlegen"}</button>
        {abbrechen && <button type="button" className="knopf zweit" onClick={abbrechen}>Abbrechen</button>}
      </div>
    </form>
  );

  return aufgabe ? (
    <article className="karte"><h3>Aufgabe bearbeiten</h3>{inhalt}</article>
  ) : (
    <details className="karte">
      <summary><strong>+ Neue Drehaufgabe</strong></summary>
      {inhalt}
    </details>
  );
}

// ---------------------------------------------------------------------
function KiIdeen({ companyId, fertig }: { companyId: string; fertig: () => void }) {
  const [thema, setThema] = useState("");
  const [anzahl, setAnzahl] = useState(5);
  const [ideen, setIdeen] = useState<AufgabeIdee[]>([]);
  const [kiId, setKiId] = useState<string>();
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState("");
  const [uebernommen, setUebernommen] = useState<Set<number>>(new Set());

  async function vorschlagen(e: FormEvent) {
    e.preventDefault();
    setFehler("");
    setLaeuft(true);
    try {
      const r = await ki<{ aufgaben: AufgabeIdee[] }>({ aktion: "drehaufgaben", company_id: companyId, thema, anzahl });
      setIdeen(r.aufgaben ?? []);
      setKiId(r.vorschlag_id);
      setUebernommen(new Set());
    } catch (err) {
      setFehler(fehlerText(err));
    } finally {
      setLaeuft(false);
    }
  }

  async function uebernehmen(i: number) {
    const idee = ideen[i];
    const { error } = await supabase.from("tasks").insert({
      company_id: companyId,
      titel: idee.titel,
      anleitung: idee.anleitung,
      sprechtext: idee.sprechtext || null,
      kamera: idee.kamera === "handykamera" ? "handykamera" : "anleitung",
      kamera_richtung: idee.kamera_richtung === "hinten" ? "hinten" : "vorne",
      ziel_sekunden: idee.ziel_sekunden || null,
    });
    if (error) return setFehler(fehlerText(error));
    setUebernommen((s) => new Set(s).add(i));
    kiFeedback(kiId, true);
    fertig();
  }

  return (
    <details className="karte">
      <summary><strong>✨ Ideen für Drehaufgaben (KI)</strong></summary>
      <form onSubmit={vorschlagen}>
        <div className="raster-2">
          <label>
            Anlass oder Thema
            <input value={thema} onChange={(e) => setThema(e.target.value)} placeholder="z. B. Adventswochenende, neues Produkt, Azubi-Suche" required />
          </label>
          <label>
            Anzahl
            <input type="number" min={1} max={10} value={anzahl} onChange={(e) => setAnzahl(+e.target.value)} />
          </label>
        </div>
        <Meldung text={fehler} />
        <button className="knopf" disabled={laeuft}>{laeuft ? "KI denkt …" : "Ideen vorschlagen"}</button>
      </form>

      {ideen.length > 0 && (
        <div className="stapel" style={{ marginTop: 12 }}>
          {ideen.map((idee, i) => (
            <div key={i} className="idee">
              <strong>{idee.titel}</strong>
              <p className="anleitung klein">{idee.anleitung}</p>
              {idee.sprechtext && <p className="klein"><em>🗣 {idee.sprechtext}</em></p>}
              <p className="leise klein">
                {idee.kamera_richtung === "hinten" ? "Hauptkamera" : "Frontkamera"} · ca. {idee.ziel_sekunden} s
              </p>
              <button className="knopf klein" disabled={uebernommen.has(i)} onClick={() => uebernehmen(i)}>
                {uebernommen.has(i) ? "✓ Übernommen" : "Als Aufgabe übernehmen"}
              </button>
            </div>
          ))}
        </div>
      )}
    </details>
  );
}
