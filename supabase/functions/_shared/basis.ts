// Gemeinsame Helfer für alle Server-Funktionen
import { createClient, SupabaseClient } from "npm:@supabase/supabase-js@2";

export const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
};

export function env(name: string): string {
  const v = Deno.env.get(name);
  if (!v) throw new Error(`Secret ${name} fehlt (supabase secrets set ${name}=...)`);
  return v;
}

/** Client mit Service-Rolle: umgeht RLS, nur auf dem Server benutzen! */
export const admin: SupabaseClient = createClient(
  env("SUPABASE_URL"),
  env("SUPABASE_SERVICE_ROLE_KEY"),
  { auth: { persistSession: false } },
);

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

/** Nur der Zeitplan (pg_cron) darf publish-due und fetch-stats aufrufen. */
export function pruefeCron(req: Request): boolean {
  const geheim = Deno.env.get("CRON_SECRET");
  return !!geheim && req.headers.get("x-cron-secret") === geheim;
}

/** Adresse, unter der der Plattform-Login zurückkommt. */
export function callbackUrl(): string {
  return `${env("SUPABASE_URL")}/functions/v1/oauth-callback`;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function fetchJson(url: string, init?: RequestInit): Promise<any> {
  const res = await fetch(url, init);
  const text = await res.text();
  let body: any;
  try { body = text ? JSON.parse(text) : {}; } catch { body = { raw: text }; }
  if (!res.ok) {
    throw new Error(`${res.status} bei ${url.split("?")[0]}: ${text.slice(0, 500)}`);
  }
  return body;
}
