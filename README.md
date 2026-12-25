# Social-Media-Kundenportal – Version 2

Portal und Handy-App in einem. Läuft auf **GitHub Pages** (kostenlos), mit **Supabase** als Backend,
**Mistral** als KI und einem **Raspberry Pi**, der alle Kundenvideos auf dein **NAS** holt.

## Was es kann

| Für Kunden | Für dich (Admin) |
|---|---|
| Drehaufgaben sehen, **mit Anleitung filmen**: Teleprompter, Rahmen, Live-Hinweise (hochkant, Licht, Wackeln, Abstand) | Kunden anlegen (mit Einladungscode), KI-Profil pro Firma |
| Alternativ mit der normalen Handykamera filmen – der Clip wird **vor dem Upload geprüft** | Drehaufgaben mit Anleitung, Sprechtext, Kamera und Länge |
| Fertige Videos ansehen, freigeben oder Änderung wünschen | **✨ KI:** Ideen für Drehaufgaben, Sprechtexte, Captions mit Hashtags, Untertitel |
| Zahlen: Aufrufe, Likes, Kommentare, Shares, Follower | Rohmaterial mit Prüfergebnis und Archiv-Status |
| Instagram, TikTok, YouTube verbinden (ohne Passwort weiterzugeben) | Automatisch posten (oder manuell: Download + Text kopieren) |
| | Status des Raspberry Pi und freier Platz auf dem NAS |

## So fließen die Daten

```
Handy des Kunden ──Upload──► Supabase (Zwischenspeicher)
                                 │  ▲
             Raspberry Pi holt ab│  │ Portal, KI, Auto-Posten
                                 ▼  │
                         NAS (dauerhaftes Archiv)

Rohclips:  nach 14 Tagen aus Supabase gelöscht  → nur noch auf dem NAS
Videos:    7 Tage nach Veröffentlichung gelöscht → nur noch auf dem NAS
```
Die Fristen stellst du in `pi/archiv.env` ein. Gelöscht wird nur, wenn die Datei nachweislich auf dem NAS liegt.

## Ordner

```
src/                         Web-App (React + TypeScript + Vite)
  config.ts                  <- Firmenname und Farbe
  pages/Aufnahme.tsx         Kamera-Seite (Teleprompter, Live-Checks, Upload)
  lib/pruefung.ts            Prüfung von Clips (Format, Auflösung, Länge, Helligkeit, Größe)
  lib/gesicht.ts             Abstandserkennung (läuft nur auf dem Handy)
supabase/
  migrations/001_...sql      KOMPLETTE Datenbank (einmal ausführen)
  migrations/002_...sql      Zeitplan für Auto-Posten + Statistik
  functions/ki               KI: Captions, Drehaufgaben, Sprechtexte, Untertitel
  functions/publish-due      postet fällige Videos
  functions/fetch-stats      holt Zahlen
  functions/oauth-*          Konten verbinden
pi/
  archiv_dienst.py           Dienst für den Raspberry Pi (nur Python, keine Zusatzpakete)
  archiv.env.example         Einstellungen
  archiv-dienst.service      Autostart
```

---

# Einrichten – Schritt für Schritt

Mach die Schritte **der Reihe nach**. Nach jedem Schritt steht, woran du merkst, dass er geklappt hat.

## Schritt 1: Supabase-Projekt
1. supabase.com → **New project** → Name `social-media-portal`, **Region: Central EU (Frankfurt)**, Free-Plan.
2. Datenbank-Passwort im Passwort-Manager speichern.

✅ Links siehst du „Table Editor“, „SQL Editor“ usw.

## Schritt 2: Datenbank anlegen
1. **SQL Editor** → **New query** → kompletten Inhalt von `supabase/migrations/001_grundgeruest.sql` einfügen → **Run**.

✅ „Success. No rows returned“. Im **Table Editor** siehst du u. a. `companies`, `tasks`, `raw_clips`, `videos`.
Unter **Storage** gibt es die Buckets `rohclips` und `videos`.

> Nur EINMAL ausführen. Beim zweiten Mal gibt es Fehler „already exists“ – das ist dann kein Problem.

## Schritt 3: Login-Adressen
**Authentication → URL Configuration**:
- Site URL: deine spätere GitHub-Pages-Adresse, z. B. `https://DEINNAME.github.io/social-media-portal/`
- Redirect URLs: dieselbe Adresse und `http://localhost:5173/`

## Schritt 4: Lokal starten (am PC)
1. **Node.js** installieren (LTS-Version von nodejs.org).
2. Im Projektordner:
   ```bash
   npm install
   cp .env.example .env      # Windows: copy .env.example .env
   ```
