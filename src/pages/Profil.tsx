import { FormEvent, useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import type { Company, Plattform } from "../lib/types";
import { PLATTFORM_NAME, PLATTFORMEN } from "../lib/types";
import { fehlerText } from "../lib/helfer";
import Meldung from "../components/Meldung";
import type { BereichProps } from "./Firma";

/** Nur für Admins: Stammdaten der Firma und KI-Profil */
export default function Profil({ companyId }: BereichProps) {
  const [f, setF] = useState<Company | null>(null);
  const [meldung, setMeldung] = useState<{ text: string; art: "ok" | "fehler" } | null>(null);

  useEffect(() => {
    supabase.from("companies").select("*").eq("id", companyId).single().then(({ data }) => setF(data as Company));
  }, [companyId]);

  if (!f) return <p className="leise">Lädt …</p>;
  const set = (k: keyof Company) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  async function speichern(e: FormEvent) {
    e.preventDefault();
    const { error } = await supabase.from("companies").update({
      name: f!.name,
      betreuung: f!.betreuung,
      branche: f!.branche || null,
      tonfall: f!.tonfall || null,
      ki_hinweise: f!.ki_hinweise || null,
      freigabe_noetig: f!.freigabe_noetig,
      auto_schnitt: f!.auto_schnitt,
      standard_plattformen: f!.standard_plattformen,
      standard_uhrzeit: f!.standard_uhrzeit,
    }).eq("id", companyId);
    setMeldung(error ? { text: fehlerText(error), art: "fehler" } : { text: "Gespeichert", art: "ok" });
  }

  return (
    <form className="karte schmal" onSubmit={speichern}>
      <h3>Firma &amp; KI-Profil</h3>
      <label>Name<input value={f.name} onChange={set("name")} required /></label>
      <label>
        Paket
        <select value={f.betreuung} onChange={set("betreuung")}>
          <option value="selbst_filmen">Selbst filmen</option>
          <option value="komplett">Komplett (wir filmen)</option>
        </select>
      </label>
      <p className="leise klein">Diese Angaben bekommt die KI bei jedem Vorschlag mit, damit Texte zum Betrieb passen.</p>
      <label>Branche<input value={f.branche ?? ""} onChange={set("branche")} placeholder="z. B. Bäckerei in Forst (Lausitz)" /></label>
      <label>Tonfall<input value={f.tonfall ?? ""} onChange={set("tonfall")} placeholder="z. B. locker, duzen, regional, etwas Humor" /></label>
      <label>
        Wichtig / No-Gos
        <textarea rows={4} value={f.ki_hinweise ?? ""} onChange={set("ki_hinweise")}
          placeholder={"z. B. Spezialität: Pfefferkuchen nach Familienrezept\nKeine Preise nennen\nImmer #Forst und #Lausitz verwenden"} />
      </label>

      <h3>Automatik</h3>
      <label className="schalter">
        <input type="checkbox" checked={f.auto_schnitt} onChange={(e) => setF({ ...f, auto_schnitt: e.target.checked })} />
        KI schneidet automatisch, wenn der Kunde Clips hochgeladen hat
      </label>
      <label className="schalter">
        <input type="checkbox" checked={f.freigabe_noetig} onChange={(e) => setF({ ...f, freigabe_noetig: e.target.checked })} />
        Kunde muss Videos vor dem Posten freigeben
      </label>
      <fieldset>
        <legend>Standard-Plattformen</legend>
        {PLATTFORMEN.map((p: Plattform) => (
          <label key={p} className="schalter">
            <input
              type="checkbox"
              checked={f.standard_plattformen.includes(p)}
              onChange={() => setF({
                ...f,
                standard_plattformen: f.standard_plattformen.includes(p)
                  ? f.standard_plattformen.filter((x) => x !== p)
                  : [...f.standard_plattformen, p],
              })}
            /> {PLATTFORM_NAME[p]}
          </label>
        ))}
      </fieldset>
      <label>
        Standard-Uhrzeit zum Posten
        <input type="time" value={f.standard_uhrzeit.slice(0, 5)} onChange={(e) => setF({ ...f, standard_uhrzeit: e.target.value })} />
        <span className="leise klein">Nach „✓ Passt“ wird zur nächsten dieser Uhrzeiten gepostet.</span>
      </label>
      <Meldung text={meldung?.text} art={meldung?.art} />
      <button className="knopf">Speichern</button>
    </form>
  );
}
