-- =====================================================================
-- Erweiterung: Automatischer KI-Schnitt (läuft auf dem Raspberry Pi)
--
-- Kunde lädt Clips hoch -> Pi schneidet mit KI -> Video als Entwurf ->
-- Admin klickt "✓ Passt" -> wird automatisch gepostet.
--
-- In Supabase: SQL Editor -> diesen Inhalt einfügen -> Run
-- (nach 001_grundgeruest.sql, nur EINMAL ausführen)
-- =====================================================================

-- ---------- Einstellungen pro Firma ----------
alter table companies
  add column if not exists freigabe_noetig boolean not null default false,  -- muss der Kunde Videos freigeben?
  add column if not exists auto_schnitt boolean not null default true,      -- KI schneidet automatisch nach Upload
  add column if not exists standard_plattformen plattform[] not null default '{instagram,tiktok}',
  add column if not exists standard_uhrzeit time not null default '17:00'; -- Uhrzeit fürs automatische Posten

-- ---------- Videos ----------
alter table videos
  add column if not exists task_id uuid references tasks on delete set null,
  add column if not exists ki_erstellt boolean not null default false,
  add column if not exists schnittliste jsonb;

-- ---------- Rohclips: schon in einem KI-Video verwendet? ----------
alter table raw_clips
  add column if not exists schnitt_id uuid;

-- ---------- Schnitt-Aufträge ----------
create table if not exists schnitt_auftraege (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies on delete cascade,
  task_id uuid references tasks on delete set null,
  clip_ids uuid[] not null default '{}',
  wunsch text,                       -- z. B. "kürzer, ohne den zweiten Satz"
  vorlage_video_id uuid references videos on delete set null,  -- bei "neu schneiden"
  status text not null default 'wartet'
    check (status in ('wartet', 'laeuft', 'fertig', 'fehler')),
  fortschritt text,                  -- z. B. "Untertitel werden erstellt"
  fehler text,
  video_id uuid references videos on delete set null,
  erstellt_von uuid references auth.users on delete set null,
  created_at timestamptz not null default now(),
  gestartet_am timestamptz,
  fertig_am timestamptz
);
create index if not exists schnitt_status_idx on schnitt_auftraege (status, created_at);

alter table schnitt_auftraege enable row level security;
create policy "schnitt admin" on schnitt_auftraege for all using (is_admin()) with check (is_admin());
create policy "schnitt lesen" on schnitt_auftraege for select using (darf_firma(company_id));

-- ---------- KI-Video anfordern (Admin-Knopf oder Kunde "fertig gefilmt") ----------
create or replace function schnitt_anfordern(p_task uuid, p_wunsch text default null, p_vorlage uuid default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare t tasks;
declare clips uuid[];
declare neu uuid;
begin
  select * into t from tasks where id = p_task;
  if t.id is null or not darf_firma(t.company_id) then
    raise exception 'Kein Zugriff';
  end if;
  if exists (select 1 from schnitt_auftraege where task_id = p_task and status in ('wartet', 'laeuft')) then
    raise exception 'Für diese Aufgabe wird schon ein Video geschnitten';
  end if;

  -- Neu schneiden: dieselben Clips wie die Vorlage; sonst alle noch nicht verwendeten
  if p_vorlage is not null then
    select array_agg(id order by created_at) into clips from raw_clips
      where task_id = p_task and schnitt_id = (select id from schnitt_auftraege where video_id = p_vorlage limit 1);
  end if;
  if clips is null then
    select array_agg(id order by created_at) into clips from raw_clips
      where task_id = p_task and schnitt_id is null;
  end if;
  if clips is null or cardinality(clips) = 0 then
    raise exception 'Keine neuen Clips für diese Aufgabe vorhanden';
  end if;

  insert into schnitt_auftraege (company_id, task_id, clip_ids, wunsch, vorlage_video_id, erstellt_von)
  values (t.company_id, p_task, clips, p_wunsch, p_vorlage, auth.uid())
  returning id into neu;

  update raw_clips set schnitt_id = neu where id = any(clips);
  return neu;
end $$;

-- ---------- "✓ Passt": Admin bestätigt ein Video ----------
create or replace function video_bestaetigen(p_video uuid) returns video_status
language plpgsql security definer set search_path = public as $$
declare v videos;
declare f companies;
declare neu video_status;
declare zeit timestamptz;
begin
  if not is_admin() then raise exception 'Nur für Admins'; end if;
  select * into v from videos where id = p_video;
  select * into f from companies where id = v.company_id;
  if v.storage_path is null then raise exception 'Das Video hat noch keine Datei'; end if;

  -- Zeitpunkt: gesetzter Termin, sonst nächste Standard-Uhrzeit (deutsche Zeit)
  zeit := coalesce(v.geplant_fuer,
    case when (now() at time zone 'Europe/Berlin')::time < f.standard_uhrzeit - interval '30 minutes'
         then ((now() at time zone 'Europe/Berlin')::date + f.standard_uhrzeit) at time zone 'Europe/Berlin'
         else ((now() at time zone 'Europe/Berlin')::date + 1 + f.standard_uhrzeit) at time zone 'Europe/Berlin'
    end);

  if f.freigabe_noetig then
    neu := 'zur_freigabe';
  elsif cardinality(coalesce(nullif(v.plattformen, '{}'), f.standard_plattformen)) > 0 then
    neu := 'geplant';
  else
    neu := 'freigegeben';
  end if;

  update videos set
    status = neu,
    plattformen = coalesce(nullif(plattformen, '{}'), f.standard_plattformen),
    geplant_fuer = zeit,
    feedback = null
  where id = p_video;
  return neu;
end $$;
