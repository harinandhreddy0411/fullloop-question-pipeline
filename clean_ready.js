import { readJson, writeJson } from "./lib.js";

const ready = readJson("ready.json", []);
let touched = 0;

for (const q of ready) {
  if (q.seeded) continue;
  const notes = [];

  const sample = q.test_cases.find((t) => t.tier === "sample");
  const blank = (t) => /\n\s*\n/.test(t.input.trimEnd());
  if (sample && !blank(sample)) {
    const kept = q.test_cases.filter((t) => !blank(t));
    if (kept.length !== q.test_cases.length) {
      notes.push(`dropped ${q.test_cases.length - kept.length} test(s) with blank lines`);
      q.test_cases = kept;
    }
  }

  let p = q.prompt;
  p = p.replace(/ [{}] /g, " s ").replace(/\b([A-Za-z])&gt;/g, "$1");
  p = p.replace(/`([^`<\n]+)`/g, "<code>$1</code>");
  if (p !== q.prompt) {
    notes.push("fixed wording (stray symbols or backticks)");
    q.prompt = p;
  }

  if (notes.length) {
    touched++;
    console.log(`${q.title}: ${notes.join("; ")}`);
  }
}

writeJson("ready.json", ready);
console.log(`${touched} problem(s) cleaned. Run node preview_ready.js to re-check.`);
process.exitCode = 0;
