#!/usr/bin/env python3
"""
Archiv-Dienst für den Raspberry Pi
==================================

Holt neue Kunden-Uploads (Rohclips und fertige Videos) aus Supabase,
speichert sie auf dem NAS und löscht sie nach einer Frist aus Supabase.

  Kunde lädt hoch -> Supabase -> (dieser Dienst) -> NAS
                                       |
                 nach X Tagen in Supabase gelöscht, bleibt auf dem NAS

Läuft dauerhaft (systemd) und braucht nur Python 3, keine Zusatzpakete.
Verbindungen gehen nur von innen nach außen: an Fritzbox und NAS muss
nichts geöffnet werden.

Einstellungen stehen in archiv.env (siehe archiv.env.example).
Test: python3 archiv_dienst.py --einmal
"""

import json
import logging
import os
import shutil
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

VERSION = "1.1"
log = logging.getLogger("archiv")


# ---------------------------------------------------------------------------
# Einstellungen
# ---------------------------------------------------------------------------
def env_datei_laden(pfad: str) -> None:
    """Liest KEY=WERT-Zeilen aus einer Datei (falls nicht schon gesetzt)."""
    if not os.path.exists(pfad):
        return
    with open(pfad, encoding="utf-8") as f:
        for zeile in f:
            zeile = zeile.strip()
            if not zeile or zeile.startswith("#") or "=" not in zeile:
                continue
            k, v = zeile.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


class Config:
    def __init__(self) -> None:
        env_datei_laden(os.path.join(os.path.dirname(os.path.abspath(__file__)), "archiv.env"))
        self.url = os.environ.get("SUPABASE_URL", "").rstrip("/")
        self.key = os.environ.get("SUPABASE_KEY", "")
        self.nas_mount = os.environ.get("NAS_MOUNT", "/mnt/nas")
        self.nas_pfad = os.environ.get("NAS_PFAD", os.path.join(self.nas_mount, "kunden"))
        self.rohclip_tage = int(os.environ.get("ROHCLIP_TAGE", "14"))
        self.video_tage = int(os.environ.get("VIDEO_TAGE", "7"))
        self.intervall = int(os.environ.get("INTERVALL", "60"))
        self.min_frei_gb = float(os.environ.get("MIN_FREI_GB", "20"))
        self.mount_pruefen = os.environ.get("MOUNT_PRUEFEN", "ja").lower() not in ("nein", "0", "false")
        if not self.url or not self.key:
            sys.exit("SUPABASE_URL und SUPABASE_KEY fehlen (archiv.env ausfüllen)")


