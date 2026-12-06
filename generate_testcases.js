import { runPython, checkPiston, readJson, writeJson, withNewline } from "./lib.js";

const redo = process.argv.includes("--redo");
const drafts = readJson("drafts.json", []);
const store = readJson("testcases.json", {});

const todo = drafts.filter((d) => d.status === "draft" || (redo && d.status !== "ready"));
if (!todo.length) {
  console.log("No drafts waiting. Run npm run drafts first (or add --redo to rebuild tests).");
  process.exit(0);
}

await checkPiston();

const MAX_PAYLOAD = 70000;
const lastLine = (s) => String(s || "").trim().split("\n").pop().slice(0, 100);

async function pool(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k], k);
      }
    })
  );
  return out;
}

function plan(d) {
  const items = [{ tier: "sample", input: withNewline(d.sample_input) }];
  d.edge_inputs.forEach((s) => items.push({ tier: "edge", input: withNewline(s) }));
  const gen = [];
  [2, 4, 6, 8].forEach((s) => gen.push({ tier: "small", size: s, seed: 1 }));
  [[20, 1], [20, 2], [60, 3]].forEach(([s, sd]) => gen.push({ tier: "medium", size: s, seed: sd }));
  [[Math.floor(d.max_size / 2), 4], [d.max_size, 5], [d.max_size, 6]].forEach(([s, sd]) => gen.push({ tier: "large", size: s, seed: sd }));
  return { items, gen };
}

for (const d of todo) {
  console.log(`\n${d.title} [${d.topic}]`);
  const { items, gen } = plan(d);
  const notes = [];

  const generated = await pool(gen, 3, async (g) => {
    let size = g.size;
    for (let attempt = 0; attempt < 4; attempt++) {
      const r = await runPython(d.generator, `${size} ${g.seed}\n`, 5000);
      if (!r.ok || !r.stdout.trim()) {
        notes.push(`generator failed for ${g.tier} size ${g.size}: ${lastLine(r.stderr) || "printed nothing"}`);
        return null;
      }
      const weight = JSON.stringify(r.stdout).length;
      if (weight <= MAX_PAYLOAD) return { tier: g.tier, input: withNewline(r.stdout), size };
      size = Math.max(2, Math.floor((size * MAX_PAYLOAD * 0.9) / weight));
    }
    notes.push(`${g.tier} input stayed too big for Piston even after shrinking`);
    return null;
  });
  generated.filter(Boolean).forEach((g) => items.push(g));

  const seen = new Set();
  const blankOk = /\n\s*\n/.test(withNewline(d.sample_input).trimEnd());
  const hasBlank = (t) => /\n\s*\n/.test(t.input.trimEnd());
  const droppedBlank = items.filter((t) => !blankOk && hasBlank(t)).length;
  if (droppedBlank) notes.push(`dropped ${droppedBlank} input(s) with blank lines that the sample format does not have`);
  const unique = items.filter((t) => (blankOk || !hasBlank(t)) && (seen.has(t.input) ? false : seen.add(t.input)));

  const results = await pool(unique, 3, async (t) => {
    const ref = await runPython(d.reference, t.input, 3000);
    let brute = { ran: false };
    if (t.tier !== "large") {
      const b = await runPython(d.brute, t.input, 3000);
      brute = { ran: true, ok: b.ok, killed: b.killed, out: b.stdout, ms: b.ms, err: b.stderr.slice(-300) };
    }
    return {
      tier: t.tier,
      size: t.size ?? null,
      input: t.input,
      ref: { ok: ref.ok, killed: ref.killed, out: ref.stdout, ms: ref.ms, err: ref.stderr.slice(-300) },
      brute,
    };
  });

  store[d.id] = { id: d.id, built_at: new Date().toISOString(), notes, tests: results };
  d.status = "tested";
  const ok = results.filter((r) => r.ref.ok).length;
  const verified = results.filter((r) => r.brute.ran && r.brute.ok).length;
  console.log(`  ${results.length} inputs, reference ran on ${ok}, brute-force finished on ${verified}`);
  [...new Set(notes.map((n) => n.replace(/ (small|medium|large) size \d+/, "")))].forEach((n) => console.log(`  note: ${n}`));
  writeJson("testcases.json", store);
  writeJson("drafts.json", drafts);
}

console.log("\nNext: npm run evaluate");
process.exitCode = 0;
