export type Plattform = "instagram" | "tiktok" | "youtube";
export const PLATTFORMEN: Plattform[] = ["instagram", "tiktok", "youtube"];
export const PLATTFORM_NAME: Record<Plattform, string> = {
  instagram: "Instagram",
  tiktok: "TikTok",
  youtube: "YouTube",
};

export type VideoStatus =
  | "entwurf"
  | "zur_freigabe"
  | "aenderung"
  | "freigegeben"
  | "geplant"
  | "wird_veroeffentlicht"
  | "veroeffentlicht"
  | "fehler";

export const STATUS_TEXT: Record<VideoStatus, string> = {
  entwurf: "Entwurf",
  zur_freigabe: "Wartet auf Freigabe",
  aenderung: "Änderung gewünscht",
  freigegeben: "Freigegeben",
  geplant: "Geplant",
  wird_veroeffentlicht: "Wird hochgeladen …",
  veroeffentlicht: "Veröffentlicht",
  fehler: "Fehler",
};

export interface Company {
  id: string;
  name: string;
  betreuung: "selbst_filmen" | "komplett";
  einladungscode: string;
  branche: string | null;
  tonfall: string | null;
  ki_hinweise: string | null;
  freigabe_noetig: boolean;
  auto_schnitt: boolean;
  standard_plattformen: Plattform[];
  standard_uhrzeit: string;
  created_at: string;
}

export interface Profil {
  id: string;
  full_name: string | null;
  rolle: "admin" | "kunde";
  company_id: string | null;
}

export interface Task {
  id: string;
  company_id: string;
  titel: string;
  anleitung: string | null;
  sprechtext: string | null;
  kamera: "anleitung" | "handykamera";
  kamera_richtung: "vorne" | "hinten";
  ziel_sekunden: number | null;
  faellig_am: string | null;
  erledigt: boolean;
  created_at: string;
}

export interface RawClip {
  id: string;
  company_id: string;
  task_id: string | null;
  storage_path: string;
  dateiname: string | null;
  groesse: number | null;
  pruefung: Pruefung | null;
  archiv_status: ArchivStatus;
  nas_pfad: string | null;
  archiviert_am: string | null;
  archiv_fehler: string | null;
  in_supabase: boolean;
  created_at: string;
}

export type ArchivStatus = "wartet" | "archiviert" | "fehler";

/** Ergebnis der Prüfung eines Clips vor dem Upload */
export interface Pruefung {
  breite: number;
  hoehe: number;
  dauer: number;
  helligkeit: number | null; // 0–255
  warnungen: string[];
}

export interface Publication {
  id: string;
  video_id: string;
  plattform: Plattform;
  status: "offen" | "laeuft" | "ok" | "fehler";
  externe_id: string | null;
  externe_url: string | null;
  fehler: string | null;
  veroeffentlicht_am: string | null;
}

export interface Video {
  id: string;
  company_id: string;
  titel: string;
  caption: string;
  storage_path: string | null;
  status: VideoStatus;
  plattformen: Plattform[];
  geplant_fuer: string | null;
  feedback: string | null;
  transkript: string | null;
  untertitel_srt: string | null;
  archiv_status: ArchivStatus;
  nas_pfad: string | null;
  in_supabase: boolean;
  task_id: string | null;
  ki_erstellt: boolean;
  created_at: string;
  publications?: Publication[];
}

export interface SchnittAuftrag {
  id: string;
  company_id: string;
  task_id: string | null;
  status: "wartet" | "laeuft" | "fertig" | "fehler";
  fortschritt: string | null;
  fehler: string | null;
  wunsch: string | null;
  video_id: string | null;
  created_at: string;
  fertig_am: string | null;
}

export interface Verbindung {
  id: string;
  company_id: string;
  plattform: Plattform;
  konto_name: string | null;
  verbunden_am: string;
}
