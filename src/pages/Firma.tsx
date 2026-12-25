import { useEffect, useState } from "react";
import { Link, NavLink, useParams } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import type { Company } from "../lib/types";
import Uebersicht from "./Uebersicht";
import Aufgaben from "./Aufgaben";
import Rohclips from "./Rohclips";
import Videos from "./Videos";
import Statistik from "./Statistik";
import Plattformen from "./Plattformen";
import Profil from "./Profil";

/** Bereich einer Firma. Admin: /firma/:id/:tab – Kunde: /:tab (eigene Firma). */
export default function Firma({ eigeneFirma }: { eigeneFirma?: string }) {
  const params = useParams();
  const { profil } = useAuth();
  const istAdmin = profil?.rolle === "admin";
  const id = eigeneFirma ?? params.id!;
  const tab = params.tab ?? "uebersicht";
  const [firma, setFirma] = useState<Company | null>(null);

  useEffect(() => {
    supabase.from("companies").select("*").eq("id", id).single().then(({ data }) => setFirma(data as Company));
  }, [id]);

  const basis = istAdmin ? `/firma/${id}` : "";
  const reiter: [string, string][] = [
    ["uebersicht", "Übersicht"],
    ["aufgaben", "Drehaufgaben"],
    ...(istAdmin ? ([["rohclips", "Rohmaterial"]] as [string, string][]) : []),
    ["videos", "Videos"],
    ["statistik", "Zahlen"],
    ["plattformen", "Konten"],
    ...(istAdmin ? ([["profil", "Profil & KI"]] as [string, string][]) : []),
  ];

  const props = { companyId: id, istAdmin };

  return (
    <>
      {istAdmin && <Link to="/" className="leise klein">← Alle Kunden</Link>}
      <h1>{firma?.name ?? "…"}</h1>
      {istAdmin && firma && (
        <p className="leise klein">
          Einladungscode für Mitarbeiter: <code>{firma.einladungscode}</code>
        </p>
      )}

      <nav className="tabs">
        {reiter.map(([t, text]) => (
          <NavLink key={t} to={`${basis}/${t}`} className={() => (t === tab ? "aktiv" : "")}>
            {text}
          </NavLink>
        ))}
      </nav>

      {tab === "uebersicht" && <Uebersicht {...props} />}
      {tab === "aufgaben" && <Aufgaben {...props} />}
      {tab === "rohclips" && istAdmin && <Rohclips {...props} />}
      {tab === "videos" && <Videos {...props} />}
      {tab === "statistik" && <Statistik {...props} />}
      {tab === "plattformen" && <Plattformen {...props} />}
      {tab === "profil" && istAdmin && <Profil {...props} />}
    </>
  );
}

export interface BereichProps {
  companyId: string;
  istAdmin: boolean;
}
