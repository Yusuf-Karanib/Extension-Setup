import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as
  | string
  | undefined;

export const isSupabaseConfigured = Boolean(
  SUPABASE_URL && SUPABASE_ANON_KEY,
);

export type ApplicationStatus =
  | "Draft"
  | "Applied"
  | "Interview/Negotiation"
  | "Rejected";

export type ApplicationDomain = "Job" | "Rental" | "Startup" | "Freelance";

export interface ApplicationRow {
  id: string;
  company_name: string;
  domain: ApplicationDomain;
  status: ApplicationStatus;
  date_applied: string | null;
  notes?: string | null;
  url?: string | null;
  created_at?: string | null;
}

export type Database = {
  public: {
    Tables: {
      applications: {
        Row: ApplicationRow;
        Insert: Omit<ApplicationRow, "id" | "created_at"> & {
          id?: string;
          created_at?: string | null;
        };
        Update: Partial<ApplicationRow>;
      };
    };
  };
};

let client: SupabaseClient<Database> | null = null;

export function getSupabaseClient(): SupabaseClient<Database> | null {
  if (!isSupabaseConfigured) return null;
  if (!client) {
    client = createClient<Database>(SUPABASE_URL!, SUPABASE_ANON_KEY!, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }
  return client;
}

export const supabase = getSupabaseClient();
