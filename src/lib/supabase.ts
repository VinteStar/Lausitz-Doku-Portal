import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL as string;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

if (!url || !key) {
  // Hilft beim ersten Einrichten
  console.error("VITE_SUPABASE_URL oder VITE_SUPABASE_ANON_KEY fehlt – siehe .env.example");
}

export const supabase = createClient(url ?? "http://localhost", key ?? "fehlt");
