"""
KI-Schnitt für den Raspberry Pi
===============================

Wird vom Archiv-Dienst (archiv_dienst.py) bei jedem Durchlauf aufgerufen:

  1. Neue Clips einer Drehaufgabe erkannt (und 15 Min. nichts Neues dazugekommen)
     -> Schnitt-Auftrag anlegen (oder: Admin klickt "KI-Video erstellen")
  2. Clips laden (vom NAS, sonst aus Supabase)
  3. Voxtral schreibt mit, was gesagt wird (mit Zeitstempeln)
  4. Mistral plant den Schnitt: beste Stellen, ohne Versprecher und Pausen,
     dazu Titel, Beschreibung und Hashtags
  5. ffmpeg rendert 1080x1920 mit Untertiteln und verbessertem Ton
  6. Video als Entwurf ins Portal -> Admin klickt "✓ Passt" -> wird gepostet

Braucht: ffmpeg (sudo apt install ffmpeg fonts-dejavu-core) und einen Mistral-Schlüssel.
"""

import json
import logging
import os
import shutil
import subprocess
import urllib.error
import urllib.request
import uuid
from datetime import datetime, timedelta, timezone

log = logging.getLogger("schnitt")

MAX_SEKUNDEN = 60          # Kurzvideo-Länge (und 50-MB-Grenze in Supabase)
BILD_SEKUNDEN = 3.0        # Fotos werden so lange gezeigt


def jetzt():
    return datetime.now(timezone.utc)


