// Kamera-Seite: Filmen mit Anleitung, Teleprompter und Live-Hinweisen.
// Läuft komplett im Browser des Handys. Erst der fertige Clip wird hochgeladen.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import type { FaceDetector } from "@mediapipe/tasks-vision";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import type { Pruefung, Task } from "../lib/types";
import { fehlerText } from "../lib/helfer";
import { helligkeitVon, pruefeVideo, GRENZEN } from "../lib/pruefung";
import { abstandsHinweis, gesichtPruefen, gesichtsDetektor } from "../lib/gesicht";
import { hochladenMitFortschritt } from "../lib/upload";

type Phase = "start" | "bereit" | "countdown" | "aufnahme" | "pruefen" | "hochladen" | "fertig";
type Richtung = "user" | "environment";

// Supabase-Gratis-Tarif: max. 50 MB pro Datei. Bei 6 Mbit/s passen ~60 Sekunden hinein.
const MAX_SEKUNDEN = 60;
const VIDEO_BITRATE = 6_000_000;

function besterMimeType(): string {
  const kandidaten = [
    "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
    "video/mp4",
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
  ];
  return kandidaten.find((m) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m)) ?? "";
}

/** Text in Sätze/Zeilen für den Teleprompter aufteilen */
function saetze(text: string | null): string[] {
  if (!text?.trim()) return [];
  return text
    .split(/\n+|(?<=[.!?…])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

const woerter = (s: string) =>
  s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter((w) => w.length > 1);

export default function Aufnahme() {
  const { taskId } = useParams();
  const navigate = useNavigate();
  const { session, profil } = useAuth();

  const [aufgabe, setAufgabe] = useState<Task | null>(null);
  const [phase, setPhase] = useState<Phase>("start");
  const [richtung, setRichtung] = useState<Richtung>("user");
  const [fehler, setFehler] = useState("");
  const [aufloesung, setAufloesung] = useState("");
  const [hinweise, setHinweise] = useState<string[]>([]);
  const [countdown, setCountdown] = useState(3);
  const [sekunden, setSekunden] = useState(0);
  const [satzIndex, setSatzIndex] = useState(0);
  const [tempo, setTempo] = useState(140); // Wörter pro Minute
  const [mitlesen, setMitlesen] = useState(true);
  const [aufnahmeUrl, setAufnahmeUrl] = useState<string | null>(null);
  const [pruefung, setPruefung] = useState<Pruefung | null>(null);
  const [fortschritt, setFortschritt] = useState(0);
  const [anzahlFertig, setAnzahlFertig] = useState(0);

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const teileRef = useRef<Blob[]>([]);
  const blobRef = useRef<Blob | null>(null);
  const detektorRef = useRef<FaceDetector | null>(null);
  const keinGesichtSeitRef = useRef<number>(0);
  const bewegungRef = useRef<number[]>([]);
  const wakeLockRef = useRef<any>(null);
  const spracheRef = useRef<any>(null);
  const canvasRef = useRef<HTMLCanvasElement>(document.createElement("canvas"));

  const liste = useMemo(() => saetze(aufgabe?.sprechtext ?? null), [aufgabe]);
  const gespiegelt = richtung === "user";
  const spracheVerfuegbar =
    typeof window !== "undefined" && !!((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);

  // ---------- Aufgabe laden ----------
  useEffect(() => {
    supabase.from("tasks").select("*").eq("id", taskId).single().then(({ data, error }) => {
      if (error || !data) return setFehler("Aufgabe nicht gefunden");
      setAufgabe(data as Task);
      setRichtung((data as Task).kamera_richtung === "hinten" ? "environment" : "user");
    });
  }, [taskId]);

  // ---------- Kamera starten / wechseln ----------
  const kameraStoppen = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  const kameraStarten = useCallback(async (r: Richtung) => {
    kameraStoppen();
    setFehler("");
    const versuch = (w: number, h: number) =>
      navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
        video: { facingMode: r, width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: 30 } },
      });
    try {
      let stream = await versuch(1080, 1920);
      let s = stream.getVideoTracks()[0].getSettings();
      // Manche Geräte drehen die Werte: dann andersherum anfragen
      if (Math.min(s.width ?? 0, s.height ?? 0) < 1080) {
        const zweiter = await versuch(1920, 1080).catch(() => null);
        if (zweiter) {
          const s2 = zweiter.getVideoTracks()[0].getSettings();
          if (Math.min(s2.width ?? 0, s2.height ?? 0) > Math.min(s.width ?? 0, s.height ?? 0)) {
            stream.getTracks().forEach((t) => t.stop());
            stream = zweiter;
            s = s2;
          } else zweiter.getTracks().forEach((t) => t.stop());
        }
      }
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setAufloesung(`${s.width}×${s.height}`);
      setPhase("bereit");
    } catch (e) {
      const name = (e as DOMException)?.name;
      setFehler(
        name === "NotAllowedError"
          ? "Kamera oder Mikrofon wurde nicht erlaubt. Bitte in den Browser-Einstellungen erlauben und die Seite neu laden."
          : `Kamera konnte nicht gestartet werden: ${fehlerText(e)}`,
      );
    }
  }, [kameraStoppen]);

  // Beim Verlassen alles aufräumen
  useEffect(() => () => {
    kameraStoppen();
    recorderRef.current?.state === "recording" && recorderRef.current.stop();
    spracheRef.current?.stop?.();
    wakeLockRef.current?.release?.();
    if (aufnahmeUrl) URL.revokeObjectURL(aufnahmeUrl);
  }, []); // eslint-disable-line

  // Bewegungssensor: misst, wie stark das Handy wackelt
  const beiBewegung = useCallback((e: DeviceMotionEvent) => {
    const a = e.acceleration;
    if (!a || a.x == null) return;
    const staerke = Math.hypot(a.x ?? 0, a.y ?? 0, a.z ?? 0);
    const b = bewegungRef.current;
    b.push(staerke);
    if (b.length > 30) b.shift();
  }, []);

  // ---------- Start (Knopfdruck nötig für Sensoren/Kamera auf iPhone) ----------
  async function los() {
    // Bewegungssensor (iPhone fragt nach Erlaubnis)
    try {
      const DME = (window as any).DeviceMotionEvent;
      if (DME?.requestPermission) await DME.requestPermission();
    } catch { /* ohne Sensor geht es auch */ }
    window.addEventListener("devicemotion", beiBewegung);
    // Bildschirm anlassen
    try { wakeLockRef.current = await (navigator as any).wakeLock?.request("screen"); } catch { /* egal */ }
    await kameraStarten(richtung);
    // Gesichtserkennung im Hintergrund laden
    gesichtsDetektor().then((d) => (detektorRef.current = d));
  }

  useEffect(() => () => window.removeEventListener("devicemotion", beiBewegung), [beiBewegung]);

  // ---------- Live-Prüfung (2× pro Sekunde) ----------
  useEffect(() => {
    if (!["bereit", "countdown", "aufnahme"].includes(phase)) return;
    const timer = setInterval(() => {
      const v = videoRef.current;
      if (!v || !v.videoWidth) return;
      const neu: string[] = [];

      // Hochkant?
      const hochkantBild = v.videoHeight >= v.videoWidth;
      const hochkantHandy = window.matchMedia("(orientation: portrait)").matches;
      if (!hochkantBild || !hochkantHandy) neu.push("📱 Handy hochkant halten");

      // Licht
      const hell = helligkeitVon(v, v.videoWidth, v.videoHeight, canvasRef.current);
      if (hell < GRENZEN.dunkel) neu.push("💡 Zu dunkel – zum Fenster oder Licht drehen");
      else if (hell > GRENZEN.hell) neu.push("☀️ Zu hell – nicht direkt gegen das Licht filmen");

      // Wackeln
      const b = bewegungRef.current;
      if (b.length > 10) {
        const mittel = b.reduce((x, y) => x + y, 0) / b.length;
        if (mittel > 1.5) neu.push("✋ Handy ruhiger halten");
      }

      // Abstand (nur Frontkamera oder wenn ein Gesicht zu sehen ist)
      const d = detektorRef.current;
      if (d) {
        try {
          const g = gesichtPruefen(d, v);
          const h = abstandsHinweis(g, gespiegelt);
          if (h) neu.push("🙂 " + h);
          if (!g.gefunden && richtung === "user") {
            if (!keinGesichtSeitRef.current) keinGesichtSeitRef.current = Date.now();
            if (Date.now() - keinGesichtSeitRef.current > 2000) neu.push("🙂 Kein Gesicht erkannt – Gesicht in den Rahmen");
          } else keinGesichtSeitRef.current = 0;
        } catch { /* Erkennung kann auf alten Geräten fehlschlagen */ }
      }
      setHinweise(neu);
    }, 500);
    return () => clearInterval(timer);
  }, [phase, gespiegelt, richtung]);

  // ---------- Teleprompter: festes Tempo ----------
  useEffect(() => {
    if (phase !== "aufnahme" || !liste.length) return;
    if (mitlesen && spracheVerfuegbar) return; // Sprache übernimmt
    const satz = liste[satzIndex];
    if (!satz) return;
    const ms = Math.max(1200, (woerter(satz).length / tempo) * 60_000 + 400);
    const t = setTimeout(() => setSatzIndex((i) => Math.min(i + 1, liste.length)), ms);
    return () => clearTimeout(t);
  }, [phase, satzIndex, tempo, liste, mitlesen, spracheVerfuegbar]);

  // ---------- Teleprompter: mitlesen per Spracherkennung ----------
  const satzIndexRef = useRef(0);
  satzIndexRef.current = satzIndex;

  function spracheStarten() {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR || !liste.length) return;
    const sr = new SR();
    sr.lang = "de-DE";
    sr.continuous = true;
    sr.interimResults = true;
    let gehoert = "";
    sr.onresult = (ev: any) => {
      let text = "";
      for (let i = ev.resultIndex; i < ev.results.length; i++) text += " " + ev.results[i][0].transcript;
      gehoert = (gehoert + " " + text).slice(-400);
      const idx = satzIndexRef.current;
      const satz = liste[idx];
      if (!satz) return;
      const ziel = woerter(satz);
      const hoer = new Set(woerter(gehoert));
      const treffer = ziel.filter((w) => hoer.has(w)).length;
      // Satz gilt als gesagt, wenn ~70 % der Wörter und das letzte Wort gehört wurden
      if (ziel.length && treffer / ziel.length >= 0.7 && hoer.has(ziel[ziel.length - 1])) {
        setSatzIndex(idx + 1);
        gehoert = "";
      }
    };
    sr.onerror = () => { /* fällt automatisch auf festes Tempo zurück */ setMitlesen(false); };
    sr.onend = () => {
      if (recorderRef.current?.state === "recording" && spracheRef.current === sr) {
        try { sr.start(); } catch { /* egal */ }
      }
    };
    try {
      sr.start();
      spracheRef.current = sr;
    } catch {
      setMitlesen(false);
    }
  }

  // ---------- Aufnahme ----------
  function aufnahmeStarten() {
    if (!streamRef.current) return;
    setSatzIndex(0);
    setCountdown(3);
    setPhase("countdown");
    let n = 3;
    const t = setInterval(() => {
      n -= 1;
      setCountdown(n);
      if (n <= 0) {
        clearInterval(t);
        wirklichAufnehmen();
      }
    }, 1000);
  }

  function wirklichAufnehmen() {
    const stream = streamRef.current!;
    const mime = besterMimeType();
    teileRef.current = [];
    const rec = new MediaRecorder(stream, {
      ...(mime ? { mimeType: mime } : {}),
      videoBitsPerSecond: VIDEO_BITRATE,
      audioBitsPerSecond: 128_000,
    });
    rec.ondataavailable = (e) => e.data.size && teileRef.current.push(e.data);
    rec.onstop = aufnahmeFertig;
    rec.start(1000);
    recorderRef.current = rec;
    setSekunden(0);
    setPhase("aufnahme");
    if (mitlesen && spracheVerfuegbar) spracheStarten();
  }

  // Sekundenzähler + automatischer Stopp
  useEffect(() => {
    if (phase !== "aufnahme") return;
    const t = setInterval(() => {
      setSekunden((s) => {
        if (s + 1 >= MAX_SEKUNDEN) aufnahmeStoppen();
        return s + 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [phase]); // eslint-disable-line

  function aufnahmeStoppen() {
    spracheRef.current?.stop?.();
    spracheRef.current = null;
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
  }

  async function aufnahmeFertig() {
    const typ = recorderRef.current?.mimeType || "video/webm";
    const blob = new Blob(teileRef.current, { type: typ.split(";")[0] });
    blobRef.current = blob;
    if (aufnahmeUrl) URL.revokeObjectURL(aufnahmeUrl);
    setAufnahmeUrl(URL.createObjectURL(blob));
    setPhase("pruefen");
    setPruefung(null);
    const p = await pruefeVideo(blob, aufgabe?.ziel_sekunden);
    // Live-Hinweise von unterwegs mit aufnehmen
    setPruefung(p);
  }

  function nochmal() {
    if (aufnahmeUrl) URL.revokeObjectURL(aufnahmeUrl);
    setAufnahmeUrl(null);
    blobRef.current = null;
    setPruefung(null);
    setSatzIndex(0);
    setPhase("bereit");
  }

  async function hochladen() {
    const blob = blobRef.current;
    if (!blob || !aufgabe) return;
    setPhase("hochladen");
    setFortschritt(0);
    setFehler("");
    try {
      const endung = blob.type.includes("mp4") ? "mp4" : "webm";
      const pfad = `${aufgabe.company_id}/${aufgabe.id}/${Date.now()}-aufnahme.${endung}`;
      await hochladenMitFortschritt("rohclips", pfad, blob, setFortschritt);
      const { error } = await supabase.from("raw_clips").insert({
        company_id: aufgabe.company_id,
        task_id: aufgabe.id,
        storage_path: pfad,
        dateiname: `Aufnahme ${new Date().toLocaleString("de-DE")}.${endung}`,
        groesse: blob.size,
        hochgeladen_von: session?.user.id,
        pruefung,
      });
      if (error) throw error;
      setAnzahlFertig((n) => n + 1);
      setPhase("fertig");
    } catch (e) {
      setFehler(fehlerText(e));
      setPhase("pruefen");
    }
  }

  function wechseln() {
    const neu: Richtung = richtung === "user" ? "environment" : "user";
    setRichtung(neu);
    kameraStarten(neu);
  }

  const zurueck = () => {
    kameraStoppen();
    navigate(profil?.rolle === "admin" ? `/firma/${aufgabe?.company_id}/aufgaben` : "/aufgaben");
  };

  // ---------- Anzeige ----------
  const minSek = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  const ziel = aufgabe?.ziel_sekunden;

  return (
    <div className="kamera">
      {/* Live-Bild */}
      <video
        ref={videoRef}
        className={`kamera-bild ${gespiegelt ? "gespiegelt" : ""} ${["pruefen", "hochladen", "fertig"].includes(phase) ? "versteckt" : ""}`}
        playsInline
        muted
        autoPlay
      />

      {/* Rahmen */}
      {["bereit", "countdown", "aufnahme"].includes(phase) && (
        <div className="kamera-rahmen">{richtung === "user" && <div className="kamera-oval" />}</div>
      )}

      {/* Kopfzeile */}
      <div className="kamera-kopf">
        <button className="kamera-knopf-klein" onClick={zurueck}>✕</button>
        <div className="kamera-titel">
          <strong>{aufgabe?.titel ?? "…"}</strong>
          {aufloesung && <span>{aufloesung}{ziel ? ` · Ziel ${ziel} s` : ""}</span>}
        </div>
        {["bereit"].includes(phase) && <button className="kamera-knopf-klein" onClick={wechseln}>🔄</button>}
      </div>

      {/* Teleprompter */}
      {["bereit", "countdown", "aufnahme"].includes(phase) && liste.length > 0 && (
        <div className="teleprompter" onClick={() => setSatzIndex((i) => Math.min(i + 1, liste.length))}>
          {liste.map((s, i) => (
            <p key={i} className={i === satzIndex ? "jetzt" : i < satzIndex ? "vorbei" : ""}>
              {s}
            </p>
          )).slice(Math.max(0, satzIndex - 1), satzIndex + 3)}
          {satzIndex >= liste.length && <p className="jetzt">✓ Fertig – jetzt stoppen</p>}
        </div>
      )}

      {/* Hinweise */}
      {["bereit", "countdown", "aufnahme"].includes(phase) && hinweise.length > 0 && (
        <div className="kamera-hinweise">
          {hinweise.slice(0, 2).map((h) => <div key={h}>{h}</div>)}
        </div>
      )}

      {/* Countdown */}
      {phase === "countdown" && <div className="kamera-countdown">{countdown}</div>}

      {/* Startbildschirm */}
      {phase === "start" && (
        <div className="kamera-mitte">
          <div className="kamera-karte">
            <h2>{aufgabe?.titel}</h2>
            {aufgabe?.anleitung && <p className="anleitung">{aufgabe.anleitung}</p>}
            <ul className="klein">
              <li>Handy <strong>hochkant</strong> halten</li>
              <li>Gutes Licht, am besten Gesicht zum Fenster</li>
              {richtung === "user" && <li>Etwa eine <strong>Armlänge</strong> Abstand</li>}
              {liste.length > 0 && <li>Der Text läuft oben mit – einfach vorlesen</li>}
            </ul>
            {fehler && <div className="meldung fehler">{fehler}</div>}
            <button className="knopf breit" onClick={los} disabled={!aufgabe}>Kamera starten</button>
          </div>
        </div>
      )}

      {/* Prüfen nach der Aufnahme */}
      {(phase === "pruefen" || phase === "hochladen") && aufnahmeUrl && (
        <div className="kamera-pruefen">
          <video src={aufnahmeUrl} controls playsInline className="kamera-vorschau" />
          <div className="kamera-karte">
            {!pruefung && <p>Clip wird geprüft …</p>}
            {pruefung && (
              <>
                <p className="klein leise">
                  {pruefung.breite}×{pruefung.hoehe} · {pruefung.dauer} s
                </p>
                {pruefung.warnungen.length === 0 ? (
                  <div className="meldung ok">✓ Sieht gut aus!</div>
                ) : (
                  <div className="meldung info">
                    {pruefung.warnungen.map((w) => <div key={w}>⚠️ {w}</div>)}
                  </div>
                )}
              </>
            )}
            {fehler && <div className="meldung fehler">{fehler}</div>}
            {phase === "hochladen" ? (
              <div className="balken-aussen"><div className="balken-innen" style={{ width: `${fortschritt}%` }} /><span>{fortschritt} %</span></div>
            ) : (
              <div className="zeile">
                <button className="knopf zweit" onClick={nochmal}>↺ Nochmal</button>
                <button className="knopf" onClick={hochladen} disabled={!pruefung}>⬆ Hochladen</button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Fertig */}
      {phase === "fertig" && (
        <div className="kamera-mitte">
          <div className="kamera-karte">
            <h2>✓ Hochgeladen</h2>
            <p>{anzahlFertig} Clip(s) in dieser Runde. Danke!</p>
            <div className="zeile">
              <button className="knopf zweit" onClick={nochmal}>Weiteren Clip filmen</button>
              <button className="knopf" onClick={zurueck}>Fertig</button>
            </div>
          </div>
        </div>
      )}

      {/* Fußleiste mit Aufnahmeknopf */}
      {["bereit", "countdown", "aufnahme"].includes(phase) && (
        <div className="kamera-fuss">
          {phase === "bereit" && liste.length > 0 && (
            <div className="kamera-tempo">
              {spracheVerfuegbar && (
                <label className="schalter">
                  <input type="checkbox" checked={mitlesen} onChange={(e) => setMitlesen(e.target.checked)} />
                  Text folgt meiner Stimme
                </label>
              )}
              {(!mitlesen || !spracheVerfuegbar) && (
                <label className="klein">
                  Tempo
                  <input type="range" min={90} max={200} step={10} value={tempo} onChange={(e) => setTempo(+e.target.value)} />
                </label>
              )}
            </div>
          )}
          <div className="kamera-steuerung">
            <span className="kamera-zeit">{phase === "aufnahme" ? `● ${minSek(sekunden)}` : ""}</span>
            {phase === "aufnahme" ? (
              <button className="ausloeser stopp" onClick={aufnahmeStoppen} aria-label="Stopp" />
            ) : (
              <button className="ausloeser" onClick={aufnahmeStarten} disabled={phase !== "bereit"} aria-label="Aufnahme starten" />
            )}
            <span />
          </div>
          {fehler && <div className="meldung fehler">{fehler}</div>}
        </div>
      )}
    </div>
  );
}
