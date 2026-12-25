import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./supabase";
import type { Profil } from "./types";

interface AuthWert {
  session: Session | null;
  profil: Profil | null;
  laedt: boolean;
  neuLaden: () => Promise<void>;
}

const Ctx = createContext<AuthWert>({ session: null, profil: null, laedt: true, neuLaden: async () => {} });

export const OFFENER_CODE = "offener_einladungscode";

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profil, setProfil] = useState<Profil | null>(null);
  const [laedt, setLaedt] = useState(true);

  const ladeProfil = useCallback(async (s: Session | null) => {
    if (!s) {
      setProfil(null);
      setLaedt(false);
      return;
    }
    let { data } = await supabase.from("profiles").select("*").eq("id", s.user.id).single();

    // Code aus der Registrierung nachholen (falls E-Mail erst bestätigt werden musste)
    const code = localStorage.getItem(OFFENER_CODE);
    if (data && !data.company_id && data.rolle === "kunde" && code) {
      const { error } = await supabase.rpc("firma_beitreten", { code });
      if (!error) {
        localStorage.removeItem(OFFENER_CODE);
        ({ data } = await supabase.from("profiles").select("*").eq("id", s.user.id).single());
      }
    }
    setProfil(data as Profil | null);
    setLaedt(false);
  }, []);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      ladeProfil(data.session);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => {
      setSession(s);
      // setTimeout: Supabase-Aufrufe nicht direkt im Auth-Callback starten (sonst kann es hängen)
      setTimeout(() => ladeProfil(s), 0);
    });
    return () => sub.subscription.unsubscribe();
  }, [ladeProfil]);

  const neuLaden = useCallback(() => ladeProfil(session), [ladeProfil, session]);

  return <Ctx.Provider value={{ session, profil, laedt, neuLaden }}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);
