import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";

interface Status {
  zuletzt: string;
  info: { frei_gb?: number; gesamt_gb?: number; wartend?: number; fehler?: string | null; version?: string; schnitt?: boolean } | null;
}

/** Zeigt dem Admin, ob der Raspberry Pi läuft und wie voll das NAS ist */
export default function PiStatus() {
  const [s, setS] = useState<Status | null | undefined>(undefined);

  useEffect(() => {
    const laden = () =>
      supabase.from("system_status").select("*").eq("name", "raspberry-pi").maybeSingle()
        .then(({ data }) => setS(data as Status | null));
    laden();
    const t = setInterval(laden, 60_000);
    return () => clearInterval(t);
  }, []);

  if (s === undefined) return null;
  if (s === null) {
    return <div className="pi-status grau">🍓 Raspberry Pi hat sich noch nie gemeldet – Archiv-Dienst einrichten (siehe Anleitung).</div>;
  }
  const minuten = Math.round((Date.now() - new Date(s.zuletzt).getTime()) / 60_000);
  const online = minuten <= 5;
  const i = s.info ?? {};
  return (
    <div className={`pi-status ${online && !i.fehler ? "gruen" : "rot"}`}>
      🍓 Raspberry Pi {online ? "online" : `seit ${minuten} Min. nicht gemeldet`}
      {i.frei_gb != null && <> · NAS: {i.frei_gb} GB frei{i.gesamt_gb ? ` von ${i.gesamt_gb} GB` : ""}</>}
      {!!i.wartend && <> · {i.wartend} Dateien warten aufs Archiv</>}
      {i.schnitt === false && <> · KI-Schnitt aus (Mistral-Schlüssel oder ffmpeg fehlt)</>}
      {i.schnitt && <> · 🎬 KI-Schnitt bereit</>}
      {i.fehler && <div className="klein">⚠️ {i.fehler}</div>}
    </div>
  );
}
