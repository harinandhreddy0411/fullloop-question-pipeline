// check_seed.js
// Confirms what actually landed in Supabase after seeding — counts rows
// per topic so you can compare against questions.json's own counts.
//
// Usage: node check_seed.js

import { supabase } from "./supabaseClient.js";

async function main() {
  const { data, error } = await supabase.from("questions").select("topic");

  if (error) {
    console.error("Query failed:", error.message);
    process.exit(1);
  }

  if (!data || data.length === 0) {
    console.log("No rows found in `questions` table.");
    return;
  }

  const counts = {};
  for (const row of data) {
    counts[row.topic] = (counts[row.topic] || 0) + 1;
  }

  console.log("Rows in `questions` table, by topic:");
  for (const [topic, count] of Object.entries(counts)) {
    console.log(`  ${topic}: ${count}`);
  }
  console.log(`\nTotal: ${data.length}`);
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});