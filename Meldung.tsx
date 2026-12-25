export default function Meldung({ text, art = "fehler" }: { text?: string | null; art?: "fehler" | "ok" | "info" }) {
  if (!text) return null;
  return <div className={`meldung ${art}`}>{text}</div>;
}
