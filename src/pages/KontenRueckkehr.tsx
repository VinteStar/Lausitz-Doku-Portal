import { Link, useSearchParams } from "react-router-dom";
import { useAuth } from "../lib/auth";
import Meldung from "../components/Meldung";

/** Hierher kommt man nach dem Verbinden eines Instagram-/TikTok-/YouTube-Kontos zurück. */
export default function KontenRueckkehr() {
  const [p] = useSearchParams();
  const { profil } = useAuth();
  const ok = p.get("ok") === "1";
  const ziel = profil?.rolle === "admin" ? "/" : "/plattformen";
  return (
    <div className="karte schmal">
      <h2>{ok ? "Konto verbunden" : "Das hat nicht geklappt"}</h2>
      <Meldung text={p.get("meldung")} art={ok ? "ok" : "fehler"} />
      <Link className="knopf" to={ziel}>Weiter</Link>
    </div>
  );
}
