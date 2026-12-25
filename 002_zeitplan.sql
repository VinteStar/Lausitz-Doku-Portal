-- =====================================================================
-- Zeitplan: ruft die Server-Funktionen regelmäßig auf.
-- ERST ausführen, wenn die Edge Functions deployed sind (siehe README).
-- Vorher die zwei Platzhalter ersetzen:
--   DEIN-PROJEKT   -> deine Supabase-Projekt-ID (aus der Projekt-URL)
--   DEIN-CRON-GEHEIMNIS -> derselbe Wert wie das Secret CRON_SECRET
-- =====================================================================

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Geheimnis sicher im Vault ablegen
select vault.create_secret('DEIN-CRON-GEHEIMNIS', 'cron_secret');

-- Alle 5 Minuten: fällige Videos hochladen
select cron.schedule(
  'videos-veroeffentlichen',
  '*/5 * * * *',
  $$
  select net.http_post(
    url := 'https://DEIN-PROJEKT.supabase.co/functions/v1/publish-due',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 290000
  );
  $$
);

-- Jeden Tag um 6:17 Uhr (UTC): Statistiken abholen
select cron.schedule(
  'statistiken-abholen',
  '17 6 * * *',
  $$
  select net.http_post(
    url := 'https://DEIN-PROJEKT.supabase.co/functions/v1/fetch-stats',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 290000
  );
  $$
);
