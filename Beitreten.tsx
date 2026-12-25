import { FormEvent, useState } from "react";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { fehlerText } from "../lib/helfer";
import Meldung from "../components/Meldung";

export default function Beitreten() {
  const { neuLaden } = useAuth();
  const [code, setCode] = useState("");
  const [fehler, setFehler] = useState("");

  async function absenden(e: FormEvent) {
    e.preventDefault();
    setFehler("");
    const { error } = await supabase.rpc("firma_beitreten", { code });
    if (error) setFehler(fehlerText(error));
    else await neuLaden();
  }

  return (
    <form className="karte schmal" onSubmit={absenden}>
      <h2>Willkommen!</h2>
      <p>Gib den Einladungscode ein, den du von uns bekommen hast. Danach siehst du deine Videos, Drehaufgaben und Zahlen.</p>
      <label>Einladungscode<input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} required /></label>
      <Meldung text={fehler} />
      <button className="knopf">Beitreten</button>
    </form>
  );
}