3. In `.env` eintragen (Supabase → **Project Settings → API**): `Project URL` und den **anon/publishable** Key.
4. `npm run dev` → http://localhost:5173 öffnen.

✅ Du siehst die Login-Seite.

## Schritt 5: Dich zum Admin machen
Im Portal **Registrieren** (ohne Einladungscode). Dann im **SQL Editor**:
```sql
update profiles set rolle = 'admin'
where id = (select id from auth.users where email = 'DEINE@EMAIL.de');
```
✅ Nach Neuladen siehst du „Kunden“. Lege einen **Testkunden** an und fülle unter **Profil & KI** Branche und Tonfall aus.

## Schritt 6: Auf GitHub Pages veröffentlichen
1. Neues Repository `social-media-portal` anlegen und den Code hochladen
   (auf github.com: **Add file → Upload files** → den *Inhalt* des Ordners hineinziehen, **ohne** `node_modules`, `dist` und `.env`).
2. **Settings → Pages → Source: GitHub Actions**
3. **Settings → Secrets and variables → Actions → Variables**: `VITE_SUPABASE_URL` und `VITE_SUPABASE_ANON_KEY`
4. Unter **Actions** den Lauf „Portal veröffentlichen“ abwarten.

✅ Das Portal ist unter `https://DEINNAME.github.io/social-media-portal/` erreichbar.

> Die **Kamera-Seite funktioniert nur über https** (oder `localhost`). Zum Testen am Handy also die GitHub-Pages-Adresse nehmen.

## Schritt 7: Kamera testen
1. Am Handy das Portal öffnen, als Testkunde anmelden (mit dem Einladungscode registrieren).
2. Als Admin vorher eine Drehaufgabe mit **Sprechtext** anlegen.
3. **🎬 Mit Anleitung filmen** → Kamera erlauben → filmen → prüfen → hochladen.

✅ Im Admin-Bereich unter **Rohmaterial** taucht der Clip mit Auflösung, Dauer und „⏳ wartet aufs NAS“ auf.

Teste auf mehreren Handys (iPhone, neues und altes Android). Notiere, welche Auflösung oben angezeigt wird.

## Schritt 8: Server-Funktionen
```bash
npx supabase login
npx supabase link --project-ref DEIN-PROJEKT
npx supabase secrets set APP_URL=https://DEINNAME.github.io/social-media-portal
npx supabase secrets set CRON_SECRET=EIN-LANGES-ZUFALLSWORT
npx supabase functions deploy
```
✅ Unter **Edge Functions** stehen `ki`, `publish-due`, `fetch-stats`, `oauth-start`, `oauth-callback`.

## Schritt 9: KI (Mistral) einrichten
1. Konto auf **console.mistral.ai** anlegen (Bezahlmethode nötig, Kosten sind bei dir sehr gering).
2. **API Keys** → neuen Schlüssel erstellen.
3. `npx supabase secrets set MISTRAL_API_KEY=dein-schluessel`
4. Prüfen, welche Modelle es auf der EU-Adresse gibt:
   ```bash
   curl https://api.eu.mistral.ai/v1/models -H "Authorization: Bearer dein-schluessel"
   ```
   - Fehlt dort `mistral-large-latest`: anderes Modell setzen, z. B. `npx supabase secrets set MISTRAL_MODEL=mistral-medium-latest`
   - Fehlt das Transkriptionsmodell (`voxtral-mini-latest`): `npx supabase secrets set MISTRAL_TRANSCRIBE_URL=https://api.mistral.ai`
     (Mistral speichert Daten laut eigenen Angaben standardmäßig in der EU, garantiert ist die Region aber nur über die EU-Adresse.)

✅ In einer Drehaufgabe auf **✨ Vorschlagen** klicken – nach ein paar Sekunden steht ein Sprechtext da.

> Alle KI-Vorschläge werden in der Tabelle `ki_vorschlaege` gespeichert, inkl. ob du sie benutzt hast.
> Das sind später die Trainingsdaten für ein eigenes Modell.

**Untertitel:** Funktionieren über die Datei-Adresse des fertigen Videos. Falls Voxtral das Videoformat
nicht annimmt, kommt eine Fehlermeldung – dann bauen wir im nächsten Schritt das Herauslösen der Tonspur
auf dem Rechen-Server ein.

