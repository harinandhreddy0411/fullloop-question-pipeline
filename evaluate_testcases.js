import { runPython, checkPiston, readJson, writeJson, norm } from "./lib.js";

const drafts = readJson("drafts.json", []);
const store = readJson("testcases.json", {});
const ready = readJson("ready.json", []);
let rejected = readJson("rejected.json", []);

const redo = process.argv.includes("--redo");
const todo = drafts.filter((d) => store[d.id] && (d.status === "tested" || (redo && d.status === "rejected")));
if (!todo.length) {
  console.log("Nothing to evaluate. Run npm run testcases first.");
  process.exit(0);
}

await checkPiston();

const lastLine = (s) => String(s || "").trim().split("\n").pop().slice(0, 100);
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function buildPrompt(d) {
  const para = (s) => esc(s.trim()).replace(/`([^`\n]+)`/g, "<code>$1</code>").replace(/\n/g, "<br>");
  return [
    para(d.statement),
    `<br><br><b>Input</b><br>${para(d.input_format)}`,
    `<br><br><b>Output</b><br>${para(d.output_format)}`,
    `<br><br><b>Constraints</b><br>${para(d.constraints)}`,
    `<br><br><b>Sample input</b><pre>${esc(d.sample_input.trim())}</pre><b>Sample output</b><pre>${esc(d.sample_output.trim())}</pre>`,
  ].join("");
}

function pick(tests) {
  const by = (tier) => tests.filter((t) => t.tier === tier);
  const chosen = [...by("sample"), ...by("edge").slice(0, 4), ...by("small").slice(0, 2), ...by("medium").slice(0, 2), ...by("large").slice(0, 2)];
  let total = 0;
  return chosen.filter((t) => {
    total += t.input.length;
    return total <= 400000;
  }).slice(0, 11);
}

async function evaluate(d, entry) {
  const checks = [];
  const fail = (name, detail) => checks.push({ name, pass: false, detail });
  const pass = (name, detail = "") => checks.push({ name, pass: true, detail });
  const tests = entry.tests;

  const small = tests.filter((t) => t.tier !== "large");
  const large = tests.filter((t) => t.tier === "large");

  if (small.length >= 5) pass("enough tests", `${tests.length} inputs`);
  else fail("enough tests", `only ${small.length} non-large inputs were produced (${[...new Set(entry.notes.map((n) => n.replace(/ (small|medium|large) size \d+/, "")))].join("; ") || "generator problem"})`);

  const refBad = small.find((t) => !t.ref.ok);
  if (!refBad) pass("reference runs on all small and medium inputs");
  else fail("reference runs on all small and medium inputs", `${refBad.tier} test failed: ${refBad.ref.killed ? "timed out" : lastLine(refBad.ref.err) || "non-zero exit"}`);

  const slowLarge = large.find((t) => !t.ref.ok);
  if (large.length === 0) fail("reference handles large inputs", "no large input could be generated");
  else if (slowLarge) fail("reference handles large inputs", slowLarge.ref.killed ? "timed out (reference is not efficient enough)" : lastLine(slowLarge.ref.err) || "crashed");
  else pass("reference handles large inputs", `slowest ${Math.max(...large.map((t) => t.ref.ms))} ms`);

  const empty = tests.find((t) => t.ref.ok && !norm(t.ref.out));
  if (!empty) pass("no empty outputs");
  else fail("no empty outputs", `${empty.tier} test printed nothing`);

  const compared = small.filter((t) => t.ref.ok && t.brute.ran && t.brute.ok);
  const mismatch = compared.find((t) => norm(t.ref.out) !== norm(t.brute.out));
  if (compared.length < 5) {
    const bad = small.find((t) => t.ref.ok && t.brute.ran && !t.brute.ok);
    const why = bad ? (bad.brute.killed ? "brute force timed out on a small input" : `brute force error: ${lastLine(bad.brute.err) || "non-zero exit"}`) : "";
    fail("brute force agrees with reference", `brute force only finished on ${compared.length} inputs${why ? ` (${why})` : ""}`);
  }
  else if (mismatch) fail("brute force agrees with reference", `disagree on ${mismatch.tier} test: reference "${norm(mismatch.ref.out).slice(0, 60)}" vs brute "${norm(mismatch.brute.out).slice(0, 60)}"`);
  else pass("brute force agrees with reference", `${compared.length} inputs compared`);

  const wording = [d.statement, d.input_format, d.output_format, d.constraints].join("\n");
  const glitch = wording.match(/ [{}] |\b[A-Za-z]>/);
  if (!glitch) pass("statement text has no stray symbols");
  else fail("statement text has no stray symbols", `found "${glitch[0].trim()}" in the wording, probably a typo from the model`);

  const sample = tests.find((t) => t.tier === "sample");
  if (sample && sample.ref.ok && norm(sample.ref.out) === norm(d.sample_output)) pass("statement sample matches reference output");
  else fail("statement sample matches reference output", sample ? `statement says "${norm(d.sample_output).slice(0, 60)}", reference prints "${norm(sample.ref.out).slice(0, 60)}"` : "sample input missing");

  const good = tests.filter((t) => t.ref.ok);
  const sampleRuns = good.slice(0, 3);
  let stable = true;
  for (const t of sampleRuns) {
    const again = await runPython(d.reference, t.input, 3000);
    if (!again.ok || norm(again.stdout) !== norm(t.ref.out)) stable = false;
  }
  if (stable) pass("reference is deterministic");
  else fail("reference is deterministic", "same input gave different output on a second run");

  const outs = good.map((t) => norm(t.ref.out));
  const distinct = new Set(outs).size;
  const top = outs.length ? Math.max(...[...new Set(outs)].map((o) => outs.filter((x) => x === o).length)) / outs.length : 1;
  if (distinct >= 3 && top <= 0.6) pass("outputs are varied", `${distinct} distinct answers`);
  else fail("outputs are varied", `${distinct} distinct answers, most common covers ${Math.round(top * 100)}% (a constant-print solution would pass too many tests)`);

  const bruteAlsoFast = large.length > 0 && large.every((t) => t.ref.ok);
  const info = bruteAlsoFast ? "large tests are only checked against the reference" : "";
  return { checks, passed: checks.every((c) => c.pass), info };
}

if (redo) rejected = rejected.filter((r) => !todo.some((d) => d.id === r.id));
let accepted = 0;
for (const d of todo) {
  const entry = store[d.id];
  const res = await evaluate(d, entry);
  console.log(`\n${res.passed ? "ACCEPT" : "REJECT"}  ${d.title} [${d.topic}, ${d.difficulty}]`);
  res.checks.forEach((c) => console.log(`  ${c.pass ? "pass" : "FAIL"}  ${c.name}${c.detail ? ` — ${c.detail}` : ""}`));
  if (res.passed) {
    const tests = pick(entry.tests.filter((t) => t.ref.ok));
    ready.push({
      id: d.id,
      topic: d.topic,
      difficulty: d.difficulty,
      title: d.title,
      prompt: buildPrompt(d),
      test_cases: tests.map((t) => ({ input: t.input, expected_output: norm(t.ref.out), tier: t.tier })),
      seeded: false,
    });
    d.status = "ready";
    accepted++;
  } else {
    rejected.push({ id: d.id, topic: d.topic, title: d.title, failed: res.checks.filter((c) => !c.pass) });
    d.status = "rejected";
  }
}

writeJson("ready.json", ready);
writeJson("rejected.json", rejected);
writeJson("drafts.json", drafts);
console.log(`\n${accepted} accepted, ${todo.length - accepted} rejected. Accepted ones are in ready.json.`);
console.log("Next: npm run seed");
process.exitCode = 0;
