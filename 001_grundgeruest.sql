-- =====================================================================
-- Social-Media-Portal: KOMPLETTE Datenbank (Version 2)
-- Firmen, Nutzer, Drehaufgaben (mit Sprechtext), Rohclips, fertige Videos,
-- Veröffentlichungen, Plattform-Verbindungen, Statistiken, NAS-Archiv,
-- KI-Vorschläge und Pi-Status – inkl. Zugriffsrechten (RLS).
--
-- In Supabase: SQL Editor -> diesen Inhalt einfügen -> Run
-- (nur EINMAL in einem neuen, leeren Projekt ausführen)
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------- Typen ----------
create type rolle as enum ('admin', 'kunde');
create type plattform as enum ('instagram', 'tiktok', 'youtube');
create type video_status as enum (
  'entwurf',              -- Admin bearbeitet noch
  'zur_freigabe',         -- Kunde soll ansehen
  'aenderung',            -- Kunde wünscht Änderung
  'freigegeben',          -- Kunde ist einverstanden, noch nicht geplant
  'geplant',              -- wird zum Zeitpunkt automatisch hochgeladen
  'wird_veroeffentlicht', -- Upload läuft gerade
  'veroeffentlicht',
  'fehler'
);

-- ---------- Tabellen ----------
create table companies (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  betreuung text not null default 'selbst_filmen'
    check (betreuung in ('selbst_filmen', 'komplett')),
  einladungscode text not null unique
    default upper(substr(encode(gen_random_bytes(6), 'hex'), 1, 8)),
  -- KI-Profil: damit Vorschläge zum Betrieb passen
  branche text,
  tonfall text,          -- z. B. "locker, duzen, mit Humor"
  ki_hinweise text,      -- wichtige Produkte, No-Gos, Besonderheiten
  created_at timestamptz not null default now()
);

create table profiles (
  id uuid primary key references auth.users on delete cascade,
  full_name text,
  rolle rolle not null default 'kunde',
  company_id uuid references companies on delete set null,
  created_at timestamptz not null default now()
);

create table tasks (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies on delete cascade,
  titel text not null,
  anleitung text,
  sprechtext text,                               -- erscheint im Teleprompter
  kamera text not null default 'anleitung'
    check (kamera in ('anleitung', 'handykamera')), -- empfohlener Weg zum Filmen
  kamera_richtung text not null default 'vorne'
    check (kamera_richtung in ('vorne', 'hinten')),
  ziel_sekunden int,                             -- gewünschte Cliplänge
  faellig_am date,
  erledigt boolean not null default false,
  created_at timestamptz not null default now()
);

create table raw_clips (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies on delete cascade,
  task_id uuid references tasks on delete set null,
  storage_path text not null,
  dateiname text,
  groesse bigint,
  hochgeladen_von uuid references auth.users on delete set null,
  pruefung jsonb,                                -- Ergebnis der Prüfung vor dem Upload
  -- NAS-Archiv (wird vom Raspberry Pi gesetzt)
  archiv_status text not null default 'wartet'
    check (archiv_status in ('wartet', 'archiviert', 'fehler')),
  nas_pfad text,
  archiviert_am timestamptz,
  archiv_fehler text,
  in_supabase boolean not null default true,     -- false = nur noch auf dem NAS
  created_at timestamptz not null default now()
);

