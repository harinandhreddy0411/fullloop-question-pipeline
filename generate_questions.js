// generate_questions.js
// Generates DSA questions via Gemini, verifies each one by executing its
// reference solution against its own test cases via the public Piston API,
// and only keeps questions that verify correctly.
//
// Usage:
//   1. Put GEMINI_API_KEY=your_key in a .env file in this folder.
//   2. npm install dotenv
//   3. node generate_questions.js

import { readFileSync, existsSync, writeFileSync } from "fs";
import { config } from "dotenv";
config();

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
if (!GEMINI_API_KEY) {
  console.error("Missing GEMINI_API_KEY in .env");
  process.exit(1);
}

const GEMINI_URL =
  "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:generateContent?key=" +
  GEMINI_API_KEY;

// Public Piston API is whitelist-only as of Feb 2026 — use a local Docker
// instance instead. See README notes at the bottom of this file for setup.
const PISTON_URL = "http://localhost:2000/api/v2/execute";

const TOPICS = ["Strings"];
const QUESTIONS_PER_TOPIC = 15;
const OUTPUT_FILE = "questions.json";

function buildPrompt(topic) {
  return `Generate ONE original DSA interview question on the topic "${topic}".
Return ONLY valid JSON, no markdown fences, no extra text, matching exactly this shape:

{
  "title": "string - plain text, no special characters",
  "prompt": "string - plain text problem description, keep to a single paragraph, no line breaks",
  "difficulty": "easy" | "medium" | "hard",
  "test_cases": [
    {"input_b64": "base64", "expected_output_b64": "base64"},
    {"input_b64": "base64", "expected_output_b64": "base64"},
    {"input_b64": "base64", "expected_output_b64": "base64"},
    {"input_b64": "base64", "expected_output_b64": "base64"}
  ],
  "reference_solution_b64": "base64"
}

Rules:
- input_b64 and expected_output_b64 are the exact stdin and expected stdout for that
  test case, BASE64-ENCODED (so multi-line values are safe inside JSON).
- reference_solution_b64 is a complete, correct, runnable Python 3 program
  (reads via input()/sys.stdin, prints the answer), BASE64-ENCODED.
- Make the 4 test cases meaningfully different (include at least one edge case).
- Keep "prompt" as plain text with no literal line breaks — describe input/output
  format in the same paragraph.
- Do not include any real, copyrighted, or company-branded question text.`;
}

function decodeB64(str) {
  return Buffer.from(str, "base64").toString("utf8");
}

async function generateQuestion(topic) {
  let res;
  try {
    res = await fetch(GEMINI_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: buildPrompt(topic) }] }],
        generationConfig: { temperature: 0.9 },
      }),
    });
  } catch (networkErr) {
    // Node's fetch hides the real reason behind a generic "fetch failed"
    // message — the actual cause (ECONNREFUSED, ENOTFOUND, certificate
    // errors, etc.) is on networkErr.cause.
    const causeMsg = networkErr.cause ? ` (cause: ${networkErr.cause.message || networkErr.cause})` : "";
    throw new Error(`Network error reaching Gemini API: ${networkErr.message}${causeMsg}`);
  }

  if (!res.ok) {
    const bodyText = await res.text();
    if (res.status === 429 && isDailyQuotaError(bodyText)) {
      const err = new Error("Gemini daily quota exhausted");
      err[DAILY_QUOTA_EXHAUSTED] = true;
      throw err;
    }
    throw new Error(`Gemini API error ${res.status}: ${bodyText}`);
  }

  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error("No text in Gemini response");

  // Strip accidental markdown fences if the model adds them anyway.
  const cleaned = text.replace(/```json|```/g, "").trim();
  const parsed = JSON.parse(cleaned);

  // Decode the base64 fields into real values for the caller.
  return {
    title: parsed.title,
    prompt: parsed.prompt,
    difficulty: parsed.difficulty,
    test_cases: parsed.test_cases.map((tc) => ({
      input: decodeB64(tc.input_b64),
      expected_output: decodeB64(tc.expected_output_b64),
    })),
    reference_solution: decodeB64(parsed.reference_solution_b64),
  };
}

