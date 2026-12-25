import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import type { SchnittAuftrag } from "../lib/types";
import { datumZeit } from "../lib/helfer";

/**
 * Zeigt laufende und kürzlich fehlgeschlagene KI-Schnitte einer Firma.
 * Aktualisiert sich alle 10 Sekunden, solange etwas läuft.
 * `fertig` wird aufgerufen, sobald ein Schnitt abgeschlossen ist (z. B. um Videos neu zu laden).
 */
export default function SchnittStatus({ companyId, fertig }: { companyId: string; fertig?: () => void }) {
  const [auftraege, setAuftraege] = useState<(SchnittAuftrag & { tasks?: { titel: string } | null })[]>([]);

  useEffect(() => {
    let aktiv = true;
    let vorherLaufend = 0;
    const seit = new Date(Date.now() - 2 * 86400_000).toISOString();
    const laden = async () => {
      const { data } = await supabase
        .from("schnitt_auftraege")
        .select("*, tasks(titel)")
        .eq("company_id", companyId)
        .or(`status.in.(wartet,laeuft),and(status.eq.fehler,created_at.gte.${seit})`)
        .order("created_at", { ascending: false });
      if (!aktiv) return;
      const liste = (data ?? []) as any[];
      const laufend = liste.filter((a) => a.status !== "fehler").length;
      if (laufend < vorherLaufend) fertig?.();
      vorherLaufend = laufend;
      setAuftraege(liste);
    };
    laden();
    const t = setInterval(laden, 10_000);
    return () => { aktiv = false; clearInterval(t); };
  }, [companyId]); // eslint-disable-line

  if (!auftraege.length) return null;

  return (
    <div className="schnitt-liste">
      {auftraege.map((a) => (
        <div key={a.id} className={`schnitt-zeile ${a.status}`}>
          {a.status === "fehler" ? "⚠️" : a.status === "laeuft" ? "🎬" : "⏳"}{" "}
          <strong>{a.tasks?.titel ?? "KI-Video"}</strong>{" – "}
          {a.status === "wartet" && "wartet auf den Raspberry Pi"}
          {a.status === "laeuft" && (a.fortschritt ?? "wird geschnitten")}
          {a.status === "fehler" && <>Schnitt fehlgeschlagen: {a.fehler}</>}
          {a.wunsch && <span className="leise klein"> · Wunsch: {a.wunsch}</span>}
          <span className="leise klein"> · {datumZeit(a.created_at)}</span>
        </div>
      ))}
    </div>
  );
}
