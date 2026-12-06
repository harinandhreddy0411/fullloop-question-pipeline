// supabaseAdminClient.js
// Uses the SERVICE ROLE key, which bypasses Row Level Security — this is
// intentional and safe here because this file only runs locally, from
// your own machine, for one-time/admin operations like seeding data.
// NEVER import this in app.js or any client-side/browser code — the
// service role key must never reach a user's browser.

import { createClient } from "@supabase/supabase-js";
import { config } from "dotenv";
config();

const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
  console.error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env");
  process.exit(1);
}

export const supabaseAdmin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);