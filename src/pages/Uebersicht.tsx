import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../lib/supabase";
import type { Task, Video } from "../lib/types";
import { STATUS_TEXT } from "../lib/types";
import { datum, datumZeit } from "../lib/helfer";
import type { BereichProps } from "./Firma";

export default function Uebersicht({ companyId, istAdmin }: BereichProps) {
  const [aufgaben, setAufgaben] = useState<Task[]>([]);
  const [videos, setVideos] = useState<Video[]>([]);
  const basis = istAdmin ? `/firma/${companyId}` : "";

  useEffect(() => {
    supabase.from("tasks").select("*").eq("company_id", companyId).eq("erledigt", false)
      .order("faellig_am", { nullsFirst: false }).then(({ data }) => setAufgaben((data ?? []) as Task[]));
    supabase.from("videos").select("*").eq("company_id", companyId).order("created_at", { ascending: false })
      .then(({ data }) => setVideos((data ?? []) as Video[]));
  }, [companyId]);

  const freigabe = videos.filter((v) => v.status === "zur_freigabe");
  const geplant = videos.filter((v) => v.status === "geplant")
    .sort((a, b) => (a.geplant_fuer ?? "").localeCompare(b.geplant_fuer ?? ""));
  const probleme = videos.filter((v) => v.status === "fehler" || v.status === "aenderung");
  const entwuerfe = videos.filter((v) => v.status === "entwurf" && v.storage_path);

  return (
    <div className="raster">
      <section className="karte">
        <h3>Offene Drehaufgaben</h3>
        {aufgaben.length === 0 && <p className="leise">Nichts zu tun 🎉</p>}
        <ul className="liste">
          {aufgaben.slice(0, 5).map((a) => (
            <li key={a.id}>
              <strong>{a.titel}</strong>
              <span className="leise klein"> bis {datum(a.faellig_am)}</span>
            </li>
          ))}
        </ul>
        <Link to={`${basis}/aufgaben`} className="knopf klein">{istAdmin ? "Aufgaben verwalten" : "Jetzt filmen"}</Link>
      </section>

      <section className="karte">
        <h3>Warten auf Freigabe</h3>
        {freigabe.length === 0 && <p className="leise">Keine Videos offen.</p>}
        <ul className="liste">
          {freigabe.map((v) => <li key={v.id}>{v.titel}</li>)}
        </ul>
        {freigabe.length > 0 && <Link to={`${basis}/videos`} className="knopf klein">Ansehen &amp; freigeben</Link>}
      </section>

      <section className="karte">
        <h3>Als Nächstes geplant</h3>
        {geplant.length === 0 && <p className="leise">Gerade nichts geplant.</p>}
        <ul className="liste">
          {geplant.slice(0, 5).map((v) => (
            <li key={v.id}>{v.titel} <span className="leise klein">– {datumZeit(v.geplant_fuer)}</span></li>
          ))}
        </ul>
      </section>

      {istAdmin && entwuerfe.length > 0 && (
        <section className="karte highlight">
          <h3>Warten auf dein ✓</h3>
          <ul className="liste">
            {entwuerfe.map((v) => <li key={v.id}>{v.ki_erstellt ? "🤖 " : ""}{v.titel}</li>)}
          </ul>
          <Link to={`${basis}/videos`} className="knopf klein">Ansehen &amp; bestätigen</Link>
        </section>
      )}

      {istAdmin && probleme.length > 0 && (
        <section className="karte warnung">
          <h3>Braucht dich</h3>
          <ul className="liste">
            {probleme.map((v) => (
              <li key={v.id}><strong>{v.titel}</strong> – {STATUS_TEXT[v.status]}{v.feedback ? `: ${v.feedback}` : ""}</li>
            ))}
          </ul>
          <Link to={`${basis}/videos`} className="knopf klein">Zu den Videos</Link>
        </section>
      )}
    </div>
  );
}
