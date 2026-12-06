import "dotenv/config";
import dns from "node:dns/promises";

const url = process.env.SUPABASE_URL;
const anon = process.env.SUPABASE_ANON_KEY;
const service = process.env.SUPABASE_SERVICE_ROLE_KEY;

console.log("SUPABASE_URL:", JSON.stringify(url));
console.log("Anon key present:", Boolean(anon), "| length:", anon ? anon.length : 0);
console.log("Service key present:", Boolean(service), "| length:", service ? service.length : 0);
if (!url) process.exit(1);

let host;
try {
  host = new URL(url).hostname;
} catch {
  console.log("SUPABASE_URL is not a valid URL. It should look like https://xxxxxxxx.supabase.co");
  process.exit(1);
}

try {
  const r = await dns.lookup(host);
  console.log(`DNS for ${host}: ${r.address}`);
} catch (e) {
  console.log(`DNS for ${host}: FAILED (${e.code}). The project may be paused or deleted, or your network blocks it.`);
}

async function tryFetch(label, target, headers) {
  try {
    const res = await fetch(target, { headers });
    const text = await res.text();
    console.log(`${label}: HTTP ${res.status}`);
    if (!res.ok) console.log("  ", text.slice(0, 200).replace(/\s+/g, " "));
  } catch (e) {
    const why = e.cause ? `${e.cause.code || ""} ${e.cause.message || e.cause}`.trim() : e.message;
    console.log(`${label}: FAILED — ${why}`);
  }
}

await tryFetch("Reach google.com", "https://www.google.com", {});
if (anon) {
  await tryFetch("Read questions table", `${url.replace(/\/$/, "")}/rest/v1/questions?select=id&limit=1`, { apikey: anon, Authorization: `Bearer ${anon}` });
}
process.exitCode = 0;
