import { useState } from "react";
import "./App.css";

const SAMPLE = `Memorial General Hospital - Itemized Statement
03/14/2026 99284 Emergency dept visit level 4 1,850.00
03/14/2026 71046 Chest X-ray 2 views 620.00
03/14/2026 71046 Chest X-ray 2 views 620.00
03/14/2026 36415 Venipuncture 85.00
03/14/2026 80053 Comprehensive metabolic panel 410.00
03/14/2026 80048 Basic metabolic panel 290.00
03/14/2026 J2270 Morphine injection 1 unit 340.00
03/14/2026 96372 Therapeutic injection 275.00
Total charges 4,690.00`;

const money = (n) => "$" + Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const AMT = /\$?\s?(\d{1,3}(?:,\d{3})+|\d+)\.\d{2}\s*$/;

// Strip obvious identifiers before anything leaves the browser. Not perfect: review the text yourself.
const redact = (t) =>
  t
    .replace(/^\s*(Patient( Name)?|Name|Guarantor|Address)\s*:.*$/gim, "[NAME]")
    .replace(/\b\d{3}-\d{2}-\d{4}\b/g, "[SSN]")
    .replace(/\b[\w.+-]+@[\w-]+\.[\w.]+\b/g, "[EMAIL]")
    .replace(/\(?\b\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b/g, "[PHONE]")
    .replace(/\b(DOB|Date of Birth)[:\s]*\S+/gi, "[DOB]")
    .replace(/\b(Member|Policy|Account|MRN|Patient)\s*(ID|#|No\.?)?[:\s]*[A-Z0-9-]{5,}\b/gi, "[ID]");

function parse(text) {
  const items = [];
  let stated = null;
  text.split("\n").forEach((raw) => {
    const line = raw.trim();
    const m = line.match(AMT);
    if (!m) return;
    const amount = parseFloat(m[0].replace(/[$,\s]/g, ""));
    if (/total|amount due|balance/i.test(line)) {
      stated = amount;
      return;
    }
    if (/payment|paid|adjust|insurance|discount|credit/i.test(line)) return;
    const date = (line.match(/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/) || [""])[0];
    const rest = line.replace(date, "").replace(m[0], "");
    const code = (rest.match(/\b[A-Z]?\d{4,5}\b/) || [""])[0];
    items.push({ date, code, desc: rest.replace(code, "").trim(), amount });
  });
  return { items, stated };
}

function localChecks({ items, stated }) {
  const out = [];
  const seen = {};
  items.forEach((i) => (seen[`${i.date}|${i.code}|${i.amount}`] ||= []).push(i));
  Object.values(seen).forEach((g) => {
    if (g.length > 1)
      out.push({
        severity: "high",
        title: `Possible duplicate: ${g[0].desc || g[0].code}`,
        why: `Same code, date and price appears ${g.length} times.`,
        ask: "Ask billing to confirm each was a separate service, or remove the repeats.",
        amount: g[0].amount * (g.length - 1),
        rule: true,
      });
  });
  const sum = items.reduce((a, i) => a + i.amount, 0);
  if (stated != null && Math.abs(sum - stated) > 0.005)
    out.push({
      severity: "high",
      title: "Line items don't match the total",
      why: `Items add up to ${money(sum)} but the statement total is ${money(stated)} (difference ${money(Math.abs(stated - sum))}).`,
      ask: "Ask for a corrected statement showing how the total was calculated.",
      amount: Math.max(stated - sum, 0),
      rule: true,
    });
  return { out, sum };
}

export default function App() {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [res, setRes] = useState(null);
  const [letter, setLetter] = useState("");

  const run = async () => {
    setErr("");
    setRes(null);
    const parsed = parse(text);
    if (!parsed.items.length) return setErr("No priced lines found. Each line needs an amount at the end, like 620.00.");
    const local = localChecks(parsed);
    setBusy(true);
    try {
      const r = await fetch(`${process.env.REACT_APP_API_URL || "https://runway-0069.onrender.com"}/api/analyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: redact(text) }),
      });
      const raw = await r.text();
      let j;
      try {
        j = JSON.parse(raw);
      } catch {
        throw new Error("API server returned a non-JSON response. Is the Render service awake and running `node server.js`? (Free tier can take ~60s to wake.)");
      }
      if (!r.ok) throw new Error(j.error || "Request failed");
      const ai = (j.findings || []).filter(
        (f) => !local.out.some((l) => l.title.split(":")[0] === f.title.split(":")[0] && /duplicate/i.test(f.title) && l.rule)
      );
      const findings = [...local.out, ...ai];
      setRes({ findings, explanations: j.explanations || [], sum: local.sum, stated: parsed.stated });
      setLetter(j.letter || "");
    } catch (e) {
      // AI failed: still show deterministic results
      setRes({ findings: local.out, explanations: [], sum: local.sum, stated: parsed.stated });
      setErr("AI analysis unavailable (" + e.message + "). Showing rule-based checks only.");
    }
    setBusy(false);
  };

  const questioned = res ? res.findings.filter((f) => f.severity !== "low").reduce((a, f) => a + (Number(f.amount) || 0), 0) : 0;

  return (
    <div className="app">
      <h1>BillCheck</h1>
      <p className="muted">Paste an itemized medical bill. Get red flags, plain-English line items, and a dispute letter.</p>

      <textarea rows="10" placeholder="Paste itemized bill text here (date, code, description, amount per line)" value={text} onChange={(e) => setText(e.target.value)} />
      <div className="row">
        <button onClick={run} disabled={busy || !text.trim()}>{busy ? "Analyzing…" : "Check my bill"}</button>
        <button className="ghost" onClick={() => setText(SAMPLE)}>Load sample</button>
      </div>
      <p className="muted small">Lines starting with Patient/Name/Guarantor/Address, plus SSNs, phones, emails, DOB and member IDs, are masked in your browser before analysis. Check the text yourself anyway.</p>
      {err && <div className="note warn">{err}</div>}

      {res && (
        <>
          <div className="stats">
            <div><b>{money(res.sum)}</b><span>line items</span></div>
            <div><b>{res.stated != null ? money(res.stated) : "n/a"}</b><span>stated total</span></div>
            <div><b>{money(questioned)}</b><span>worth questioning</span></div>
          </div>

          <h2>Findings ({res.findings.length})</h2>
          {!res.findings.length && <div className="note">Nothing obvious flagged. That does not mean the bill is right: ask for CPT codes and compare to your insurer's EOB.</div>}
          {res.findings.map((f, i) => (
            <div key={i} className={`card ${f.severity}`}>
              <b>{f.title}</b> <span className="badge">{f.severity}</span> {f.rule && <span className="badge">rule-checked</span>}
              <p>{f.why}</p>
              <p className="muted"><b>Ask:</b> {f.ask}</p>
            </div>
          ))}

          {res.explanations.length > 0 && (
            <details>
              <summary>What each line means</summary>
              {res.explanations.map((x, i) => (
                <p key={i}><b>{x.line}</b><br /><span className="muted">{x.plain}</span></p>
              ))}
            </details>
          )}

          {letter && (
            <>
              <h2>Draft letter</h2>
              <textarea rows="12" value={letter} onChange={(e) => setLetter(e.target.value)} />
              <button onClick={() => navigator.clipboard?.writeText(letter)}>Copy letter</button>
            </>
          )}
          <p className="muted small">Findings are questions to raise with the billing office, not accusations. AI cannot verify codes or prices. Not legal or medical advice.</p>
        </>
      )}
    </div>
  );
}
