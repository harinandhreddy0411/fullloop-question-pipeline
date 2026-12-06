// seed_user.js
// Creates a single hardcoded test user, since v1 uses a dummy user_id
// instead of real auth. Run this once — re-running is safe (it checks
// for an existing row with the same email first).
//
// Usage: node seed_user.js

import { supabase } from "./supabaseClient.js";

const TEST_EMAIL = "test-user-1@example.local";

async function main() {
  const { data: existing, error: findError } = await supabase
    .from("users")
    .select("id, email")
    .eq("email", TEST_EMAIL)
    .maybeSingle();

  if (findError) {
    console.error("Lookup failed:", findError.message);
    process.exit(1);
  }

  if (existing) {
    console.log("Test user already exists:");
    console.log(`  id: ${existing.id}`);
    console.log(`  email: ${existing.email}`);
    console.log("\nUse this id as the dummy user_id in your API calls / .env.");
    return;
  }

  const { data, error } = await supabase
    .from("users")
    .insert({ email: TEST_EMAIL })
    .select("id, email")
    .single();

  if (error) {
    console.error("Insert failed:", error.message);
    process.exit(1);
  }

  console.log("Created test user:");
  console.log(`  id: ${data.id}`);
  console.log(`  email: ${data.email}`);
  console.log("\nSave this id — you'll need it as the dummy user_id for testing session endpoints.");
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});