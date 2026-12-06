// seed_questions.js
// Reads the verified questions.json (produced by generate_questions.js)
// and inserts each NOT-YET-SEEDED question into Supabase's `questions`
// table. Safe to re-run: already-seeded questions are skipped, so running
// this after generating more questions on a later day only inserts the
// new ones.
//
// Usage:
//   1. Make sure questions.json exists (from generate_questions.js) and
//      has at least one verified question.
//   2. Make sure .env has SUPABASE_URL and SUPABASE_ANON_KEY.
//   3. npm install @supabase/supabase-js
//   4. node seed_questions.js

import { readFileSync, existsSync, writeFileSync } from "fs";
import { supabaseAdmin as supabase } from "./supabaseAdminClient.js";

const QUESTIONS_FILE = "./questions.json";

async function main() {
  if (!existsSync(QUESTIONS_FILE)) {
    console.error(`Cannot find ${QUESTIONS_FILE}. Run generate_questions.js first.`);
    process.exit(1);
  }

  const bank = JSON.parse(readFileSync(QUESTIONS_FILE, "utf8"));

  if (!Array.isArray(bank) || bank.length === 0) {
    console.error("questions.json is empty or not an array — nothing to seed.");
    process.exit(1);
  }

  const unseeded = bank.filter((q) => !q.seeded);

  if (unseeded.length === 0) {
    console.log("Nothing to seed — every question in questions.json is already marked seeded.");
    return;
  }

  console.log(`Seeding ${unseeded.length} new question(s) (${bank.length - unseeded.length} already seeded, skipped)...`);

  // Insert in batches of 50 to stay well under any request size limits.
  const BATCH_SIZE = 50;
  let inserted = 0;

  for (let i = 0; i < unseeded.length; i += BATCH_SIZE) {
    const batch = unseeded.slice(i, i + BATCH_SIZE);
    const rows = batch.map((q) => ({
      topic: q.topic,
      difficulty: q.difficulty,
      title: q.title,
      prompt: q.prompt,
      test_cases: q.test_cases,
      reference_solution: q.reference_solution,
    }));

    const { data, error } = await supabase.from("questions").insert(rows).select("id");

    if (error) {
      console.error(`Batch starting at index ${i} failed:`, error.message);
      console.error("Progress up to this batch has already been marked seeded and saved.");
      process.exit(1);
    }

    // Mark these as seeded in the in-memory bank, matching by the local id.
    for (const q of batch) q.seeded = true;
    inserted += data.length;
    console.log(`Inserted ${inserted}/${unseeded.length}...`);

    // Save progress after every batch, same crash-safety pattern as generation.
    writeFileSync(QUESTIONS_FILE, JSON.stringify(bank, null, 2));
  }

  console.log(`\nDone. ${inserted} new questions seeded (questions.json updated with seeded flags).`);
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});