# ---------------------------------------------------------------------------
# Supabase (REST + Storage) mit Bordmitteln
# ---------------------------------------------------------------------------
class Supabase:
    def __init__(self, url: str, key: str) -> None:
        self.url = url
        self.key = key

    def _kopf(self, extra=None) -> dict:
        h = {"apikey": self.key, "Authorization": f"Bearer {self.key}"}
        h.update(extra or {})
        return h

    def _anfrage(self, methode: str, pfad: str, daten=None, kopf=None, timeout=60):
        body = None if daten is None else json.dumps(daten).encode()
        h = self._kopf(kopf)
        if body is not None:
            h["Content-Type"] = "application/json"
        req = urllib.request.Request(self.url + pfad, data=body, headers=h, method=methode)
        return urllib.request.urlopen(req, timeout=timeout)

    # --- Datenbank ---
    def auswahl(self, tabelle: str, filter_: list) -> list:
        q = urllib.parse.urlencode(filter_, safe="(),*:.")
        with self._anfrage("GET", f"/rest/v1/{tabelle}?{q}") as r:
            return json.loads(r.read() or b"[]")

    def aendern(self, tabelle: str, ids: list, felder: dict) -> None:
        if not ids:
            return
        liste = ",".join(ids)
        with self._anfrage("PATCH", f"/rest/v1/{tabelle}?id=in.({liste})", felder, {"Prefer": "return=minimal"}):
            pass

    def einfuegen(self, tabelle: str, daten: dict) -> dict:
        with self._anfrage("POST", f"/rest/v1/{tabelle}", daten, {"Prefer": "return=representation"}) as r:
            return json.loads(r.read())[0]

    def aendern_mit_filter(self, tabelle: str, filter_: list, felder: dict) -> list:
        q = urllib.parse.urlencode(filter_, safe="(),*:.")
        with self._anfrage("PATCH", f"/rest/v1/{tabelle}?{q}", felder, {"Prefer": "return=representation"}) as r:
            return json.loads(r.read() or b"[]")

    def hochladen(self, bucket: str, pfad: str, datei: str, typ: str) -> None:
        ziel = urllib.parse.quote(pfad, safe="/")
        with open(datei, "rb") as f:
            daten = f.read()
        req = urllib.request.Request(
            f"{self.url}/storage/v1/object/{bucket}/{ziel}", data=daten, method="POST",
            headers=self._kopf({"Content-Type": typ, "x-upsert": "false"}),
        )
        with urllib.request.urlopen(req, timeout=600):
            pass

    def eintragen(self, tabelle: str, daten: dict) -> None:
        kopf = {"Prefer": "resolution=merge-duplicates,return=minimal"}
        with self._anfrage("POST", f"/rest/v1/{tabelle}", daten, kopf):
            pass

    # --- Speicher ---
    def herunterladen(self, bucket: str, pfad: str, ziel: str) -> int:
        quelle = urllib.parse.quote(pfad, safe="/")
        req = urllib.request.Request(
            f"{self.url}/storage/v1/object/authenticated/{bucket}/{quelle}", headers=self._kopf()
        )
        geschrieben = 0
        with urllib.request.urlopen(req, timeout=120) as r, open(ziel, "wb") as f:
            erwartet = r.headers.get("Content-Length")
            while True:
                teil = r.read(1024 * 1024)
                if not teil:
                    break
                f.write(teil)
                geschrieben += len(teil)
            f.flush()
            os.fsync(f.fileno())
        if erwartet and int(erwartet) != geschrieben:
            raise IOError(f"Download unvollständig ({geschrieben} von {erwartet} Bytes)")
        return geschrieben

    def loeschen(self, bucket: str, pfade: list) -> None:
        if not pfade:
            return
        with self._anfrage("DELETE", f"/storage/v1/object/{bucket}", {"prefixes": pfade}):
            pass


# ---------------------------------------------------------------------------
# Hilfen
# ---------------------------------------------------------------------------
UMLAUTE = str.maketrans({"ä": "ae", "ö": "oe", "ü": "ue", "Ä": "Ae", "Ö": "Oe", "Ü": "Ue", "ß": "ss"})


def kuerzel(text: str, laenge: int = 50) -> str:
    """Macht aus beliebigem Text einen sicheren Ordner-/Dateinamen."""
    t = (text or "").translate(UMLAUTE)
    t = unicodedata.normalize("NFKD", t).encode("ascii", "ignore").decode()
    erlaubt = "".join(c if c.isalnum() else "-" for c in t).strip("-").lower()
    while "--" in erlaubt:
        erlaubt = erlaubt.replace("--", "-")
    return (erlaubt or "ohne-name")[:laenge].strip("-")


def zeitpunkt(iso: str) -> datetime:
    return datetime.fromisoformat(iso.replace("Z", "+00:00"))


def jetzt() -> datetime:
    return datetime.now(timezone.utc)


def endung(pfad: str) -> str:
    return os.path.splitext(pfad)[1].lower() or ".mp4"


def firmen_ordner(eintrag: dict) -> str:
    name = (eintrag.get("companies") or {}).get("name") or "firma"
    return f"{kuerzel(name, 40)}_{eintrag['company_id'][:8]}"


def ziel_relativ(art: str, e: dict) -> str:
    t = zeitpunkt(e["created_at"]).astimezone()
    if art == "raw_clips":
        aufgabe = (e.get("tasks") or {}).get("titel") or "ohne-aufgabe"
        name = os.path.splitext(e.get("dateiname") or "clip")[0]
        datei = f"{t:%Y%m%d-%H%M%S}_{kuerzel(name, 40)}_{e['id'][:6]}{endung(e['storage_path'])}"
        return os.path.join(firmen_ordner(e), "rohclips", f"{t:%Y-%m}", kuerzel(aufgabe, 40), datei)
    datei = f"{t:%Y%m%d}_{kuerzel(e.get('titel') or 'video', 50)}_{e['id'][:6]}{endung(e['storage_path'])}"
    return os.path.join(firmen_ordner(e), "videos", f"{t:%Y-%m}", datei)


