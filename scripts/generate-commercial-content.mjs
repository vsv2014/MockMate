import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const base = 'https://mock-mate-theta-nine.vercel.app'
const date = '2027-01-01'
const pages = [
  {
    file: 'guides/mock-interview-practice.html',
    title: 'How to Run a Mock Interview: A Practical Rehearsal Plan',
    description: 'A practical 30-minute mock interview plan with preparation, follow-up questions, and evidence-based review.',
    heading: 'Run a mock interview that gives you something to improve.',
    lede: 'A useful rehearsal is not a generic chat. Give yourself a role, a real answer to review, and a specific next action.',
    body: `<p class="lede">Use this plan with any interview format. If you want a structured starting point, MockMate’s free <a href="/skills.html">Agent Skills</a> and <a href="/demo.html">guided demo</a> are available now.</p>
      <section><h2>Before: choose one round and one goal</h2><p>Pick a specific round—behavioral, coding, system design, or another role round—and write down one weakness you want to practice. Bring the job description and a truthful resume excerpt if you have them. Do not invent experience to make the rehearsal look better.</p></section>
      <section><h2>During: practice the follow-up, not just the answer</h2><ol><li>State the problem and your assumptions.</li><li>Explain your approach in 60–90 seconds.</li><li>Answer a follow-up about a trade-off or failure mode.</li><li>Write down what you would change if the requirements changed.</li></ol><p>A follow-up is where vague answers become visible. Ask: “What happens if this component fails?” or “Why not the simpler option?”</p></section>
      <section><h2>After: review evidence, then choose one drill</h2><p>Save the transcript or write three notes: what was clear, what was unsupported, and what you will redo. A score is useful only when it points to a quoted part of your answer. MockMate’s design-rehearsal skill demonstrates this evidence-grounded pattern; it is not a hiring decision or a guarantee.</p></section>
      <section><h2>Try the free practice path</h2><p><a href="/demo.html">Open the zero-install guided demo</a> or <a href="/skills.html">install the free design-rehearsal skill</a>. The browser demo shows a published worked example; it does not score your typed answer.</p></section>`,
  },
  {
    file: 'guides/system-design-clarifying-questions.html',
    title: 'System Design Clarifying Questions: What to Ask Before Designing',
    description: 'Useful system design clarifying questions about scale, consistency, availability, failure modes, and constraints.',
    heading: 'Ask the questions that change the design.',
    lede: 'Clarifying questions are not a delay tactic. They expose the assumptions that determine whether your design works.',
    body: `<p class="lede">Before drawing boxes, turn the brief into a small set of testable constraints. You do not need to ask every question below; choose the ones that materially affect your answer.</p>
      <section><h2>Scope and usage</h2><ul><li>What is the primary read and write path?</li><li>What are the expected requests per second and data volume?</li><li>Which features are required for the first version?</li></ul></section>
      <section><h2>Correctness and consistency</h2><ul><li>Must two writes be atomic?</li><li>How stale can a read be?</li><li>What happens when two clients reserve the same resource?</li></ul></section>
      <section><h2>Availability and failure</h2><ul><li>Which failures are acceptable, and for how long?</li><li>What happens if a database, queue, or region is unavailable?</li><li>How will you recover without losing data?</li></ul></section>
      <section><h2>Constraints and review</h2><p>State any assumptions explicitly. When the interviewer changes a requirement, revise the affected invariant and test it. The free <a href="/skills.html">design-rehearsal skill</a> is a practice tool, not a certified interview score.</p><p><a href="/guides/mock-interview-practice.html">Continue to the mock interview plan →</a></p></section>`,
  },
  {
    file: 'guides/evidence-based-interview-feedback.html',
    title: 'Evidence-Based Interview Feedback: Quote the Answer, Name the Fix',
    description: 'Learn how to turn interview practice feedback into specific, evidence-based actions without invented scores.',
    heading: 'Feedback should point to your actual words.',
    lede: '“Be more concise” is vague. “Your answer says you use a list but does not explain atomic updates” gives you something to redo.',
    body: `<p class="lede">A reliable review separates what you said, what the answer implies, and what remains unknown. That makes feedback easier to act on and avoids invented performance claims.</p>
      <section><h2>Use a three-column review</h2><table><thead><tr><th>Evidence</th><th>Concern</th><th>Next action</th></tr></thead><tbody><tr><td>“I’ll check if the item is free.”</td><td>No atomic update or race handling is described.</td><td>Add an interval/transaction model and a concurrency test.</td></tr><tr><td>“I use a design pattern.”</td><td>The mechanism is not explained.</td><td>Name the mechanism and show where it is used.</td></tr></tbody></table></section>
      <section><h2>Do not treat a score as a verdict</h2><p>A rubric can organize feedback, but it cannot predict whether an employer will hire you. MockMate does not provide hiring guarantees. Use scores as prompts for a targeted redo, and ask a human coach or peer for context when available.</p></section>
      <section><h2>Practice with the free skill</h2><p>The <a href="/skills.html">standalone skills</a> run with your agent and your model. They do not send skill telemetry to MockMate. Review the <a href="/demo.html">worked example</a> first if you want to see the format.</p></section>`,
  },
  {
    file: 'roles/software-engineering-interview-preparation.html',
    title: 'Software Engineering Interview Preparation with MockMate',
    description: 'Build a software engineering interview kit, rehearse answers, and review evidence with MockMate’s free skills and desktop preview.',
    heading: 'Prepare for the engineering round you actually have.',
    lede: 'MockMate can help you organize role context and practice responses. It does not promise a job offer or replace the employer’s process.',
    body: `<p class="lede">Start with a truthful resume, a job description, and one round you want to improve. MockMate’s workspace keeps that context together; the free skills give you a no-account practice option.</p>
      <section><h2>Build your kit</h2><p>Add your resume, the job description, selected project notes, and the focus areas you want to practice. Keep source material you are authorized to use.</p></section>
      <section><h2>Choose a practice loop</h2><ul><li><a href="/guides/mock-interview-practice.html">Run a 30-minute mock interview</a></li><li><a href="/guides/system-design-clarifying-questions.html">Practice system design clarifications</a></li><li><a href="/guides/evidence-based-interview-feedback.html">Review feedback against your exact answer</a></li></ul></section>
      <section><h2>Availability, plainly</h2><p>The current public desktop installer is an unsigned Windows x64 BYOK preview. macOS and Linux are source-only. The free skills do not require the desktop app or an account. <a href="/download.html">See platform availability</a>.</p></section>
      <section><h2>Start free</h2><p><a href="/skills.html">Browse the nine skills</a> · <a href="/demo.html">Try the guided demo</a> · <a href="/pricing.html">Read pricing status</a></p></section>`,
  },
  {
    file: 'roles/product-management-interview-preparation.html',
    title: 'Product Management Interview Preparation with MockMate',
    description: 'Organize product interview context and practice structured responses with MockMate’s interview kits and free rehearsal skills.',
    heading: 'Give your product answers a clear structure.',
    lede: 'Use a product brief, your experience, and a specific goal to practice product sense, execution, and communication—without inventing a company question bank.',
    body: `<p class="lede">MockMate’s kits can hold the product context you choose to share. The standalone skills are general rehearsal tools; this page does not claim a proprietary product-management question bank.</p>
      <section><h2>A useful preparation loop</h2><ol><li>Write the user problem and the success metric.</li><li>State your assumptions and choose a prioritization framework.</li><li>Explain a trade-off and a measurement plan.</li><li>Review the follow-up: what would you change if the constraint changed?</li></ol></section>
      <section><h2>Keep the evidence honest</h2><p>Use your real experience and disclose assumptions. Practice feedback should quote your answer, not manufacture a hiring verdict. Read the <a href="/guides/evidence-based-interview-feedback.html">feedback guide</a>.</p></section>
      <section><h2>Start with what is available</h2><p><a href="/skills.html">Install a free skill</a> or <a href="/demo.html">walk through the design rehearsal demo</a>. Pricing and checkout status are on the <a href="/pricing.html">pricing page</a>.</p></section>`,
  },
  {
    file: 'compare/mockmate-vs-generic-ai-chat.html',
    title: 'MockMate vs Generic AI Chat for Interview Practice',
    description: 'Compare interview kits, rehearsal, evidence-based review, and BYOK options with a generic AI chat workspace.',
    heading: 'A practice workspace, not just another chat window.',
    lede: 'Generic AI can answer questions. MockMate is designed around a preparation kit, a practice loop, and review of what you actually said.',
    body: `<p class="lede">This is a feature comparison, not a claim that every generic chat is identical or that MockMate guarantees an outcome.</p>
      <table><thead><tr><th>Need</th><th>Generic AI chat</th><th>MockMate</th></tr></thead><tbody><tr><td>Role context</td><td>Usually pasted each time</td><td>Interview kits can keep context together</td></tr><tr><td>Practice loop</td><td>Depends on prompts</td><td>Solo practice and structured skills</td></tr><tr><td>Review</td><td>Depends on the conversation</td><td>Saved sessions and evidence-grounded review where supported</td></tr><tr><td>Credentials</td><td>Provider-dependent</td><td>BYOK option; hosted services are configuration-dependent</td></tr></tbody></table>
      <section><h2>What is free now?</h2><p>The nine standalone skills and guided demo are free. The Windows desktop preview uses your own provider keys and has the published unsigned-release limitations. Paid subscriptions and credit packs are not open offers; see <a href="/pricing.html">pricing</a>.</p></section>
      <section><h2>Choose the right tool</h2><p>For a quick answer, generic chat may be enough. For a repeatable rehearsal with review, start with the <a href="/demo.html">demo</a> or <a href="/skills.html">free skills</a>.</p></section>`,
  },
  {
    file: 'compare/ai-practice-vs-peer-practice.html',
    title: 'AI Mock Interviews vs Peer Practice: Which Format Fits?',
    description: 'A factual comparison of AI mock interviews and scheduled peer practice, with direct vendor sources and dates.',
    heading: 'AI practice and peer practice solve different problems.',
    lede: 'AI practice can be available immediately. Peer practice adds another person’s perspective and a scheduled shared session. Neither is a hiring guarantee.',
    body: `<p class="lede">Below is a dated, source-linked snapshot rather than a score or a universal recommendation. Vendor capabilities and prices can change; check the linked pages before making a decision.</p>
      <table><thead><tr><th>Format</th><th>What the source describes</th><th>Consideration</th></tr></thead><tbody><tr><td><a href="https://www.hellointerview.com/live" target="_blank" rel="noopener">Hello Interview Live Practice</a></td><td>AI-led system design practice with a shared whiteboard, follow-up flow, feedback report, and replay; the page shows interview-credit options.</td><td>Check current credit pricing, recording/privacy terms, and whether the format matches your round.</td></tr><tr><td><a href="https://www.aced.io/practice" target="_blank" rel="noopener">Aced Practice (formerly Exponent)</a></td><td>Scheduled peer matching, reciprocal interviewer/candidate roles, feedback, and an AI practice option; the page offers a free start.</td><td>Check matching availability, session length, membership terms, and current plan limits.</td></tr><tr><td><a href="/skills.html">MockMate free skills</a></td><td>Standalone rehearsal skills run with your agent and model; the guided demo shows a worked example.</td><td>No account or desktop app is required for the skills; review the skill’s model and privacy behavior.</td></tr></tbody></table>
      <section><h2>Sources checked</h2><p>Direct vendor pages fetched 2027-01-01: <a href="https://www.hellointerview.com/live">Hello Interview Live Practice</a> and <a href="https://www.aced.io/practice">Aced Practice</a>. These are vendor descriptions, not independent quality benchmarks.</p></section>
      <section><h2>Try a free rehearsal</h2><p><a href="/guides/mock-interview-practice.html">Read the mock interview plan</a> or <a href="/demo.html">open the guided demo</a>.</p></section>`,
  },
]

