import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import type { Plattform, Verbindung } from "../lib/types";
import { PLATTFORM_NAME, PLATTFORMEN } from "../lib/types";
import { datum, fehlerText } from "../lib/helfer";
import Meldung from "../components/Meldung";
import type { BereichProps } from "./Firma";

const HINWEIS: Record<Plattform, string> = {
  instagram: "Braucht ein Business- oder Creator-Konto (in Instagram unter Einstellungen → Kontoart umstellen).",
  tiktok: "Melde dich mit dem TikTok-Konto der Firma an.",
  youtube: "Melde dich mit dem Google-Konto an, dem der YouTube-Kanal gehört.",
};

export default function Plattformen({ companyId }: BereichProps) {
  const [verbindungen, setVerbindungen] = useState<Verbindung[]>([]);
  const [fehler, setFehler] = useState("");
  const [laeuft, setLaeuft] = useState<Plattform | null>(null);

  async function laden() {
    const { data } = await supabase.from("platform_connections").select("*").eq("company_id", companyId);
    setVerbindungen((data ?? []) as Verbindung[]);
  }

  useEffect(() => {
    laden();
  }, [companyId]);

  async function verbinden(plattform: Plattform) {
    setFehler("");
    setLaeuft(plattform);
    const { data, error } = await supabase.functions.invoke("oauth-start", { body: { company_id: companyId, plattform } });
    if (error || !data?.url) {
      setFehler(fehlerText(data?.error ?? error ?? "Unbekannter Fehler"));
      setLaeuft(null);
      return;
    }
    window.location.href = data.url; // weiter zum Login der Plattform
  }

  async function trennen(v: Verbindung) {
    if (!confirm(`${PLATTFORM_NAME[v.plattform]}-Konto ${v.konto_name} trennen? Geplante Videos können dann nicht mehr automatisch gepostet werden.`)) return;
    await supabase.from("platform_connections").delete().eq("id", v.id);
    laden();
  }

  return (
    <>
      <h2>Verbundene Konten</h2>
      <p className="leise">
        Damit wir Videos automatisch posten und die Zahlen anzeigen können, verbinde hier einmal deine Konten.
        Dein Passwort bleibt dabei bei der Plattform – wir bekommen es nie zu sehen.
      </p>
      <Meldung text={fehler} />
      <div className="raster">
        {PLATTFORMEN.map((p) => {
          const v = verbindungen.find((x) => x.plattform === p);
          return (
            <section key={p} className="karte">
              <h3>{PLATTFORM_NAME[p]}</h3>
              {v ? (
                <>
                  <p>✓ Verbunden mit <strong>{v.konto_name}</strong></p>
                  <p className="leise klein">seit {datum(v.verbunden_am)}</p>
                  <div className="zeile">
                    <button className="knopf zweit klein" onClick={() => verbinden(p)} disabled={laeuft === p}>Neu verbinden</button>
                    <button className="knopf gefahr klein" onClick={() => trennen(v)}>Trennen</button>
                  </div>
                </>
              ) : (
                <>
                  <p className="leise klein">{HINWEIS[p]}</p>
                  <button className="knopf" onClick={() => verbinden(p)} disabled={laeuft === p}>
                    {laeuft === p ? "Weiterleitung …" : "Verbinden"}
                  </button>
                </>
              )}
            </section>
          );
        })}
      </div>
    </>
  );
}
