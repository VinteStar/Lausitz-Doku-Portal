import { FormEvent, useState } from "react";
import { FIRMENNAME, SLOGAN, UNTERTITEL } from "../config";
import { supabase } from "../lib/supabase";
import { OFFENER_CODE } from "../lib/auth";
import { fehlerText } from "../lib/helfer";
import Meldung from "../components/Meldung";
import { Logo } from "../components/Layout";

export default function Login() {
  const [modus, setModus] = useState<"login" | "registrieren">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [passwort, setPasswort] = useState("");
  const [code, setCode] = useState("");
  const [fehler, setFehler] = useState("");
  const [info, setInfo] = useState("");
  const [laeuft, setLaeuft] = useState(false);

  async function absenden(e: FormEvent) {
    e.preventDefault();
    setFehler("");
    setInfo("");
    setLaeuft(true);
    try {
      if (modus === "login") {
        const { error } = await supabase.auth.signInWithPassword({ email, password: passwort });
        if (error) throw error;
      } else {
        if (code.trim()) localStorage.setItem(OFFENER_CODE, code.trim());
        const { data, error } = await supabase.auth.signUp({
          email,
          password: passwort,
          options: { data: { full_name: name }, emailRedirectTo: window.location.origin + window.location.pathname },
        });
        if (error) throw error;
        if (!data.session) {
          setInfo("Fast geschafft: Bitte bestätige deine E-Mail-Adresse und melde dich dann an.");
          setModus("login");
        }
      }
    } catch (e) {
      setFehler(fehlerText(e));
    } finally {
      setLaeuft(false);
    }
  }

  return (
    <div className="login">
      <aside className="login-held">
        <div className="marke">
          <Logo />
          <span className="marke-name">{FIRMENNAME}</span>
        </div>
        <h2>{SLOGAN}</h2>
        <ul>
          <li><b>🎥</b> Filmen mit Anleitung und Sprechtext direkt im Handy</li>
          <li><b>✨</b> KI schneidet, untertitelt und schreibt die Beschreibung</li>
          <li><b>🚀</b> Automatisch auf Instagram, TikTok und YouTube</li>
          <li><b>📊</b> Alle Aufrufe und Zahlen an einem Ort</li>
        </ul>
        <p className="klein">Aus Forst und Cottbus – für die ganze Lausitz.</p>
      </aside>
      <form className="karte login-karte" onSubmit={absenden}>
        <div className="login-kopf">
          <Logo gross />
          <div>
            <h1>{modus === "login" ? "Willkommen zurück" : "Konto erstellen"}</h1>
            <p className="leise" style={{ margin: 0 }}>{FIRMENNAME} · {UNTERTITEL}</p>
          </div>
        </div>

        <div className="reiter">
          <button type="button" className={modus === "login" ? "aktiv" : ""} onClick={() => setModus("login")}>Anmelden</button>
          <button type="button" className={modus === "registrieren" ? "aktiv" : ""} onClick={() => setModus("registrieren")}>Registrieren</button>
        </div>

        {modus === "registrieren" && (
          <label>Dein Name<input value={name} onChange={(e) => setName(e.target.value)} required /></label>
        )}
        <label>E-Mail<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" /></label>
        <label>
          Passwort
          <input
            type="password"
            value={passwort}
            onChange={(e) => setPasswort(e.target.value)}
            required
            minLength={8}
            autoComplete={modus === "login" ? "current-password" : "new-password"}
          />
        </label>
        {modus === "registrieren" && (
          <label>
            Einladungscode deiner Firma
            <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="z. B. 7F3A9C21" />
          </label>
        )}

        <Meldung text={fehler} />
        <Meldung text={info} art="info" />
        <button className="knopf breit" disabled={laeuft}>
          {laeuft ? "Bitte warten …" : modus === "login" ? "Anmelden" : "Konto erstellen"}
        </button>
      </form>
    </div>
  );
}