# ---------------------------------------------------------------------------
# Mistral (Plan + Transkript)
# ---------------------------------------------------------------------------
class Mistral:
    def __init__(self) -> None:
        self.key = os.environ.get("MISTRAL_API_KEY", "")
        self.basis = os.environ.get("MISTRAL_BASE_URL", "https://api.eu.mistral.ai").rstrip("/")
        self.modell = os.environ.get("MISTRAL_MODEL", "mistral-large-latest")
        self.t_modell = os.environ.get("MISTRAL_TRANSCRIBE_MODEL", "voxtral-mini-latest")
        self.t_basis = os.environ.get("MISTRAL_TRANSCRIBE_URL", self.basis).rstrip("/")

    def json_antwort(self, system: str, nutzer: str) -> dict:
        body = json.dumps({
            "model": self.modell,
            "temperature": 0.3,
            "response_format": {"type": "json_object"},
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": nutzer}],
        }).encode()
        req = urllib.request.Request(
            f"{self.basis}/v1/chat/completions", data=body, method="POST",
            headers={"Authorization": f"Bearer {self.key}", "Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=120) as r:
            inhalt = json.loads(r.read())["choices"][0]["message"]["content"]
        if isinstance(inhalt, list):  # manche Modelle liefern Teile
            inhalt = "".join(t.get("text", "") if isinstance(t, dict) and t.get("type") == "text" else (t if isinstance(t, str) else "") for t in inhalt)
        return json_aus_text(inhalt)

    def transkribieren(self, wav_pfad: str) -> list:
        grenze = uuid.uuid4().hex
        teile = []
        for name, wert in (("model", self.t_modell), ("timestamp_granularities", "segment")):
            teile.append(f'--{grenze}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{wert}\r\n'.encode())
        with open(wav_pfad, "rb") as f:
            daten = f.read()
        teile.append(
            f'--{grenze}\r\nContent-Disposition: form-data; name="file"; filename="ton.wav"\r\n'
            f"Content-Type: audio/wav\r\n\r\n".encode() + daten + b"\r\n"
        )
        teile.append(f"--{grenze}--\r\n".encode())
        req = urllib.request.Request(
            f"{self.t_basis}/v1/audio/transcriptions", data=b"".join(teile), method="POST",
            headers={"Authorization": f"Bearer {self.key}", "Content-Type": f"multipart/form-data; boundary={grenze}"},
        )
        with urllib.request.urlopen(req, timeout=300) as r:
            antwort = json.loads(r.read())
        return [
            {"start": float(s["start"]), "ende": float(s["end"]), "text": str(s["text"]).strip()}
            for s in antwort.get("segments", []) if str(s.get("text", "")).strip()
        ]


def json_aus_text(text: str) -> dict:
    versuche = [text, text.strip().removeprefix("```json").removeprefix("```").removesuffix("```")]
    a, b = text.find("{"), text.rfind("}")
    if a >= 0 and b > a:
        versuche.append(text[a:b + 1])
    for v in versuche:
        try:
            j = json.loads(v.strip())
            if isinstance(j, dict):
                return j
        except ValueError:
            pass
    raise ValueError("KI-Antwort enthielt kein gültiges JSON")


# ---------------------------------------------------------------------------
# ffmpeg-Hilfen
# ---------------------------------------------------------------------------
def ausfuehren(befehl: list, cwd=None, timeout=1800) -> str:
    r = subprocess.run(befehl, cwd=cwd, capture_output=True, text=True, timeout=timeout)
    if r.returncode != 0:
        raise RuntimeError(f"{befehl[0]} fehlgeschlagen: {r.stderr[-800:]}")
    return r.stdout


def datei_info(pfad: str) -> dict:
    roh = ausfuehren(["ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", pfad], timeout=60)
    j = json.loads(roh)
    video = next((s for s in j.get("streams", []) if s.get("codec_type") == "video"), None)
    audio = any(s.get("codec_type") == "audio" for s in j.get("streams", []))
    dauer = float(j.get("format", {}).get("duration") or (video or {}).get("duration") or 0)
    bild = video is not None and (video.get("codec_name") in ("mjpeg", "png", "webp", "heic", "hevc") and dauer < 0.5
                                  or pfad.lower().endswith((".jpg", ".jpeg", ".png", ".webp", ".heic")))
    # Browser-Aufnahmen (webm) haben manchmal keine Dauer im Kopf -> durch Dekodieren messen
    if not bild and dauer <= 0:
        r = subprocess.run(["ffmpeg", "-v", "error", "-i", pfad, "-f", "null", "-"], capture_output=True, text=True, timeout=300)
        zeit = [z for z in r.stderr.split() if z.startswith("time=")]
        if zeit:
            h, m, s = zeit[-1][5:].split(":")
            dauer = int(h) * 3600 + int(m) * 60 + float(s)
    return {"dauer": BILD_SEKUNDEN if bild else round(dauer, 2), "ton": audio and not bild, "bild": bild}


def zeit_srt(s: float) -> str:
    ms = max(0, int(round(s * 1000)))
    return f"{ms // 3600000:02d}:{ms % 3600000 // 60000:02d}:{ms % 60000 // 1000:02d},{ms % 1000:03d}"


def umbrechen(text: str, max_zeichen: int = 24) -> list:
    zeilen, z = [], ""
    for w in text.split():
        if z and len(z) + 1 + len(w) > max_zeichen:
            zeilen.append(z)
            z = w
        else:
            z = f"{z} {w}".strip()
    if z:
        zeilen.append(z)
    return zeilen


def srt_bauen(bloecke: list) -> str:
    """bloecke: [{start, ende, text}] auf der Zeitachse des FERTIGEN Videos"""
    aus, n = [], 0
    for b in bloecke:
        zeilen = umbrechen(b["text"])
        stuecke = [zeilen[i:i + 2] for i in range(0, len(zeilen), 2)] or [[]]
        dauer = (b["ende"] - b["start"]) / len(stuecke)
        for i, st in enumerate(stuecke):
            if not st:
                continue
            n += 1
            a = b["start"] + i * dauer
            aus.append(f"{n}\n{zeit_srt(a)} --> {zeit_srt(a + dauer)}\n" + "\n".join(st) + "\n")
    return "\n".join(aus)


# ---------------------------------------------------------------------------
# Der Schnitt-Dienst
# ---------------------------------------------------------------------------
class SchnittDienst:
    def __init__(self, cfg, sb) -> None:
        self.cfg = cfg
        self.sb = sb
        self.ki = Mistral()
        self.wartezeit = int(os.environ.get("SCHNITT_WARTEZEIT_MIN", "15"))
        self.arbeit = os.environ.get("SCHNITT_ORDNER", os.path.join(os.path.dirname(os.path.abspath(__file__)), "arbeit"))
        self.schrift = os.environ.get("UNTERTITEL_SCHRIFT", "DejaVu Sans")
        self.status = {"schnitt_aktiv": bool(self.ki.key and shutil.which("ffmpeg"))}

    @property
    def aktiv(self) -> bool:
        return self.status["schnitt_aktiv"]

    # --- 1. Automatisch Aufträge anlegen ---
    def auto_auftraege(self) -> None:
        clips = self.sb.auswahl("raw_clips", [
            ("select", "id,task_id,company_id,created_at,companies(auto_schnitt)"),
            ("schnitt_id", "is.null"),
            ("task_id", "not.is.null"),
            ("order", "created_at.asc"),
            ("limit", "200"),
        ])
        gruppen = {}
        for c in clips:
            if (c.get("companies") or {}).get("auto_schnitt"):
                gruppen.setdefault(c["task_id"], []).append(c)
        grenze = jetzt() - timedelta(minutes=self.wartezeit)
        for task_id, liste in gruppen.items():
            neuester = max(datetime.fromisoformat(c["created_at"].replace("Z", "+00:00")) for c in liste)
            if neuester > grenze:
                continue  # Kunde filmt vielleicht noch
            offen = self.sb.auswahl("schnitt_auftraege", [
                ("select", "id"), ("task_id", f"eq.{task_id}"), ("status", "in.(wartet,laeuft)"),
            ])
            if offen:
                continue
            neu = self.sb.einfuegen("schnitt_auftraege", {
                "company_id": liste[0]["company_id"], "task_id": task_id, "clip_ids": [c["id"] for c in liste],
            })
            self.sb.aendern("raw_clips", [c["id"] for c in liste], {"schnitt_id": neu["id"]})
            log.info("Schnitt-Auftrag automatisch angelegt (%d Clips)", len(liste))

    # --- 2. Nächsten Auftrag holen ---
    def naechster(self):
        liste = self.sb.auswahl("schnitt_auftraege", [
            ("select", "*"), ("status", "eq.wartet"), ("order", "created_at.asc"), ("limit", "1"),
        ])
        if not liste:
            return None
        # "reservieren", damit nie zwei Läufe denselben Auftrag bearbeiten
        geholt = self.sb.aendern_mit_filter(
            "schnitt_auftraege", [("id", f"eq.{liste[0]['id']}"), ("status", "eq.wartet")],
            {"status": "laeuft", "gestartet_am": jetzt().isoformat(), "fortschritt": "Startet"},
        )
        return geholt[0] if geholt else None

    def fortschritt(self, auftrag: dict, text: str) -> None:
        log.info("Schnitt %s: %s", auftrag["id"][:8], text)
        self.sb.aendern("schnitt_auftraege", [auftrag["id"]], {"fortschritt": text})

    # --- 3. Auftrag bearbeiten ---
    def bearbeiten(self, auftrag: dict) -> None:
        ordner = os.path.join(self.arbeit, auftrag["id"])
        os.makedirs(ordner, exist_ok=True)
        try:
            self._bearbeiten(auftrag, ordner)
        except Exception as err:
            log.exception("Schnitt fehlgeschlagen")
            self.sb.aendern("schnitt_auftraege", [auftrag["id"]], {
                "status": "fehler", "fehler": str(err)[:1000], "fertig_am": jetzt().isoformat(),
            })
        finally:
            shutil.rmtree(ordner, ignore_errors=True)

    def _bearbeiten(self, auftrag: dict, ordner: str) -> None:
        ids = ",".join(auftrag["clip_ids"])
        clips = self.sb.auswahl("raw_clips", [
            ("select", "id,storage_path,nas_pfad,in_supabase,dateiname,created_at"),
            ("id", f"in.({ids})"), ("order", "created_at.asc"),
        ])
        if not clips:
            raise RuntimeError("Die Clips dieses Auftrags gibt es nicht mehr")
        aufgabe = (self.sb.auswahl("tasks", [("select", "titel,anleitung,sprechtext,ziel_sekunden"), ("id", f"eq.{auftrag['task_id']}")]) or [{}])[0]
        firma = self.sb.auswahl("companies", [("select", "name,branche,tonfall,ki_hinweise"), ("id", f"eq.{auftrag['company_id']}")])[0]

        # Clips holen
        self.fortschritt(auftrag, f"{len(clips)} Clips werden geladen")
        for i, c in enumerate(clips):
            nas = os.path.join(self.cfg.nas_pfad, c["nas_pfad"]) if c.get("nas_pfad") else None
            if nas and os.path.isfile(nas):
                c["datei"] = nas
            elif c.get("in_supabase"):
                c["datei"] = os.path.join(ordner, f"clip{i}{os.path.splitext(c['storage_path'])[1]}")
                self.sb.herunterladen("rohclips", c["storage_path"], c["datei"])
            else:
                raise RuntimeError(f"Clip {c.get('dateiname')} ist weder auf dem NAS noch in Supabase zu finden")
            c.update(datei_info(c["datei"]))
            c["nr"] = i + 1

        # Mitschreiben
        self.fortschritt(auftrag, "KI hört zu (Untertitel)")
        for c in clips:
            c["saetze"] = []
            if c["ton"] and c["dauer"] > 0.5:
                wav = os.path.join(ordner, f"ton{c['nr']}.wav")
                ausfuehren(["ffmpeg", "-y", "-v", "error", "-i", c["datei"], "-vn", "-ac", "1", "-ar", "16000", wav])
                try:
                    c["saetze"] = self.ki.transkribieren(wav)
                except urllib.error.HTTPError as e:
                    raise RuntimeError(f"Voxtral {e.code}: {e.read()[:300].decode(errors='ignore')}")

        # Schnitt planen
        self.fortschritt(auftrag, "KI plant den Schnitt")
        vorher = None
        if auftrag.get("vorlage_video_id"):
            v = self.sb.auswahl("videos", [("select", "schnittliste"), ("id", f"eq.{auftrag['vorlage_video_id']}")])
            vorher = v[0].get("schnittliste") if v else None
        plan = self.planen(clips, aufgabe, firma, auftrag.get("wunsch"), vorher)

        # Rendern
        self.fortschritt(auftrag, "Video wird gerendert")
        ausgabe, srt, text = self.rendern(clips, plan, ordner)

        # Hochladen + Entwurf anlegen
        self.fortschritt(auftrag, "Wird hochgeladen")
        pfad = f"{auftrag['company_id']}/{uuid.uuid4()}.mp4"
        self.sb.hochladen("videos", pfad, ausgabe, "video/mp4")
        caption = (plan.get("caption") or "").strip()
        tags = " ".join(h if h.startswith("#") else "#" + h for h in plan.get("hashtags", []) if h)
        felder = {
            "titel": (plan.get("titel") or aufgabe.get("titel") or "KI-Video")[:100],
            "caption": f"{caption}\n\n{tags}".strip(),
            "storage_path": pfad,
            "untertitel_srt": srt or None,
            "transkript": text or None,
            "schnittliste": plan,
            "ki_erstellt": True,
            "task_id": auftrag["task_id"],
            "feedback": None,
        }

        vorlage = None
        if auftrag.get("vorlage_video_id"):
            r = self.sb.auswahl("videos", [("select", "id,status,storage_path,in_supabase"), ("id", f"eq.{auftrag['vorlage_video_id']}")])
            vorlage = r[0] if r and r[0]["status"] in ("entwurf", "aenderung") else None
        if vorlage:
            # Bisherigen Entwurf ersetzen
            self.sb.aendern("videos", [vorlage["id"]], {**felder, "status": "entwurf"})
            if vorlage.get("storage_path") and vorlage.get("in_supabase"):
                self.sb.loeschen("videos", [vorlage["storage_path"]])
            video_id = vorlage["id"]
        else:
            video_id = self.sb.einfuegen("videos", {**felder, "company_id": auftrag["company_id"], "status": "entwurf"})["id"]

        try:
            self.sb.einfuegen("ki_vorschlaege", {
                "company_id": auftrag["company_id"], "art": "schnitt",
                "eingabe": {"clips": len(clips), "wunsch": auftrag.get("wunsch")}, "ausgabe": plan,
            })
        except Exception:
            pass
        self.sb.aendern("schnitt_auftraege", [auftrag["id"]], {
            "status": "fertig", "video_id": video_id, "fortschritt": "Fertig", "fertig_am": jetzt().isoformat(),
        })
        log.info("KI-Video fertig: %s", felder["titel"])

    # --- Schnittplan von der KI ---
    def planen(self, clips: list, aufgabe: dict, firma: dict, wunsch, vorher) -> dict:
        ziel = min(MAX_SEKUNDEN, int(aufgabe.get("ziel_sekunden") or 20))
        beschreibung = []
        for c in clips:
            kopf = f"Clip {c['nr']} ({'Foto' if c['bild'] else 'Video'}, Dauer {c['dauer']:.1f} s)"
            if c["saetze"]:
                zeilen = "\n".join(f"  [{s['start']:.2f}–{s['ende']:.2f}] {s['text']}" for s in c["saetze"])
                beschreibung.append(f"{kopf}:\n{zeilen}")
            else:
                beschreibung.append(f"{kopf}: ohne Sprache")
        profil = "\n".join(x for x in [
            f"Firma: {firma['name']}",
            firma.get("branche") and f"Branche/Ort: {firma['branche']}",
            firma.get("tonfall") and f"Tonfall: {firma['tonfall']}",
            firma.get("ki_hinweise") and f"Wichtig/No-Gos: {firma['ki_hinweise']}",
        ] if x)
        system = (
            "Du bist Cutter für Kurzvideos (TikTok, Instagram Reels, YouTube Shorts) einer kleinen Agentur aus der Lausitz. "
            "Du bekommst Rohclips mit Transkript und Zeitstempeln und planst daraus EIN fertiges Hochkant-Video. "
            "Erfinde keine Fakten, Preise oder Angebote. Antworte nur als JSON."
        )
        nutzer = (
            f"{profil}\n\nDrehaufgabe: {aufgabe.get('titel', '')}\n"
            + (f"Anleitung: {aufgabe['anleitung']}\n" if aufgabe.get("anleitung") else "")
            + (f"Geplanter Sprechtext: {aufgabe['sprechtext']}\n" if aufgabe.get("sprechtext") else "")
            + f"Ziel-Länge: etwa {ziel} Sekunden (höchstens {MAX_SEKUNDEN}).\n"
            + (f"\nWUNSCH ZUR ÄNDERUNG: {wunsch}\nBisheriger Schnitt: {json.dumps(vorher, ensure_ascii=False)[:1500]}\n" if wunsch else "")
            + "\nRohclips:\n" + "\n".join(beschreibung)
            + "\n\nRegeln für den Schnitt:\n"
              "- Nimm nur gelungene Stellen. Wurde etwas mehrfach gesagt, nimm den besten (meist letzten vollständigen) Versuch.\n"
              "- Schneide Versprecher, 'ähm', Abbrüche und Pausen über 0,6 s heraus.\n"
              "- Sprechstellen 0,1 s vor dem ersten Wort beginnen und 0,3 s nach dem letzten enden lassen.\n"
              "- Clips ohne Sprache als Zwischenbilder (je 1,5–4 s) zwischen oder nach den Sprechstellen.\n"
              "- Die erste Sekunde muss neugierig machen.\n"
              "- Reihenfolge so, dass es Sinn ergibt (meist wie im Sprechtext).\n\n"
              'JSON: {"teile": [{"clip": 1, "start": 0.0, "ende": 2.5}], "titel": "kurzer Titel", '
              '"caption": "1–3 Sätze mit Aufhänger und Handlungsaufforderung, höchstens 2 Emojis", '
              '"hashtags": ["#Forst", "..."]}'
        )
        try:
            plan = self.ki.json_antwort(system, nutzer)
        except Exception as err:
            log.warning("KI-Plan fehlgeschlagen, nehme einfachen Schnitt: %s", err)
            plan = {}

        nach_nr = {c["nr"]: c for c in clips}
        teile = []
        for t in plan.get("teile") or []:
            try:
                c = nach_nr[int(t["clip"])]
                a = max(0.0, float(t["start"]))
                e = min(c["dauer"], float(t["ende"]))
            except (KeyError, ValueError, TypeError):
                continue
            if e - a >= 0.4:
                teile.append({"clip": c["nr"], "start": round(a, 2), "ende": round(e, 2)})
        if not teile:
            teile = self.einfacher_plan(clips, ziel)
        # Höchstlänge einhalten
        gesamt, gekuerzt = 0.0, []
        for t in teile:
            rest = MAX_SEKUNDEN - gesamt
            if rest < 0.4:
                break
            if t["ende"] - t["start"] > rest:
                t = {**t, "ende": round(t["start"] + rest, 2)}
            gekuerzt.append(t)
            gesamt += t["ende"] - t["start"]
        plan["teile"] = gekuerzt
        return plan

    @staticmethod
    def einfacher_plan(clips: list, ziel: int) -> list:
        """Ohne KI: Sprechstellen vom ersten bis letzten Wort, sonst die Mitte des Clips."""
        teile, pro_clip = [], max(1.5, ziel / max(1, len(clips)))
        for c in clips:
            if c["saetze"]:
                a = max(0.0, c["saetze"][0]["start"] - 0.1)
                e = min(c["dauer"], c["saetze"][-1]["ende"] + 0.3)
            else:
                laenge = min(c["dauer"], pro_clip)
                a = max(0.0, (c["dauer"] - laenge) / 2)
                e = a + laenge
            if e - a >= 0.4:
                teile.append({"clip": c["nr"], "start": round(a, 2), "ende": round(e, 2)})
        return teile

    # --- Rendern mit ffmpeg ---
    def rendern(self, clips: list, plan: dict, ordner: str):
        nach_nr = {c["nr"]: c for c in clips}
        eingaben, filter_teile, paare = [], [], []
        bloecke, versatz = [], 0.0

        for i, t in enumerate(plan["teile"]):
            c = nach_nr[t["clip"]]
            dauer = t["ende"] - t["start"]
            if c["bild"]:
                eingaben.append(["-loop", "1", "-t", f"{dauer:.3f}", "-i", c["datei"]])
            else:
                eingaben.append(["-ss", f"{t['start']:.3f}", "-t", f"{dauer:.3f}", "-i", c["datei"]])
            vi = len(eingaben) - 1
            filter_teile.append(
                f"[{vi}:v]fps=30,scale=1080:1920:force_original_aspect_ratio=increase,"
                f"crop=1080:1920,setsar=1,format=yuv420p,trim=duration={dauer:.3f},setpts=PTS-STARTPTS[v{i}]"
            )
            if c["ton"]:
                filter_teile.append(
                    f"[{vi}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,"
                    f"atrim=duration={dauer:.3f},asetpts=PTS-STARTPTS[a{i}]"
                )
            else:
                eingaben.append(["-f", "lavfi", "-t", f"{dauer:.3f}", "-i", "anullsrc=r=48000:cl=stereo"])
                filter_teile.append(f"[{len(eingaben) - 1}:a]aformat=sample_fmts=fltp:channel_layouts=stereo[a{i}]")
            paare.append(f"[v{i}][a{i}]")

            # Untertitel auf die neue Zeitachse umrechnen
            for s in c.get("saetze", []):
                ueberlapp = min(s["ende"], t["ende"]) - max(s["start"], t["start"])
                if ueberlapp > 0 and ueberlapp >= 0.5 * (s["ende"] - s["start"]):
                    a = max(s["start"], t["start"]) - t["start"] + versatz
                    e = min(s["ende"], t["ende"]) - t["start"] + versatz
                    bloecke.append({"start": a, "ende": e, "text": s["text"]})
            versatz += dauer

        n = len(plan["teile"])
        filter_teile.append(f"{''.join(paare)}concat=n={n}:v=1:a=1[vc][ac]")
        srt = srt_bauen(bloecke) if bloecke else ""
        if srt:
            with open(os.path.join(ordner, "untertitel.srt"), "w", encoding="utf-8") as f:
                f.write(srt)
            stil = (f"FontName={self.schrift},FontSize=10,Bold=1,PrimaryColour=&H00FFFFFF,"
                    "OutlineColour=&H00000000,BorderStyle=1,Outline=2,Shadow=0,Alignment=2,MarginV=55")
            filter_teile.append(f"[vc]subtitles=untertitel.srt:force_style='{stil}'[vout]")
        else:
            filter_teile.append("[vc]null[vout]")
        # Ton: leichtes Entrauschen + auf Social-Media-Lautstärke bringen
        filter_teile.append("[ac]highpass=f=80,afftdn=nf=-25,loudnorm=I=-14:TP=-1.5:LRA=11[aout]")

        ausgabe = os.path.join(ordner, "fertig.mp4")
        befehl = ["ffmpeg", "-y", "-v", "error"]
        for e in eingaben:
            befehl += e
        befehl += [
            "-filter_complex", ";".join(filter_teile),
            "-map", "[vout]", "-map", "[aout]",
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-maxrate", "5M", "-bufsize", "10M",
            "-profile:v", "high", "-pix_fmt", "yuv420p", "-r", "30",
            "-c:a", "aac", "-b:a", "128k", "-ar", "48000",
            "-movflags", "+faststart", "fertig.mp4",
        ]
        ausfuehren(befehl, cwd=ordner, timeout=3600)
        text = " ".join(b["text"] for b in bloecke)
        return ausgabe, srt, text

    # --- Ein Durchlauf ---
    def durchlauf(self) -> None:
        if not self.aktiv:
            return
        try:
            self.auto_auftraege()
        except Exception as err:
            log.error("Automatische Aufträge: %s", err)
        auftrag = self.naechster()
        if auftrag:
            self.bearbeiten(auftrag)
