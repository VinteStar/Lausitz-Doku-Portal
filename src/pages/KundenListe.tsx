import { FormEvent, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../lib/supabase";
import type { Company, Video } from "../lib/types";
import { fehlerText } from "../lib/helfer";
import Meldung from "../components/Meldung";
import PiStatus from "../components/PiStatus";

interface Zeile extends Company {
  offen: number;     // Videos, die auf den Kunden warten
  entwuerfe: number; // Videos, die auf dein ✓ warten
  fehler: number;    // Videos mit Fehler
  geplant: number;
}

export default function KundenListe() {
  const [kunden, setKunden] = useState<Zeile[]>([]);
  const [name, setName] = useState("");
  const [betreuung, setBetreuung] = useState<Company["betreuung"]>("selbst_filmen");
  const [fehler, setFehler] = useState("");

  async function laden() {
    const [{ data: firmen }, { data: videos }] = await Promise.all([
      supabase.from("companies").select("*").order("name"),
      supabase.from("videos").select("company_id,status"),
    ]);
    const zaehle = (cid: string, s: Video["status"][]) =>
      (videos ?? []).filter((v) => v.company_id === cid && s.includes(v.status as Video["status"])).length;
    setKunden(
      (firmen ?? []).map((f) => ({
        ...(f as Company),
        offen: zaehle(f.id, ["zur_freigabe"]),
        entwuerfe: zaehle(f.id, ["entwurf"]),
        fehler: zaehle(f.id, ["fehler", "aenderung"]),
        geplant: zaehle(f.id, ["geplant"]),
      })),
    );
  }

  useEffect(() => {
    laden();
  }, []);

  async function anlegen(e: FormEvent) {
    e.preventDefault();
    setFehler("");
    const { error } = await supabase.from("companies").insert({ name, betreuung });
    if (error) return setFehler(fehlerText(error));
    setName("");
    laden();
  }

  return (
    <>
      <h1>Kunden</h1>
      <PiStatus />
      <div className="raster">
        {kunden.map((k) => (
          <Link key={k.id} to={`/firma/${k.id}`} className="karte kunde-karte">
            <h3>{k.name}</h3>
            <p className="leise">{k.betreuung === "komplett" ? "Komplett (wir filmen)" : "Selbst filmen"}</p>
            <div className="chips">
              {k.entwuerfe > 0 && <span className="chip blau">{k.entwuerfe} warten auf dein ✓</span>}
              {k.offen > 0 && <span className="chip gelb">{k.offen} warten auf Freigabe</span>}
              {k.fehler > 0 && <span className="chip rot">{k.fehler} brauchen dich</span>}
              {k.geplant > 0 && <span className="chip blau">{k.geplant} geplant</span>}
            </div>
            <p className="leise klein">Einladungscode: <code>{k.einladungscode}</code></p>
          </Link>
        ))}
        {kunden.length === 0 && <p className="leise">Noch keine Kunden. Lege unten den ersten an.</p>}
      </div>

      <form className="karte schmal" onSubmit={anlegen}>
        <h3>Neuen Kunden anlegen</h3>
        <label>Firmenname<input value={name} onChange={(e) => setName(e.target.value)} required /></label>
        <label>
          Paket
          <select value={betreuung} onChange={(e) => setBetreuung(e.target.value as Company["betreuung"])}>
            <option value="selbst_filmen">Selbst filmen (Kunde dreht nach Anleitung)</option>
            <option value="komplett">Komplett (wir filmen vor Ort)</option>
          </select>
        </label>
        <Meldung text={fehler} />
        <button className="knopf">Anlegen</button>
        <p className="leise klein">Danach bekommt die Firma einen Einladungscode. Damit registrieren sich die Mitarbeiter im Portal.</p>
      </form>
    </>
  );
}