function esc(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}
function page(p) {
  const url = `${base}/${p.file}`
  const jsonLd = {
    '@context': 'https://schema.org', '@graph': [
      { '@type': 'WebPage', '@id': `${url}#webpage`, url, name: p.title, description: p.description, datePublished: date, dateModified: date, isPartOf: { '@id': `${base}/#website` } },
      { '@type': 'BreadcrumbList', itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'MockMate', item: `${base}/` },
        { '@type': 'ListItem', position: 2, name: p.file.startsWith('guides/') ? 'Guides' : p.file.startsWith('roles/') ? 'Roles' : 'Compare', item: `${base}/${p.file.startsWith('guides/') ? 'guides/' : p.file.startsWith('roles/') ? 'roles/' : 'compare/'}` },
        { '@type': 'ListItem', position: 3, name: p.title, item: url },
      ] },
    ],
  }
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(p.title)} — MockMate</title><meta name="description" content="${esc(p.description)}">
<link rel="canonical" href="${url}"><link rel="icon" href="/icon.png"><meta property="og:type" content="article"><meta property="og:title" content="${esc(p.title)}"><meta property="og:description" content="${esc(p.description)}"><meta property="og:url" content="${url}"><meta property="og:image" content="${base}/media/og-social.png">
<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>
<style>:root{--bg:#f4f0e9;--paper:#fff;--ink:#1c1a16;--muted:#6d685e;--border:rgba(28,26,22,.12);--accent:#0f766e;--soft:rgba(13,148,136,.1)}@media(prefers-color-scheme:dark){:root{--bg:#16130f;--paper:#211c16;--ink:#f5efe6;--muted:#aaa294;--border:rgba(255,255,255,.14);--accent:#5eead4;--soft:rgba(20,184,166,.14)}}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.7 system-ui,-apple-system,"Segoe UI",sans-serif}a{color:var(--accent);font-weight:650}nav{display:flex;gap:18px;align-items:center;padding:14px 24px;border-bottom:1px solid var(--border)}nav a{color:var(--ink);text-decoration:none;font-weight:750}nav .spacer{flex:1}nav .small{font-size:14px;color:var(--muted)}main{width:min(860px,100% - 40px);margin:auto;padding:46px 0 80px}.tag{display:inline-block;padding:5px 10px;border-radius:999px;background:var(--soft);color:var(--accent);font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase}h1{font-size:clamp(32px,5vw,50px);line-height:1.08;letter-spacing:-.04em;margin:16px 0}.lede{font-size:18px;color:var(--muted);max-width:760px}section{margin-top:30px;padding:24px;background:var(--paper);border:1px solid var(--border);border-radius:16px}h2{font-size:23px;line-height:1.25;margin:0 0 10px}p,li{color:var(--muted)}table{width:100%;border-collapse:collapse;margin-top:14px;font-size:14px}th,td{border-bottom:1px solid var(--border);padding:12px;text-align:left;vertical-align:top}th{color:var(--ink);font-size:12px;text-transform:uppercase;letter-spacing:.05em}.cta{display:flex;gap:12px;flex-wrap:wrap;margin-top:18px}.btn{display:inline-block;padding:11px 17px;border-radius:11px;background:var(--accent);color:#fff;text-decoration:none;font-weight:750}.btn.secondary{background:transparent;color:var(--accent);border:1px solid var(--border)}footer{border-top:1px solid var(--border);padding:26px 24px;text-align:center;color:var(--muted);font-size:13px}footer a{color:var(--accent)}@media(max-width:600px){th,td{padding:8px;font-size:13px}nav{gap:10px;padding:12px 16px}nav .small{display:none}}</style></head>
<body><nav><a href="/">MockMate</a><span class="spacer"></span><a class="small" href="/skills.html">Free skills</a><a class="small" href="/pricing.html">Pricing status</a><a class="small" href="/demo.html">Demo</a></nav><main><span class="tag">${p.file.startsWith('guides/') ? 'Practice guide' : p.file.startsWith('roles/') ? 'Role preparation' : 'Compare practice formats'}</span><h1>${esc(p.heading)}</h1><p class="lede">${esc(p.lede)}</p><div class="cta"><a class="btn" href="/skills.html">Start free with a skill</a><a class="btn secondary" href="/demo.html">See the guided demo</a></div>${p.body}<p style="margin-top:28px;font-size:13px"><a href="/">MockMate home</a> · <a href="/pricing.html">Pricing & availability</a> · <a href="/trust.html">Trust & responsible use</a></p></main><footer>MockMate · Practice tools, not hiring guarantees. Content checked ${date}. <a href="/product-release.json">Release metadata</a></footer></body></html>`
}

for (const p of pages) {
  const destination = path.join(root, 'public', p.file)
  fs.mkdirSync(path.dirname(destination), { recursive: true })
  fs.writeFileSync(destination, page(p))
}
console.log(`Generated ${pages.length} commercial content pages.`)
