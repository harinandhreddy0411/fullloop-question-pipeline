// server.js
// Wires the complete OA session flow: start a session, submit code, grade
// it via the local Piston instance, persist results, and serve a real
// dashboard aggregation. Uses a dummy user_id (no real auth yet — see
// seed_user.js) and the local Piston container (see generate_questions.js
// setup notes for how that's running).
//
// Usage:
//   1. npm install express cors
//   2. Make sure Docker's piston_api container is running (localhost:2000).
//   3. Make sure Supabase schema is created and at least one question is
//      seeded (node seed_questions.js).
//   4. node server.js
//   5. Test with curl or Postman against http://localhost:3000

import express from "express";
import cors from "cors";
import { supabase } from "./supabaseClient.js";

const PISTON_URL = "http://localhost:2000/api/v2/execute";
const PORT = process.env.PORT || 3000;

const app = express();
app.use(cors());
app.use(express.json());

// --- POST /session/start ---
// body: { user_id, topic }
// Picks one question from `questions` matching topic, avoiding questions
// this user answered in their last 5 sessions of that topic. Creates a
// session row. Returns the session_id and question WITHOUT the reference
// solution or expected outputs.
app.post("/session/start", async (req, res) => {
  const { user_id, topic } = req.body;
  if (!user_id || !topic) {
    return res.status(400).json({ error: "user_id and topic are required" });
  }

  try {
    // Find question_ids this user has seen in their last 5 sessions of this topic.
    const { data: recentSessions, error: recentErr } = await supabase
      .from("sessions")
      .select("id, session_questions(question_id, questions(topic))")
      .eq("user_id", user_id)
      .eq("type", "oa")
      .order("started_at", { ascending: false })
      .limit(5);

    if (recentErr) throw recentErr;

    const seenQuestionIds = new Set();
    for (const s of recentSessions ?? []) {
      for (const sq of s.session_questions ?? []) {
        if (sq.questions?.topic === topic) seenQuestionIds.add(sq.question_id);
      }
    }

    // Pull candidate questions for this topic, excluding recently seen ones.
    let query = supabase.from("questions").select("*").eq("topic", topic);
    if (seenQuestionIds.size > 0) {
      query = query.not("id", "in", `(${[...seenQuestionIds].join(",")})`);
    }
    const { data: candidates, error: candErr } = await query;
    if (candErr) throw candErr;

    if (!candidates || candidates.length === 0) {
      return res.status(404).json({ error: `No available questions for topic "${topic}"` });
    }

    const question = candidates[Math.floor(Math.random() * candidates.length)];

    const { data: session, error: sessErr } = await supabase
      .from("sessions")
      .insert({ user_id, type: "oa" })
      .select("id")
      .single();
    if (sessErr) throw sessErr;

    res.json({
      session_id: session.id,
      question: {
        id: question.id,
        title: question.title,
        prompt: question.prompt,
        difficulty: question.difficulty,
        topic: question.topic,
        // test_cases inputs are fine to expose; expected_output is NOT.
        test_cases: question.test_cases.map((tc) => ({ input: tc.input })),
      },
    });
  } catch (err) {
    console.error("session/start error:", err.message);
    res.status(500).json({ error: "Failed to start session" });
  }
});

// --- POST /session/submit ---
// body: { session_id, question_id, submitted_code, time_taken_sec }
// Runs submitted_code against the question's stored test_cases via Piston.
app.post("/session/submit", async (req, res) => {
  const { session_id, question_id, submitted_code, time_taken_sec } = req.body;
  if (!session_id || !question_id || !submitted_code) {
    return res.status(400).json({ error: "session_id, question_id, and submitted_code are required" });
  }

  try {
    const { data: question, error: qErr } = await supabase
      .from("questions")
      .select("test_cases")
      .eq("id", question_id)
      .single();
    if (qErr) throw qErr;

    const results = [];
    for (const tc of question.test_cases) {
      const pistonRes = await fetch(PISTON_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          language: "python3",
          version: "3.10.0",
          files: [{ name: "main.py", content: submitted_code }],
          stdin: tc.input,
        }),
      });

      if (!pistonRes.ok) {
        results.push({ passed: false, error: `Piston error ${pistonRes.status}` });
        continue;
      }

      const pistonData = await pistonRes.json();
      const actual = (pistonData?.run?.stdout ?? "").trim();
      const expected = String(tc.expected_output).trim();
      results.push({ passed: actual === expected });
    }

    const tests_passed = results.filter((r) => r.passed).length;
    const tests_total = results.length;

    const { error: insertErr } = await supabase.from("session_questions").insert({
      session_id,
      question_id,
      tests_passed,
      tests_total,
      time_taken_sec: time_taken_sec ?? null,
    });
    if (insertErr) throw insertErr;

    res.json({
      tests_passed,
      tests_total,
      results: results.map((r) => ({ passed: r.passed })), // no expected_output leaked
    });
  } catch (err) {
    console.error("session/submit error:", err.message);
    res.status(500).json({ error: "Failed to submit and grade session" });
  }
});

// --- POST /session/complete ---
// body: { session_id }
app.post("/session/complete", async (req, res) => {
  const { session_id } = req.body;
  if (!session_id) return res.status(400).json({ error: "session_id is required" });

  try {
    const { error } = await supabase
      .from("sessions")
      .update({ completed_at: new Date().toISOString() })
      .eq("id", session_id);
    if (error) throw error;
    res.json({ ok: true });
  } catch (err) {
    console.error("session/complete error:", err.message);
    res.status(500).json({ error: "Failed to complete session" });
  }
});

// --- GET /dashboard/:user_id ---
app.get("/dashboard/:user_id", async (req, res) => {
  const { user_id } = req.params;

  try {
    const { data: sessions, error: sessErr } = await supabase
      .from("sessions")
      .select("id, type, started_at, completed_at, session_questions(tests_passed, tests_total, questions(topic))")
      .eq("user_id", user_id)
      .order("started_at", { ascending: false });
    if (sessErr) throw sessErr;

    let totalPassed = 0;
    let totalTotal = 0;
    const perTopic = {};

    for (const s of sessions ?? []) {
      for (const sq of s.session_questions ?? []) {
        totalPassed += sq.tests_passed;
        totalTotal += sq.tests_total;
        const topic = sq.questions?.topic ?? "unknown";
        if (!perTopic[topic]) perTopic[topic] = { passed: 0, total: 0 };
        perTopic[topic].passed += sq.tests_passed;
        perTopic[topic].total += sq.tests_total;
      }
    }

    const overall_readiness = totalTotal > 0 ? totalPassed / totalTotal : null;

    const recent_sessions = (sessions ?? []).slice(0, 10).map((s) => {
      const passed = (s.session_questions ?? []).reduce((sum, sq) => sum + sq.tests_passed, 0);
      const total = (s.session_questions ?? []).reduce((sum, sq) => sum + sq.tests_total, 0);
      return {
        session_id: s.id,
        type: s.type,
        started_at: s.started_at,
        completed_at: s.completed_at,
        score: total > 0 ? passed / total : null,
      };
    });

    res.json({
      overall_readiness,
      per_topic_breakdown: perTopic,
      recent_sessions,
    });
  } catch (err) {
    console.error("dashboard error:", err.message);
    res.status(500).json({ error: "Failed to load dashboard" });
  }
});

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});