## Schritt 10: NAS vorbereiten (UGREEN)
1. In der UGREEN-App einen **freigegebenen Ordner** anlegen, z. B. `kundenvideos`.
2. Einen **eigenen Benutzer** für den Pi anlegen, z. B. `pi-archiv`, mit Lese-/Schreibrecht **nur** auf diesen Ordner.
3. **SMB** in den Einstellungen aktivieren.
4. Der NAS in der Fritzbox eine **feste IP** geben (Heimnetz → Netzwerk → Gerät → „Immer die gleiche IPv4-Adresse zuweisen“).
5. Empfohlen: **Verschlüsselung** des Ordners bzw. der Platten aktivieren und ein **Backup** einrichten (externe Platte).

## Schritt 11: Raspberry Pi einrichten
1. Mit dem **Raspberry Pi Imager** „Raspberry Pi OS Lite (64-bit)“ auf die SSD schreiben.
   Im Imager vorher einstellen: Benutzername, Passwort, SSH aktivieren. Pi per **LAN-Kabel** an die Fritzbox.
2. Per SSH verbinden (`ssh BENUTZER@raspberrypi.local`) und vorbereiten:
   ```bash
   sudo apt update && sudo apt full-upgrade -y
   sudo apt install -y cifs-utils
   sudo mkdir -p /mnt/nas
   ```
3. Zugangsdaten fürs NAS speichern:
   ```bash
   nano ~/.nas-zugang
   ```
   Inhalt:
   ```
   username=pi-archiv
   password=DAS-PASSWORT-DES-NAS-BENUTZERS
   ```
   Dann: `chmod 600 ~/.nas-zugang`
4. NAS dauerhaft einbinden: `sudo nano /etc/fstab` und unten anfügen (IP, Ordner, BENUTZER anpassen):
   ```
   //192.168.178.50/kundenvideos /mnt/nas cifs credentials=/home/BENUTZER/.nas-zugang,uid=BENUTZER,gid=BENUTZER,iocharset=utf8,vers=3.0,_netdev,nofail,x-systemd.automount 0 0
   ```
   Dann: `sudo systemctl daemon-reload && sudo mount -a && ls /mnt/nas`

   ✅ Kein Fehler, und `mount | grep /mnt/nas` zeigt eine Zeile.
5. Den Ordner `pi/` auf den Pi kopieren (vom PC aus):
   ```bash
   scp -r pi BENUTZER@raspberrypi.local:~/archiv
   ```
6. Auf dem Pi:
   ```bash
   cd ~/archiv
   cp archiv.env.example archiv.env
   nano archiv.env          # SUPABASE_URL und SUPABASE_KEY (den GEHEIMEN Schlüssel) eintragen
   chmod 600 archiv.env
   python3 archiv_dienst.py --einmal
   ```
   ✅ Ausgabe „archiviert: …“ für deinen Test-Clip, und im Portal steht bei Kunden „🍓 Raspberry Pi online“.
7. Autostart einrichten:
   ```bash
   sed -i "s/BENUTZER/$USER/g" archiv-dienst.service
   sudo cp archiv-dienst.service /etc/systemd/system/
   sudo systemctl enable --now archiv-dienst
   journalctl -u archiv-dienst -f      # Protokoll ansehen (Strg+C zum Beenden)
   ```

> **Sicherheit:** Der geheime Supabase-Schlüssel darf **nur** auf dem Pi in `archiv.env` stehen –
> nie auf GitHub, nie in der Web-App. Wer ihn hat, darf alles in deiner Datenbank.
> Der Pi braucht **keine** Portfreigabe in der Fritzbox.

Was der Dienst macht, wenn etwas schiefgeht:
- **NAS nicht eingebunden** → archiviert nichts (damit die SSD des Pi nicht vollläuft), meldet den Fehler im Portal.
- **NAS fast voll** (unter `MIN_FREI_GB`) → archiviert nichts, meldet es im Portal.
- **Internet weg** → versucht es beim nächsten Durchlauf wieder; nach 5 Fehlversuchen wird die Datei als Fehler markiert.
- **Datei auf dem NAS fehlt** → wird nicht aus Supabase gelöscht, sondern neu archiviert.

## Schritt 12: Plattform-Apps (später)
Callback-URL für alle: `https://DEIN-PROJEKT.supabase.co/functions/v1/oauth-callback`