create table videos (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies on delete cascade,
  titel text not null,
  caption text not null default '',
  storage_path text,
  status video_status not null default 'entwurf',
  plattformen plattform[] not null default '{}',
  geplant_fuer timestamptz,
  feedback text,
  transkript text,                               -- von der KI (Voxtral)
  untertitel_srt text,                           -- Untertitel-Datei im SRT-Format
  -- NAS-Archiv (wird vom Raspberry Pi gesetzt)
  archiv_status text not null default 'wartet'
    check (archiv_status in ('wartet', 'archiviert', 'fehler')),
  nas_pfad text,
  archiviert_am timestamptz,
  archiv_fehler text,
  in_supabase boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table publications (
  id uuid primary key default gen_random_uuid(),
  video_id uuid not null references videos on delete cascade,
  plattform plattform not null,
  status text not null default 'offen' check (status in ('offen', 'laeuft', 'ok', 'fehler')),
  externe_id text,
  externe_url text,
  fehler text,
  versuche int not null default 0,
  veroeffentlicht_am timestamptz,
  unique (video_id, plattform)
);

-- Sichtbar für Kunden (ohne Schlüssel)
create table platform_connections (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies on delete cascade,
  plattform plattform not null,
  konto_name text,
  externe_konto_id text,
  verbunden_am timestamptz not null default now(),
  unique (company_id, plattform)
);

-- Zugangsschlüssel: NUR für Server-Funktionen (keine Policies => im Browser unsichtbar)
create table platform_tokens (
  connection_id uuid primary key references platform_connections on delete cascade,
  access_token text not null,
  refresh_token text,
  laeuft_ab timestamptz
);

create table oauth_states (
  state text primary key,
  company_id uuid not null references companies on delete cascade,
  plattform plattform not null,
  created_at timestamptz not null default now()
);

create table video_stats (
  id bigint generated always as identity primary key,
  publication_id uuid not null references publications on delete cascade,
  aufrufe bigint,
  likes bigint,
  kommentare bigint,
  shares bigint,
  abgerufen_am timestamptz not null default now()
);

create table account_stats (
  id bigint generated always as identity primary key,
  connection_id uuid not null references platform_connections on delete cascade,
  follower bigint,
  abgerufen_am timestamptz not null default now()
);

-- KI-Vorschläge: werden gesammelt, um später ein eigenes Modell zu trainieren
create table ki_vorschlaege (
  id uuid primary key default gen_random_uuid(),
  company_id uuid references companies on delete cascade,
  art text not null,               -- caption, drehaufgaben, sprechtext, untertitel
  eingabe jsonb,
  ausgabe jsonb,
  uebernommen boolean,             -- hat der Admin den Vorschlag benutzt?
  erstellt_von uuid references auth.users on delete set null,
  created_at timestamptz not null default now()
);

-- Lebenszeichen von Geräten (z. B. Raspberry Pi)
create table system_status (
  name text primary key,
  zuletzt timestamptz not null default now(),
  info jsonb
);

create index on tasks (company_id);
create index on raw_clips (archiv_status);
create index on videos (archiv_status);
create index on raw_clips (company_id);
create index on videos (company_id);
create index on videos (status, geplant_fuer);
create index on video_stats (publication_id, abgerufen_am desc);
create index on account_stats (connection_id, abgerufen_am desc);

-- ---------- Hilfsfunktionen ----------
create or replace function is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and rolle = 'admin');
$$;

create or replace function my_company() returns uuid
language sql stable security definer set search_path = public as $$
  select company_id from profiles where id = auth.uid();
$$;

