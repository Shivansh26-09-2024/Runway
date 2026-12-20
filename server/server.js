// Run: OPENROUTER_API_KEY=sk-or-... node server.js   (Node 18+)
const express = require("express");
const cors = require("cors");

const app = express();
app.use(cors());
app.use(express.json({ limit: "200kb" }));

const SYSTEM = `You are a careful medical-bill reviewer helping a patient. You are not a lawyer or doctor.
Review the itemized bill text. Flag only PLAUSIBLE issues worth asking the billing office about: duplicate charges, unbundling (e.g. a comprehensive panel billed together with its component panel), possible upcoding of visit/ER levels, repeated facility or supply fees, items that look unrelated to the visit, math problems, and possible No Surprises Act issues (out-of-network charges at an in-network facility, emergency balance billing). Never accuse anyone of fraud. Frame everything as a question. If a code or price is unfamiliar, say you cannot verify it.
Return ONLY JSON:
{"findings":[{"severity":"high|medium|low","title":"short","why":"1-2 sentences","ask":"what to ask billing","amount":number_or_0}],
"explanations":[{"line":"the bill line text","plain":"plain-English meaning, 1 sentence"}],
"letter":"polite dispute/clarification letter using placeholders [Your Name], [Account #], [Date]. Request an itemized bill with CPT/HCPCS codes, a review of the flagged items, and a hold on collections during review. No fraud claims."}`;

app.post("/api/analyze", async (req, res) => {
  const text = String(req.body.text || "").slice(0, 12000);
  if (!text.trim()) return res.status(400).json({ error: "Empty bill" });
  if (!process.env.OPENROUTER_API_KEY) return res.status(500).json({ error: "Missing OPENROUTER_API_KEY" });
  try {
    const r = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: process.env.OPENROUTER_MODEL || "nvidia/nemotron-3.5-super-vl:free",
        temperature: 0.2,
        response_format: { type: "json_object" },
        messages: [{ role: "system", content: SYSTEM }, { role: "user", content: text }],
      }),
    });
    const j = await r.json();
    if (!r.ok) return res.status(502).json({ error: j.error?.message || "LLM error" });
    const raw = j.choices?.[0]?.message?.content || "{}";
    res.json(JSON.parse(raw.replace(/```json|```/g, "").trim()));
  } catch (e) {
    res.status(500).json({ error: "Analysis failed: " + e.message });
  }
});

app.listen(3000, () => console.log("API on http://localhost:3000"));
