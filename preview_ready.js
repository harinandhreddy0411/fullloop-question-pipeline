import { readJson } from "./lib.js";

const ready = readJson("ready.json", []);
const only = process.argv[2];
const list = ready.filter((q) => !q.seeded && (!only || q.title.toLowerCase().includes(only.toLowerCase())));
if (!list.length) {
  console.log("No unseeded problems to preview.");
  process.exit(0);
}

const text = (html) =>
  html
    .replace(/<br>|<pre>/g, "\n")
    .replace(/<\/pre>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

const cut = (s, n) => (s.length > n ? s.slice(0, n) + ` ...(${s.length} chars)` : s);

list.forEach((q, i) => {
  console.log(`\n${"=".repeat(70)}\n${i + 1}. ${q.title}  [${q.topic}, ${q.difficulty}]  tests: ${q.test_cases.length}\n${"=".repeat(70)}`);
  console.log(text(q.prompt));
  console.log("\n-- first 4 stored tests --");
  q.test_cases.slice(0, 4).forEach((t) => {
    console.log(`[${t.tier}] input: ${cut(t.input.trim().replace(/\n/g, " | "), 90)}`);
    console.log(`        expected: ${cut(t.expected_output, 60)}`);
  });
});
console.log(`\n${list.length} problem(s) listed.`);
process.exitCode = 0;
