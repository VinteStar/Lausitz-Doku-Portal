import type { ArchivStatus as Status } from "../lib/types";

/** Kleiner Hinweis, ob eine Datei schon auf dem NAS liegt */
export default function ArchivStatus({ status, inSupabase, nasPfad }: {
  status: Status; inSupabase: boolean; nasPfad: string | null;
}) {
  if (status === "fehler") return <span className="chip rot" title="Siehe Fehler beim Pi">✗ Archiv-Fehler</span>;
  if (status === "wartet") return <span className="chip gelb">⏳ wartet aufs NAS</span>;
  return (
    <span className="chip blau" title={nasPfad ?? ""}>
      🗄 auf dem NAS{inSupabase ? "" : " (nur dort)"}
    </span>
  );
}