// A 429 with a short retryDelay (a few seconds) is normal per-minute
// throttling — worth a short wait and retry. A long retryDelay (many
// seconds/minutes) means the *daily* quota is exhausted; there's no
// point continuing to hammer the API until tomorrow.
const DAILY_QUOTA_EXHAUSTED = Symbol("daily-quota-exhausted");

function isDailyQuotaError(errorBody) {
  try {
    const details = JSON.parse(errorBody)?.error?.details ?? [];
    const quotaFailure = details.find((d) => d["@type"]?.includes("QuotaFailure"));
    const violations = quotaFailure?.violations ?? [];
    // The quotaId explicitly says "PerDay" when it's the daily cap —
    // this is reliable; retryDelay length is NOT (Google returns short
    // delays even for daily-exhausted errors).
    return violations.some((v) => v.quotaId?.includes("PerDay"));
  } catch {
    return false;
  }
}

async function runOnPiston(sourceCode, stdin) {
  const res = await fetch(PISTON_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      language: "python3",
      version: "3.10.0",
      files: [{ name: "main.py", content: sourceCode }],
      stdin: stdin,
    }),
  });

  if (!res.ok) {
    throw new Error(`Piston API error ${res.status}: ${await res.text()}`);
  }

  const data = await res.json();
  return (data?.run?.stdout ?? "").trim();
}

async function verifyQuestion(question) {
  for (const tc of question.test_cases) {
    const actual = await runOnPiston(question.reference_solution, tc.input);
    const expected = String(tc.expected_output).trim();
    if (actual !== expected) {
      return { ok: false, reason: `Mismatch: expected "${expected}", got "${actual}"` };
    }
  }
  return { ok: true };
}

async function generateAndVerifyOne(topic, attempt = 1) {
  const question = await generateQuestion(topic);
  const result = await verifyQuestion(question);
  if (result.ok) return { question, attempts: attempt };
  if (attempt >= 2) return { question: null, reason: result.reason, attempts: attempt };
  return generateAndVerifyOne(topic, attempt + 1);
}

async function main() {
  let bank = [];
  if (existsSync(OUTPUT_FILE)) {
    try {
      bank = JSON.parse(readFileSync(OUTPUT_FILE, "utf8"));
    } catch {
      bank = [];
    }
  }

  const summary = {};

  for (const topic of TOPICS) {
    summary[topic] = { generated: 0, verified: 0, discarded: 0 };

    for (let i = 0; i < QUESTIONS_PER_TOPIC; i++) {
      summary[topic].generated++;
      try {
        const { question, reason } = await generateAndVerifyOne(topic);
        if (question) {
          bank.push({
            id: `${topic.toLowerCase().replace(/\s+/g, "-")}-${Date.now()}-${i}`,
            topic,
            difficulty: question.difficulty,
            prompt: question.prompt,
            title: question.title,
            test_cases: question.test_cases,
            reference_solution: question.reference_solution,
          });
          summary[topic].verified++;
          console.log(`[OK] ${topic} #${i + 1}: "${question.title}"`);
        } else {
          summary[topic].discarded++;
          console.log(`[DISCARD] ${topic} #${i + 1}: ${reason}`);
        }
      } catch (err) {
        if (err[DAILY_QUOTA_EXHAUSTED]) {
          // Save whatever we have and stop cleanly — no point burning the
          // rest of this run against an exhausted daily quota.
          writeFileSync(OUTPUT_FILE, JSON.stringify(bank, null, 2));
          console.log(`\n[STOPPED] ${err.message}`);
          console.log("Progress saved. Re-run this script after the quota resets (midnight Pacific Time) to continue.");
          printSummary(summary, bank.length);
          process.exit(0);
        }
        summary[topic].discarded++;
        console.log(`[ERROR] ${topic} #${i + 1}: ${err.message}`);
      }

      // Save progress after every question so a crash doesn't lose prior work.
      writeFileSync(OUTPUT_FILE, JSON.stringify(bank, null, 2));
    }
  }

  printSummary(summary, bank.length);
}

function printSummary(summary, totalSaved) {
  console.log("\n=== Summary ===");
  for (const topic of Object.keys(summary)) {
    const s = summary[topic];
    console.log(`${topic}: generated ${s.generated}, verified ${s.verified}, discarded ${s.discarded}`);
  }
  console.log(`\nTotal verified questions saved to ${OUTPUT_FILE}: ${totalSaved}`);
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});