# ---------------------------------------------------------------------------
# Der eigentliche Dienst
# ---------------------------------------------------------------------------
class ArchivDienst:
    BUCKET = {"raw_clips": "rohclips", "videos": "videos"}
    MAX_VERSUCHE = 5

    def __init__(self, cfg: Config, sb: Supabase) -> None:
        self.cfg = cfg
        self.sb = sb
        self.versuche: dict = {}
        self.letzter_fehler = None
        # KI-Schnitt (nur wenn MISTRAL_API_KEY gesetzt und ffmpeg installiert ist)
        try:
            from schnitt import SchnittDienst
            self.schnitt = SchnittDienst(cfg, sb)
        except Exception as err:  # z. B. Datei fehlt
            log.warning("KI-Schnitt nicht verfügbar: %s", err)
            self.schnitt = None

    # --- NAS bereit? ---
    def nas_pruefen(self):
        """Gibt (ok, frei_gb, gesamt_gb, fehler) zurück."""
        if self.cfg.mount_pruefen and not os.path.ismount(self.cfg.nas_mount):
            # Wichtig: sonst würde auf die SD-Karte/SSD des Pi geschrieben!
            return False, None, None, f"NAS ist nicht eingebunden ({self.cfg.nas_mount})"
        try:
            os.makedirs(self.cfg.nas_pfad, exist_ok=True)
            test = os.path.join(self.cfg.nas_pfad, ".schreibtest")
            with open(test, "w") as f:
                f.write("ok")
            os.remove(test)
        except OSError as e:
            return False, None, None, f"Kann nicht aufs NAS schreiben: {e}"
        nutzung = shutil.disk_usage(self.cfg.nas_pfad)
        frei = round(nutzung.free / 1e9, 1)
        gesamt = round(nutzung.total / 1e9, 1)
        if frei < self.cfg.min_frei_gb:
            return False, frei, gesamt, f"NAS fast voll ({frei} GB frei)"
        return True, frei, gesamt, None

    # --- Neue Dateien aufs NAS ---
    def offene(self, tabelle: str) -> list:
        felder = "id,company_id,storage_path,created_at,groesse,dateiname,companies(name),tasks(titel)" \
            if tabelle == "raw_clips" else "id,company_id,storage_path,created_at,titel,companies(name)"
        return self.sb.auswahl(tabelle, [
            ("select", felder),
            ("archiv_status", "eq.wartet"),
            ("in_supabase", "eq.true"),
            ("storage_path", "not.is.null"),
            ("order", "created_at.asc"),
            ("limit", "20"),
        ])

    def archivieren(self, tabelle: str, e: dict) -> None:
        rel = ziel_relativ(tabelle, e)
        ziel = os.path.join(self.cfg.nas_pfad, rel)
        os.makedirs(os.path.dirname(ziel), exist_ok=True)
        teil = ziel + ".teil"
        try:
            groesse = self.sb.herunterladen(self.BUCKET[tabelle], e["storage_path"], teil)
            if e.get("groesse") and int(e["groesse"]) != groesse:
                raise IOError(f"Größe stimmt nicht ({groesse} statt {e['groesse']} Bytes)")
            os.replace(teil, ziel)
        except urllib.error.HTTPError as err:
            if os.path.exists(teil):
                os.remove(teil)
            if err.code in (400, 404):
                self.sb.aendern(tabelle, [e["id"]], {
                    "archiv_status": "fehler",
                    "archiv_fehler": "Datei im Online-Speicher nicht gefunden",
                })
                log.warning("%s %s: Datei fehlt in Supabase", tabelle, e["id"])
                return
            raise
        except Exception:
            if os.path.exists(teil):
                os.remove(teil)
            raise

        self.sb.aendern(tabelle, [e["id"]], {
            "archiv_status": "archiviert",
            "nas_pfad": rel,
            "archiviert_am": jetzt().isoformat(),
            "archiv_fehler": None,
        })
        self.versuche.pop(e["id"], None)
        log.info("archiviert: %s (%.1f MB)", rel, groesse / 1e6)

    def neue_archivieren(self) -> int:
        wartend = 0
        for tabelle in ("raw_clips", "videos"):
            liste = self.offene(tabelle)
            wartend += len(liste)
            for e in liste:
                try:
                    self.archivieren(tabelle, e)
                    wartend -= 1
                except Exception as err:  # Netz weg, NAS weg ... -> später nochmal
                    n = self.versuche.get(e["id"], 0) + 1
                    self.versuche[e["id"]] = n
                    log.error("Fehler bei %s %s (Versuch %d): %s", tabelle, e["id"], n, err)
                    if n >= self.MAX_VERSUCHE:
                        self.sb.aendern(tabelle, [e["id"]], {
                            "archiv_status": "fehler",
                            "archiv_fehler": f"{n} Versuche fehlgeschlagen: {err}"[:500],
                        })
        return wartend

    # --- Alte Dateien aus Supabase löschen (bleiben auf dem NAS) ---
    def nas_datei_ok(self, rel: str) -> bool:
        if not rel:
            return False
        pfad = os.path.join(self.cfg.nas_pfad, rel)
        return os.path.isfile(pfad) and os.path.getsize(pfad) > 0

    def aufraeumen(self) -> None:
        regeln = [
            ("raw_clips", self.cfg.rohclip_tage, [("created_at", None)]),
            ("videos", self.cfg.video_tage, [("updated_at", None), ("status", "eq.veroeffentlicht")]),
        ]
        for tabelle, tage, extra in regeln:
            if tage < 0:
                continue  # -1 = nie löschen
            grenze = (jetzt() - timedelta(days=tage)).isoformat()
            filt = [
                ("select", "id,storage_path,nas_pfad"),
                ("archiv_status", "eq.archiviert"),
                ("in_supabase", "eq.true"),
                ("limit", "100"),
            ]
            for feld, wert in extra:
                filt.append((feld, wert if wert else f"lt.{grenze}"))
            liste = self.sb.auswahl(tabelle, filt)

            sicher = [e for e in liste if self.nas_datei_ok(e.get("nas_pfad"))]
            fehlt = [e["id"] for e in liste if e not in sicher]
            if fehlt:
                # Datei auf dem NAS nicht gefunden -> lieber neu archivieren statt löschen
                log.warning("%d Dateien fehlen auf dem NAS, werden neu archiviert", len(fehlt))
                self.sb.aendern(tabelle, fehlt, {"archiv_status": "wartet", "nas_pfad": None})
            if sicher:
                self.sb.loeschen(self.BUCKET[tabelle], [e["storage_path"] for e in sicher])
                self.sb.aendern(tabelle, [e["id"] for e in sicher], {"in_supabase": False})
                log.info("%d Dateien aus Supabase gelöscht (%s, älter als %d Tage)", len(sicher), tabelle, tage)

    # --- Lebenszeichen fürs Portal ---
    def melden(self, info: dict) -> None:
        try:
            self.sb.eintragen("system_status", {
                "name": "raspberry-pi",
                "zuletzt": jetzt().isoformat(),
                "info": {**info, "version": VERSION},
            })
        except Exception as err:
            log.error("Lebenszeichen fehlgeschlagen: %s", err)

    # --- Ein Durchlauf ---
    def durchlauf(self) -> None:
        ok, frei, gesamt, fehler = self.nas_pruefen()
        wartend = 0
        if ok:
            try:
                wartend = self.neue_archivieren()
                self.aufraeumen()
            except Exception as err:
                fehler = f"Verbindung zu Supabase: {err}"
                log.error(fehler)
        else:
            log.error(fehler)
        schnitt_aktiv = bool(self.schnitt and self.schnitt.aktiv)
        self.melden({"frei_gb": frei, "gesamt_gb": gesamt, "wartend": wartend, "fehler": fehler, "schnitt": schnitt_aktiv})
        # KI-Schnitt (kann ein paar Minuten dauern)
        if schnitt_aktiv:
            try:
                self.schnitt.durchlauf()
            except Exception as err:
                log.error("KI-Schnitt: %s", err)


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    cfg = Config()
    dienst = ArchivDienst(cfg, Supabase(cfg.url, cfg.key))
    log.info("Archiv-Dienst %s gestartet – Ziel: %s", VERSION, cfg.nas_pfad)
    if "--einmal" in sys.argv:
        dienst.durchlauf()
        return
    while True:
        try:
            dienst.durchlauf()
        except Exception as err:  # niemals ganz abstürzen
            log.exception("Unerwarteter Fehler: %s", err)
        time.sleep(cfg.intervall)


if __name__ == "__main__":
    main()
