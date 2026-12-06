import { callGemini, readJson, writeJson, DailyQuotaError, MODEL } from "./lib.js";

const TOPICS = ["Arrays", "Strings", "Hashing", "Trees", "Graphs", "Dynamic Programming", "Greedy", "Binary Search", "Sliding Window"];
const topicArg = process.argv[2];
const count = parseInt(process.argv[3] || "6", 10);
const BATCH = 3;

if (!topicArg || !TOPICS.some((t) => t.toLowerCase() === topicArg.toLowerCase()) || !(count > 0)) {
  console.error(`Usage: npm run drafts -- "<Topic>" <count>\nTopics: ${TOPICS.join(", ")}`);
  process.exit(1);
}
const topic = TOPICS.find((t) => t.toLowerCase() === topicArg.toLowerCase());

function buildPrompt(n, existingTitles) {
  return `You are writing coding-interview problems for the topic "${topic}", in the style of LeetCode or HackerRank, to be auto-tested.
Write ${n} DIFFERENT problems (mix of Easy and Medium, at most one Hard). Do not reuse these titles: ${JSON.stringify(existingTitles)}.

Hard rules:
- Input comes from stdin and the answer is printed to stdout. Every problem must have exactly ONE correct output for every valid input: no "any valid answer", no ties, no ordering ambiguity.
- The answer must be short: one line, under 200 characters.
- Python 3.10 standard library only. All code must be complete, runnable scripts.
- Work out the sample output by actually tracing your reference solution.

Each problem has these parts:
- title, difficulty (Easy, Medium or Hard)
- statement, input_format, output_format, constraints: plain text
- sample_input and sample_output: a small example (a full valid stdin and the exact stdout)
- max_size: integer between 1000 and 20000, the largest size the efficient solution should handle, keeping the whole input under 150000 characters
- reference: an EFFICIENT Python solution that reads stdin and prints the answer
- brute: a separate, simple, obviously correct brute-force Python solution using a DIFFERENT approach, not a copy of the reference. It must read the same input format and print the same output format
- generator: a Python program that reads one line "size seed" from stdin, calls random.seed(seed), and prints one complete valid input where "size" controls the main dimension (array length, string length, node count). It must stay valid for any size from 1 to max_size
- edge: 3 to 5 complete valid inputs that hit tricky cases (minimum size, all equal, no answer, and so on)

Output format. Plain text only, no JSON, no markdown, no code fences, no base64. Use exactly these marker lines, each alone on its own line, and write the content on the lines after it:
@@PROBLEM
@@title
@@difficulty
@@statement
@@input_format
@@output_format
@@constraints
@@sample_input
@@sample_output
@@max_size
@@reference
@@brute
@@generator
@@edge
(write one edge input, then repeat the @@edge line for each further edge input)
@@END

Write ${n} problems back to back, each from @@PROBLEM to @@END.`;
}

function parseProblems(text) {
  const problems = [];
  let cur = null;
  let field = null;
  for (const line of text.replace(/\r/g, "").split("\n")) {
    const m = line.match(/^@@([A-Za-z_]+)\s*$/);
    if (m) {
      const name = m[1].toLowerCase();
      if (name === "problem") {
        cur = { edge: [] };
        problems.push(cur);
        field = null;
      } else if (name === "end") {
        field = null;
      } else if (cur) {
        field = name;
        if (name === "edge") cur.edge.push("");
        else if (!(name in cur)) cur[name] = "";
      }
      continue;
    }
    if (!cur || !field) continue;
    if (field === "edge") cur.edge[cur.edge.length - 1] += line + "\n";
    else cur[field] += line + "\n";
  }
  const clean = (s) => String(s ?? "").replace(/^\s*```[a-z]*\n/i, "").replace(/\n\s*```\s*$/, "\n").replace(/^\n+/, "").replace(/\s+$/, "") ;
  return problems.map((p) => {
    const o = {};
    for (const k of Object.keys(p)) o[k] = k === "edge" ? p.edge.map(clean).filter((x) => x.trim()) : clean(p[k]);
    return o;
  });
}

const file = "drafts.json";
const drafts = readJson(file, []);
const mine = () => drafts.filter((d) => d.topic === topic);

console.log(`Model ${MODEL}. Topic ${topic}. Target ${count} new drafts.`);

let made = 0;
let requests = 0;
try {
  while (made < count) {
    const n = Math.min(BATCH, count - made);
    requests++;
    console.log(`Request ${requests}: asking for ${n}`);
    const text = await callGemini(buildPrompt(n, mine().map((d) => d.title)), { json: false });
    const arr = parseProblems(text);
    if (!arr.length) {
      console.log("  response had no problems in the expected format, skipping this batch");
      if (requests >= Math.ceil(count / BATCH) + 3) break;
      continue;
    }
    for (const p of arr) {
      try {
        const d = {
          id: `${topic.toLowerCase().replace(/\s+/g, "-")}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          topic,
          title: String(p.title || "").trim(),
          difficulty: ["Easy", "Medium", "Hard"].includes((p.difficulty || "").trim()) ? p.difficulty.trim() : "Medium",
          statement: p.statement || "",
          input_format: p.input_format || "",
          output_format: p.output_format || "",
          constraints: p.constraints || "",
          sample_input: p.sample_input || "",
          sample_output: p.sample_output || "",
          reference: p.reference || "",
          brute: p.brute || "",
          generator: p.generator || "",
          max_size: Math.min(20000, Math.max(100, parseInt(p.max_size, 10) || 5000)),
          edge_inputs: (p.edge || []).slice(0, 5),
          status: "draft",
        };
        const complete = d.title && d.statement && d.sample_input && d.sample_output && d.reference && d.brute && d.generator;
        if (!complete) {
          console.log(`  skipped an incomplete draft: ${d.title || "(no title)"}`);
          continue;
        }
        if (drafts.some((x) => x.topic === topic && x.title.toLowerCase() === d.title.toLowerCase())) {
          console.log(`  skipped duplicate title: ${d.title}`);
          continue;
        }
        drafts.push(d);
        made++;
        console.log(`  + ${d.title} (${d.difficulty})`);
      } catch (e) {
        console.log(`  skipped a malformed draft (${e.message})`);
      }
    }
    writeJson(file, drafts);
    if (requests >= Math.ceil(count / BATCH) + 3) {
      console.log("Too many requests without enough valid drafts, stopping.");
      break;
    }
  }
} catch (e) {
  writeJson(file, drafts);
  console.error(e instanceof DailyQuotaError ? e.message : `Stopped: ${e.message}`);
}

writeJson(file, drafts);
console.log(`Done. ${made} new drafts saved to ${file}. Gemini requests used: ${requests}.`);
console.log("Next: npm run testcases");
process.exitCode = 0;