| Plattform | Wo | Secrets |
|---|---|---|
| Instagram | developers.facebook.com → App → Produkt „Instagram“ (API mit Instagram-Login) | `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET` |
| TikTok | developers.tiktok.com → Login Kit + Content Posting API | `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET` |
| YouTube | console.cloud.google.com → YouTube Data API v3 + OAuth-Client | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` |

⚠️ Ohne bestandene Prüfung (Audit) posten TikTok und YouTube nur **privat**, Instagram nur für eingetragene Tester.
Bis dahin: **Herunterladen** + **Text kopieren** + **Manuell gepostet ✓**.

## Schritt 13: Zeitplan einschalten
In `supabase/migrations/002_zeitplan.sql` die zwei Platzhalter ersetzen und im SQL Editor ausführen.

---

## Schritt 14: KI-Schnitt (Video schneidet sich selbst)
So läuft es danach: **Kunde lädt Clips hoch → Raspberry Pi schneidet mit KI → Entwurf im Portal → du klickst „✓ Passt“ → wird automatisch gepostet.**

1. In Supabase im **SQL Editor** den Inhalt von `supabase/migrations/003_ki_schnitt.sql` ausführen.
2. Auf dem Pi:
   ```bash
   sudo apt install -y ffmpeg fonts-dejavu-core
   cd ~/archiv
   nano archiv.env          # MISTRAL_API_KEY eintragen (derselbe Schlüssel wie in Supabase)
   sudo systemctl restart archiv-dienst
   ```
   Die Datei `pi/schnitt.py` muss neben `archiv_dienst.py` liegen.
3. Im Portal bei jedem Kunden unter **Profil & KI → Automatik** einstellen:
   - KI schneidet automatisch (Standard: an)
   - Kunde muss freigeben (Standard: aus – dann gibst nur du frei)
   - Standard-Plattformen und Uhrzeit fürs Posten

✅ Bei Kunden steht „🍓 Raspberry Pi online · 🎬 KI-Schnitt bereit“.

Wie der Schnitt startet:
- **Automatisch**, wenn bei einer Drehaufgabe 15 Minuten lang kein neuer Clip dazukam (`SCHNITT_WARTEZEIT_MIN` in `archiv.env`)
- **Sofort**, wenn der Kunde die Aufgabe als „erledigt“ abhakt
- **Von Hand** mit **🎬 KI-Video erstellen** bei der Drehaufgabe

Was die KI macht: mitschreiben (Voxtral) → beste Stellen wählen, Versprecher und Pausen raus (Mistral) →
1080×1920 mit Untertiteln, Ton entrauscht und auf Social-Media-Lautstärke (ffmpeg) → Titel, Beschreibung, Hashtags.
Gefällt dir ein Entwurf nicht: **🔁 Neu schneiden** und einen Wunsch eintippen („kürzer“, „mit dem Ofen anfangen“).

Ein 30-Sekunden-Video braucht auf dem Raspberry Pi 5 etwa 1–3 Minuten.

## Grenzen dieser Version
- **50 MB pro Datei** im Supabase-Gratis-Tarif. Die Kamera-Seite nimmt darum höchstens 60 Sekunden auf (6 Mbit/s).
  Bei der normalen Handykamera warnt die Prüfung, wenn die Datei zu groß ist (dann 1080p statt 4K einstellen).
- Browser-Aufnahmen sind je nach Handy **MP4 oder WebM**. Für das fertige Video ist das egal, das schneidest du.
- Die Kamera im Browser filmt oft schlechter als die Kamera-App (weniger Stabilisierung, kein HDR).
  Für Produkte und wenig Licht in der Aufgabe „Normale Handykamera“ empfehlen.
- „Text folgt meiner Stimme“ nutzt die Spracherkennung des Browsers (vor allem Chrome/Android, Safari teilweise).
  Wo sie fehlt, läuft der Text im eingestellten Tempo.
- Die Abstandserkennung lädt beim ersten Mal ein kleines Modell (ca. 0,3 MB) von Google; das Kamerabild bleibt auf dem Handy.
- Untertitel werden als **.srt** erzeugt; eingebrannte Untertitel kommen mit dem Rechen-Server (KI-Schnitt).

## Datenschutz (bevor echte Kunden kommen)
- **Impressum** und **Datenschutzerklärung** (erwähnen: Supabase, Mistral, Speicherung auf eigenem NAS, Google-Modell-Download).
- **Vertrag zur Auftragsverarbeitung (AVV)** mit jedem Kunden; AVV/DPA mit Supabase und Mistral abschließen.
- NAS: eigener Benutzer für den Pi, Verschlüsselung, Backup, keine Freigabe für andere im Haushalt.
- Wer im Video zu sehen ist, muss einverstanden sein – das klärt die Firma mit ihren Mitarbeitern.

## Nächste Ideen
- [ ] Rechen-Server (Scaleway): Ton verbessern, KI-Schnitt mit Schnittliste und Editor, eingebrannte Untertitel
- [ ] E-Mail/Push, wenn ein Video auf Freigabe wartet
- [ ] Monatsbericht als PDF
- [ ] Kalenderansicht für geplante Posts
