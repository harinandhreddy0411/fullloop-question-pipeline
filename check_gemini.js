import "dotenv/config";
import { GEMINI_BASE, MODEL } from "./lib.js";

const key = process.env.GEMINI_API_KEY;
console.log("Key found in .env:", Boolean(key));
if (key) {
  console.log("Key length:", key.length, "| starts with AIza:", key.startsWith("AIza"), "| has odd characters:", /[^A-Za-z0-9_-]/.test(key));
}
if (!key) process.exit(1);

async function tryFetch(label, url, options) {
  try {
    const res = await fetch(url, options);
    const text = await res.text();
    console.log(`${label}: HTTP ${res.status}`);
    if (!res.ok) console.log("  ", text.slice(0, 300).replace(/\s+/g, " "));
    return res.ok;
  } catch (e) {
    const why = e.cause ? `${e.cause.code || ""} ${e.cause.message || e.cause}`.trim() : e.message;
    console.log(`${label}: FAILED — ${why}`);
    return false;
  }
}

await tryFetch("Reach google.com", "https://www.google.com");
await tryFetch("List Gemini models", `${GEMINI_BASE}/models?key=${key}`);
await tryFetch(
  `Tiny ${MODEL} call`,
  `${GEMINI_BASE}/models/${MODEL}:generateContent?key=${key}`,
  { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ contents: [{ parts: [{ text: "Reply with the word ok" }] }] }) }
);
process.exitCode = 0;
