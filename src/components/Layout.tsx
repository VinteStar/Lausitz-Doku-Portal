import { ReactNode } from "react";
import { Link } from "react-router-dom";
import { FIRMENNAME } from "../config";
import { useAuth } from "../lib/auth";
import { supabase } from "../lib/supabase";

export function Logo({ gross = false }: { gross?: boolean }) {
  return (
    <span className={"marke-logo" + (gross ? " gross" : "")} aria-hidden>
      <svg viewBox="0 0 32 32">
        <path d="M12 9.5v13l10-6.5z" fill="#fff" stroke="#fff" strokeWidth="2" strokeLinejoin="round" />
      </svg>
      <i className="rec" />
    </span>
  );
}

function initialen(text: string) {
  const teile = text.replace(/@.*/, "").split(/[\s._-]+/).filter(Boolean);
  return ((teile[0]?.[0] ?? "?") + (teile[1]?.[0] ?? "")).toUpperCase();
}

export default function Layout({ children }: { children: ReactNode }) {
  const { profil, session } = useAuth();
  const name = profil?.full_name || session?.user.email || "";
  return (
    <div className="app">
      <header className="kopf">
        <Link to="/" className="marke">
          <Logo />
          <span className="marke-name">{FIRMENNAME}<small>Portal</small></span>
        </Link>
        <div className="kopf-rechts">
          <div className="nutzer">
            <div className="nutzer-text">
              <span>{name}</span>
              <small>{profil?.rolle === "admin" ? <span className="rolle-badge">ADMIN</span> : "Kunde"}</small>
            </div>
            <span className="avatar" title={name}>{initialen(name)}</span>
          </div>
          <button className="knopf klein zweit" onClick={() => supabase.auth.signOut()}>Abmelden</button>
        </div>
      </header>
      <main className="inhalt">{children}</main>
    </div>
  );
}
