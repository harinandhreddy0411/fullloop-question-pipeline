import "dotenv/config";
import fs from "node:fs";

export const PISTON_URL = process.env.PISTON_URL || "http://localhost:2000";
export const GEMINI_BASE = process.env.GEMINI_BASE || "https://generativelanguage.googleapis.com/v1beta";
export const MODEL = process.env.GEMINI_MODEL || "gemini-3.6-flash";

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const b64d = (s) => Buffer.from(String(s ?? ""), "base64").toString("utf8");

export function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

export function writeJson(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2), "utf8");
}

export function norm(s) {
  return String(s ?? "")
    .replace(/\r/g, "")
    .split("\n")
    .map((l) => l.replace(/\s+$/, ""))
    .join("\n")
    .trim();
}

export function withNewline(s) {
  const t = String(s ?? "").replace(/\r/g, "");
  return t.endsWith("\n") ? t : t + "\n";
}

export async function runPython(code, stdin = "", timeoutMs = 3000) {
  const t0 = Date.now();
  let res;
  try {
    res = await fetch(`${PISTON_URL}/api/v2/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        language: "python",
        version: "3.10.0",
        files: [{ content: code }],
        stdin,
        run_timeout: timeoutMs,
        compile_timeout: 5000,
      }),
    });
  } catch (e) {
    throw new Error(`Cannot reach Piston at ${PISTON_URL}. Is the Docker container running? (${e.message})`);
  }
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`Piston returned non-JSON (HTTP ${res.status}): ${text.slice(0, 200)}`);
  }
  if (!res.ok && /too large/i.test(text)) {
    return { ok: false, killed: false, tooLarge: true, stdout: "", stderr: "request too large for Piston", ms: Date.now() - t0 };
  }
  if (!res.ok || !data.run) {
    throw new Error(`Piston error (HTTP ${res.status}): ${data.message || text.slice(0, 200)}`);
  }
  const run = data.run;
  const killed = Boolean(run.signal);
  return {
    ok: run.code === 0 && !killed,
    killed,
    stdout: run.stdout ?? "",
    stderr: run.stderr ?? "",
    ms: Date.now() - t0,
  };
}

export async function checkPiston() {
  const probe = 'print("x" * 20000)';
  const r = await runPython(probe, "", 3000);
  if (!r.ok || r.stdout.trim().length < 20000) {
    console.error("Piston cut off a 20,000 character output. Large test inputs need a higher limit.");
    console.error("Recreate the container with bigger limits (your Python install stays in the piston_data volume):");
    console.error("  docker rm -f piston_api");
    console.error("  docker run --privileged -dit -p 2000:2000 --name piston_api -e PISTON_OUTPUT_MAX_SIZE=5000000 -e PISTON_RUN_TIMEOUT=10000 -v piston_data:/piston ghcr.io/engineer-man/piston");
    process.exit(1);
  }
}

export class DailyQuotaError extends Error {}

export async function callGemini(prompt, { json = true } = {}) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY missing in .env");
  const url = `${GEMINI_BASE}/models/${MODEL}:generateContent?key=${key}`;
  const body = JSON.stringify({
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: json ? { temperature: 0.7, responseMimeType: "application/json" } : { temperature: 0.7 },
  });
  for (let attempt = 1; attempt <= 5; attempt++) {
    let res;
    let raw;
    try {
      res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body });
      raw = await res.text();
    } catch (e) {
      const why = e.cause ? `${e.cause.code || ""} ${e.cause.message || e.cause}`.trim() : e.message;
      console.log(`  network error talking to Gemini: ${why} (attempt ${attempt})`);
      if (attempt === 5) throw new Error(`Cannot reach Gemini: ${why}`);
      await sleep(5000);
      continue;
    }
    if (res.ok) {
      const data = JSON.parse(raw);
      const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
      if (!text) throw new Error("Gemini returned an empty response");
      return text;
    }
    if (res.status === 429) {
      if (raw.includes("PerDay")) throw new DailyQuotaError("Daily Gemini quota is used up. Try again after it resets.");
      console.log(`  rate limited, waiting 40s (attempt ${attempt})`);
      await sleep(40000);
      continue;
    }
    if (res.status === 500 || res.status === 503) {
      console.log(`  Gemini busy (${res.status}), waiting 20s (attempt ${attempt})`);
      await sleep(20000);
      continue;
    }
    throw new Error(`Gemini HTTP ${res.status}: ${raw.slice(0, 300)}`);
  }
  throw new Error("Gemini kept failing after 5 attempts");
}

export function parseJsonLoose(text) {
  const t = text.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  return JSON.parse(t);
}
