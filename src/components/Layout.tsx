import { ReactNode } from "react";
import { Link } from "react-router-dom";
import { FIRMENNAME } from "../config";
import { useAuth } from "../lib/auth";
import { supabase } from "../lib/supabase";

export default function Layout({ children }: { children: ReactNode }) {
  const { profil, session } = useAuth();
  return (
    <div className="app">
      <header className="kopf">
        <Link to="/" className="marke">{FIRMENNAME}</Link>
        <div className="kopf-rechts">
          <span className="leise">
            {profil?.full_name ?? session?.user.email}
            {profil?.rolle === "admin" && " · Admin"}
          </span>
          <button className="knopf klein zweit" onClick={() => supabase.auth.signOut()}>Abmelden</button>
        </div>
      </header>
      <main className="inhalt">{children}</main>
    </div>
  );
}