create or replace function darf_firma(cid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select is_admin() or cid = my_company();
$$;

-- Neues Konto -> Profil anlegen
create or replace function neues_profil() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, full_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name', new.email));
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function neues_profil();

-- Kunde tritt mit Einladungscode einer Firma bei
create or replace function firma_beitreten(code text) returns uuid
language plpgsql security definer set search_path = public as $$
declare cid uuid;
begin
  select id into cid from companies where einladungscode = upper(trim(code));
  if cid is null then
    raise exception 'Einladungscode ungültig';
  end if;
  update profiles set company_id = cid where id = auth.uid();
  return cid;
end $$;

-- Kunde gibt Video frei oder wünscht Änderung
create or replace function video_freigabe(p_video uuid, p_ok boolean, p_feedback text default null)
returns video_status
language plpgsql security definer set search_path = public as $$
declare v videos;
declare neu video_status;
begin
  select * into v from videos where id = p_video;
  if v.id is null or not darf_firma(v.company_id) then
    raise exception 'Kein Zugriff';
  end if;
  if v.status <> 'zur_freigabe' then
    raise exception 'Video wartet nicht auf Freigabe';
  end if;

  if p_ok then
    neu := case
      when v.geplant_fuer is not null and cardinality(v.plattformen) > 0 then 'geplant'
      else 'freigegeben' end;
  else
    neu := 'aenderung';
  end if;

  update videos set status = neu, feedback = p_feedback, updated_at = now() where id = p_video;
  return neu;
end $$;

-- Kunde hakt Drehaufgabe ab (darf sonst nichts an der Aufgabe ändern)
create or replace function aufgabe_erledigt(p_task uuid, p_erledigt boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  update tasks set erledigt = p_erledigt
  where id = p_task and darf_firma(company_id);
  if not found then raise exception 'Kein Zugriff'; end if;
end $$;

-- Neue Rohclips starten immer im Zustand "wartet aufs NAS"
create or replace function rohclip_neu() returns trigger language plpgsql as $$
begin
  new.archiv_status := 'wartet';
  new.in_supabase := true;
  new.nas_pfad := null;
  new.archiviert_am := null;
  new.archiv_fehler := null;
  return new;
end $$;
create trigger raw_clips_neu before insert on raw_clips
  for each row execute function rohclip_neu();

create or replace function touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
create trigger videos_touch before update on videos
  for each row execute function touch_updated_at();

-- Neue Videodatei -> muss wieder aufs NAS
create or replace function video_datei_neu() returns trigger language plpgsql as $$
begin
  if new.storage_path is distinct from old.storage_path and new.storage_path is not null then
    new.archiv_status := 'wartet';
    new.in_supabase := true;
    new.nas_pfad := null;
    new.archiviert_am := null;
    new.archiv_fehler := null;
  end if;
  return new;
end $$;
create trigger videos_datei_neu before update on videos
  for each row execute function video_datei_neu();

-- ---------- Zugriffsrechte (Row Level Security) ----------
alter table companies enable row level security;
alter table profiles enable row level security;
alter table tasks enable row level security;
alter table raw_clips enable row level security;
alter table videos enable row level security;
alter table publications enable row level security;
alter table platform_connections enable row level security;
alter table platform_tokens enable row level security;   -- bewusst keine Policies
alter table oauth_states enable row level security;      -- bewusst keine Policies
alter table video_stats enable row level security;
alter table account_stats enable row level security;
alter table ki_vorschlaege enable row level security;
alter table system_status enable row level security;

-- Firmen
create policy "firma lesen" on companies for select using (darf_firma(id));
create policy "firma admin" on companies for all using (is_admin()) with check (is_admin());

-- Profile
create policy "profil lesen" on profiles for select using (id = auth.uid() or is_admin());
create policy "profil admin" on profiles for update using (is_admin()) with check (is_admin());

-- Drehaufgaben: Kunde liest (abhaken über Funktion aufgabe_erledigt), Admin darf alles
create policy "aufgaben lesen" on tasks for select using (darf_firma(company_id));
create policy "aufgaben admin" on tasks for all using (is_admin()) with check (is_admin());

-- Rohclips: Kunde lädt hoch, Admin darf alles
create policy "clips lesen" on raw_clips for select using (darf_firma(company_id));
create policy "clips hochladen" on raw_clips for insert with check (darf_firma(company_id));
create policy "clips admin" on raw_clips for all using (is_admin()) with check (is_admin());

-- Videos: Kunde liest (Freigabe über Funktion), Admin darf alles
create policy "videos lesen" on videos for select using (darf_firma(company_id));
create policy "videos admin" on videos for all using (is_admin()) with check (is_admin());

-- Veröffentlichungen & Statistik: nur lesen
create policy "pubs lesen" on publications for select
  using (exists (select 1 from videos v where v.id = video_id and darf_firma(v.company_id)));
create policy "vstats lesen" on video_stats for select
  using (exists (select 1 from publications p join videos v on v.id = p.video_id
                 where p.id = publication_id and darf_firma(v.company_id)));

-- Plattform-Konten: lesen und trennen
create policy "konten lesen" on platform_connections for select using (darf_firma(company_id));
create policy "konten trennen" on platform_connections for delete using (darf_firma(company_id));
create policy "astats lesen" on account_stats for select
  using (exists (select 1 from platform_connections c where c.id = connection_id and darf_firma(c.company_id)));

-- KI-Vorschläge und Gerätestatus: nur Admin
create policy "ki admin" on ki_vorschlaege for all using (is_admin()) with check (is_admin());
create policy "status admin" on system_status for select using (is_admin());

-- ---------- Speicher (Storage) ----------
-- Dateien liegen immer unter <firmen-id>/... im jeweiligen Bucket.
insert into storage.buckets (id, name, public)
values ('rohclips', 'rohclips', false), ('videos', 'videos', false)
on conflict (id) do nothing;

create policy "rohclips lesen" on storage.objects for select
  using (bucket_id = 'rohclips' and darf_firma(((storage.foldername(name))[1])::uuid));
create policy "rohclips hochladen" on storage.objects for insert
  with check (bucket_id = 'rohclips' and darf_firma(((storage.foldername(name))[1])::uuid));
create policy "rohclips admin loeschen" on storage.objects for delete
  using (bucket_id = 'rohclips' and is_admin());

create policy "videos lesen" on storage.objects for select
  using (bucket_id = 'videos' and darf_firma(((storage.foldername(name))[1])::uuid));
create policy "videos admin schreiben" on storage.objects for insert
  with check (bucket_id = 'videos' and is_admin());
create policy "videos admin aendern" on storage.objects for update
  using (bucket_id = 'videos' and is_admin());
create policy "videos admin loeschen" on storage.objects for delete
  using (bucket_id = 'videos' and is_admin());
