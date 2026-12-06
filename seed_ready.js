import "dotenv/config";
import { createClient } from "@supabase/supabase-js";
import { readJson, writeJson } from "./lib.js";

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY missing in .env");
  process.exit(1);
}
const supabase = createClient(url, key, { auth: { persistSession: false } });

const ready = readJson("ready.json", []);
const todo = ready.filter((q) => !q.seeded);
if (!todo.length) {
  console.log("Nothing new to seed.");
  process.exit(0);
}

let outKey = "expected_output";
let lowerDifficulty = false;
const { data: sample, error: sampleError } = await supabase.from("questions").select("difficulty, test_cases").not("test_cases", "is", null).limit(1);
if (sampleError) {
  console.error(`Cannot read the questions table: ${sampleError.message}`);
  console.error("Run node check_supabase.js to find out why, then try again.");
  process.exit(1);
}
if (sample && sample[0]) {
  const row = sample[0];
  lowerDifficulty = typeof row.difficulty === "string" && row.difficulty === row.difficulty.toLowerCase();
  const first = Array.isArray(row.test_cases) ? row.test_cases[0] : null;
  if (first) {
    const keys = Object.keys(first).filter((k) => k !== "input");
    outKey = keys.find((k) => ["expected_output", "expected", "output"].includes(k)) || keys[0] || outKey;
  }
  console.log(`Existing rows use "${outKey}" for expected output${lowerDifficulty ? " and lowercase difficulty" : ""}.`);
} else {
  console.log(`No existing rows to copy the format from, using "${outKey}".`);
}

let done = 0;
for (const q of todo) {
  const row = {
    topic: q.topic,
    difficulty: lowerDifficulty ? q.difficulty.toLowerCase() : q.difficulty,
    title: q.title,
    prompt: q.prompt,
    reference_solution: "",
    test_cases: q.test_cases.map((t) => ({ input: t.input, [outKey]: t.expected_output })),
  };
  const { error } = await supabase.from("questions").insert(row);
  if (error) {
    console.error(`Failed: ${q.title} — ${error.message}`);
    continue;
  }
  q.seeded = true;
  done++;
  console.log(`Seeded: ${q.title}`);
  writeJson("ready.json", ready);
}
console.log(`${done} of ${todo.length} seeded.`);
process.exitCode = 0;
