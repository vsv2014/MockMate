// Approximate USD / 1M tokens for a session burn gauge (not an invoice).
// Provider tiers, regional processing, cached tokens and promotions vary; pricing
// here is intentionally conservative and MUST NOT be used for billing.
// Exported for src/cost.test.js, which pins each row against the provider's published list
// price. This table is a burn gauge, never an invoice: re-verify a row before changing it.
export const PRICING = [
  // OpenAI: 6.3 Astra undercuts 6 Astra ($8/$40 vs $10/$50); 6.2 Sol carries the
  // same $2/$10 list as 6.1 Sol. Order matters — the specific pattern must win.
  [/gpt-6\.3-astra/i, 8, 40], [/gpt-6-astra/i, 10, 50],
  [/gpt-6(?:\.\d+)?-sol/i, 2, 10], [/gpt-6-luna/i, 0.1, 0.5],
  // Claude: Fable 5.2 and Mythos 5.2 list at $8/$40 (5 and 5.1 were $10/$50);
  // Opus 5.5/5.6 list at $4/$20 (Opus 5 was $5/$25).
  [/claude-(?:fable|mythos)-5-(?:1|2)/i, 8, 40], [/claude-(?:fable|mythos)-5|fable/i, 10, 50],
  [/claude-opus-5-(?:5|6)/i, 4, 20], [/claude-opus-5|opus/i, 5, 25],
  // Current Claude generation at Anthropic list price (Haiku 5.5: prompts up to 100k tokens).
  [/claude-sonnet-5-[56]/i, 2, 10], [/claude-haiku-5-5/i, 0.1, 0.5],
  [/claude-sonnet-5/i, 3, 15], [/claude-haiku-4-5|haiku/i, 1, 5],
  // Gemini intro pricing expired 2026-12-31. Both sizes moved to $1.50/$7.50 per 1M
  // (input/output) on 2027-01-01; Gemini 3.5 Flash-Lite is unchanged at $0.30/$2.50.
  // https://ai.google.dev/gemini-api/docs/pricing (verified 2027-01-01)
  [/gemini-3\.(?:6|8)-flash/i, 1.5, 7.5],
  [/gemini-3\.5-flash-lite/i, 0.3, 2.5],
  [/gemini-4-neon/i, 3, 15], [/gemini-4-carbon/i, 4, 20],
  // Groq Developer-plan published rates, https://console.groq.com/docs/models
  [/gpt-oss-120b/i, 0.33, 0.71], [/gpt-oss-20b/i, 0.17, 0.36],
  [/qwen\/qwen3\.8-27b/i, 0.8, 4],
  [/zai-glm|groq|cerebras/i, 1, 3],
]
export function estimateCost(model = '', input = 0, output = 0) {
  const row = PRICING.find(([re]) => re.test(model)) || [null, 1, 3]
  return (input / 1e6) * row[1] + (output / 1e6) * row[2]
}
