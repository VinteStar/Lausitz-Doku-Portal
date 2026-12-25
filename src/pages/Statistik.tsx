import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import type { Plattform } from "../lib/types";
import { PLATTFORM_NAME } from "../lib/types";
import { datum, datumZeit, zahl } from "../lib/helfer";
import type { BereichProps } from "./Firma";

interface Zeile {
  pubId: string;
  titel: string;
  plattform: Plattform;
  url: string | null;
  am: string | null;
  aufrufe: number | null;
  likes: number | null;
  kommentare: number | null;
  shares: number | null;
}

interface KontoZahl {
  plattform: Plattform;
  konto: string | null;
  follower: number | null;
  vorher: number | null; // ca. 30 Tage vorher
  stand: string | null;
}

export default function Statistik({ companyId }: BereichProps) {
  const [zeilen, setZeilen] = useState<Zeile[]>([]);
  const [konten, setKonten] = useState<KontoZahl[]>([]);
  const [laedt, setLaedt] = useState(true);

  useEffect(() => {
    (async () => {
      setLaedt(true);
      // Veröffentlichte Videos dieser Firma
      const { data: pubs } = await supabase
        .from("publications")
        .select("id, plattform, externe_url, veroeffentlicht_am, videos!inner(titel, company_id)")
        .eq("status", "ok")
        .eq("videos.company_id", companyId)
        .order("veroeffentlicht_am", { ascending: false });

      const ids = (pubs ?? []).map((p) => p.id);
      const { data: stats } = ids.length
        ? await supabase.from("video_stats").select("*").in("publication_id", ids).order("abgerufen_am", { ascending: false })
        : { data: [] };

      // Jeweils nur den neuesten Stand pro Video nehmen
      const neueste = new Map<string, any>();
      for (const s of stats ?? []) if (!neueste.has(s.publication_id)) neueste.set(s.publication_id, s);

      setZeilen(
        (pubs ?? []).map((p: any) => {
          const s = neueste.get(p.id);
          return {
            pubId: p.id,
            titel: p.videos.titel,
            plattform: p.plattform,
            url: p.externe_url,
            am: p.veroeffentlicht_am,
            aufrufe: s?.aufrufe ?? null,
            likes: s?.likes ?? null,
            kommentare: s?.kommentare ?? null,
            shares: s?.shares ?? null,
          };
        }),
      );

      // Follower
      const { data: verb } = await supabase.from("platform_connections").select("id, plattform, konto_name").eq("company_id", companyId);
      const kz: KontoZahl[] = [];
      for (const k of verb ?? []) {
        const { data: a } = await supabase.from("account_stats").select("follower, abgerufen_am")
          .eq("connection_id", k.id).order("abgerufen_am", { ascending: false }).limit(40);
        const jetzt = a?.[0];
        const grenze = Date.now() - 30 * 86400_000;
        const alt = a?.find((x) => new Date(x.abgerufen_am).getTime() <= grenze) ?? a?.[a.length - 1];
        kz.push({
          plattform: k.plattform,
          konto: k.konto_name,
          follower: jetzt?.follower ?? null,
          vorher: alt && alt !== jetzt ? alt.follower : null,
          stand: jetzt?.abgerufen_am ?? null,
        });
      }
      setKonten(kz);
      setLaedt(false);
    })();
  }, [companyId]);

  if (laedt) return <p className="leise">Lädt …</p>;

  const summe = (f: keyof Pick<Zeile, "aufrufe" | "likes" | "kommentare" | "shares">) =>
    zeilen.reduce((n, z) => n + (z[f] ?? 0), 0);
  const max = Math.max(1, ...zeilen.map((z) => z.aufrufe ?? 0));
  const bestes = [...zeilen].sort((a, b) => (b.aufrufe ?? 0) - (a.aufrufe ?? 0))[0];

  return (
    <>
      <div className="kacheln">
        <Kachel titel="Aufrufe" wert={summe("aufrufe")} />
        <Kachel titel="Likes" wert={summe("likes")} />
        <Kachel titel="Kommentare" wert={summe("kommentare")} />
        <Kachel titel="Geteilt" wert={summe("shares")} />
        <Kachel titel="Videos online" wert={zeilen.length} />
      </div>

      {konten.length > 0 && (
        <section className="karte">
          <h3>Follower</h3>
          <div className="kacheln">
            {konten.map((k) => (
              <div key={k.plattform} className="kachel">
                <span className="leise klein">{PLATTFORM_NAME[k.plattform]} · {k.konto}</span>
                <strong>{zahl(k.follower)}</strong>
                {k.vorher != null && k.follower != null && (
                  <span className={k.follower >= k.vorher ? "gruen-text klein" : "rot-text klein"}>
                    {k.follower >= k.vorher ? "+" : ""}{zahl(k.follower - k.vorher)} in ca. 30 Tagen · Stand {datum(k.stand)}
                  </span>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {bestes && (bestes.aufrufe ?? 0) > 0 && (
        <section className="karte highlight">
          <span className="leise klein">🏆 Bestes Video</span>
          <h3>{bestes.titel}</h3>
          <p>{zahl(bestes.aufrufe)} Aufrufe auf {PLATTFORM_NAME[bestes.plattform]}</p>
        </section>
      )}

      <section className="karte">
        <h3>Alle Videos</h3>
        {zeilen.length === 0 ? (
          <p className="leise">Sobald Videos online sind, erscheinen hier die Zahlen (werden einmal täglich aktualisiert).</p>
        ) : (
          <div className="scroll">
            <table className="tabelle">
              <thead>
                <tr><th>Video</th><th>Plattform</th><th>Aufrufe</th><th className="rechts">Likes</th><th className="rechts">Komm.</th><th className="rechts">Geteilt</th></tr>
              </thead>
              <tbody>
                {zeilen.map((z) => (
                  <tr key={z.pubId}>
                    <td>
                      {z.url ? <a href={z.url} target="_blank" rel="noreferrer">{z.titel}</a> : z.titel}
                      <div className="leise klein">{datumZeit(z.am)}</div>
                    </td>
                    <td>{PLATTFORM_NAME[z.plattform]}</td>
                    <td className="balken-zelle">
                      <div className="balken" style={{ width: `${((z.aufrufe ?? 0) / max) * 100}%` }} />
                      <span>{zahl(z.aufrufe)}</span>
                    </td>
                    <td className="rechts">{zahl(z.likes)}</td>
                    <td className="rechts">{zahl(z.kommentare)}</td>
                    <td className="rechts">{zahl(z.shares)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

function Kachel({ titel, wert }: { titel: string; wert: number }) {
  return (
    <div className="kachel">
      <span className="leise klein">{titel}</span>
      <strong>{zahl(wert)}</strong>
    </div>
  );
}
