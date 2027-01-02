# AI keys & models

MockMate works two ways: bring your own keys (**BYOK**, the default), or use a hosted **Managed AI** deployment when one is configured. A key works only with the provider that issued it — you never need a key per model.

> [!NOTE]
> The public Windows preview is BYOK-only. Managed AI is available only in builds connected to a configured hosted backend.

## Where keys go

A key in the wrong place has no effect. Where a key belongs depends on how you run MockMate:

| You are… | Put keys here |
| --- | --- |
| Using the desktop app (BYOK) | **Settings → API keys** on your own device. Keys are encrypted at rest with OS secure storage and sent only to the provider that issued them. |
| Running from source (development) | An untracked project-root `.env` copied from [`.env.example`](../../.env.example). The dev server, local backend, and Electron all read it on launch. |
| Hosting Managed AI for others | Server-side environment variables only — the backend's `.env` plus your hosting provider's settings. End users never see these keys. |

## Which keys

One chat key is enough. Model choice follows each key's live catalog, so nothing needs reconfiguring when models rotate.

| Key (env var) | Provider | What it unlocks |
| --- | --- | --- |
| `OPENAI_API_KEY` | OpenAI | Fast, balanced, and maximum GPT tiers, subject to the key's access |
| `ANTHROPIC_API_KEY` | Anthropic | Claude fast, balanced, and maximum tiers |
| `GEMINI_API_KEY` | Google Gemini | Gemini fast and balanced tiers; free tier available |
| `GROQ_API_KEY` | Groq | GPT-OSS 120B |
| `CEREBRAS_API_KEY` | Cerebras | GPT-OSS 120B |
| `OPENROUTER_API_KEY` | OpenRouter | Multi-model gateway |
| `DEEPGRAM_API_KEY` | Deepgram | Live voice transcription — separate from chat keys |
| `LLM_API_KEY` + `LLM_BASE_URL` + `LLM_MODEL` | Any OpenAI-compatible endpoint | Your endpoint and model (server/development) |

> [!TIP]
> Cheapest end-to-end setup: one free Gemini key plus a Deepgram key covers Solo, Live, and screen-solve.

**BYOK is the default model** — your key, your provider bill, your contracts. The hosted managed tier exists for zero-setup convenience and must never be fed pooled free-tier keys. Rationale: [Managed SaaS vs BYOK](../MANAGED_VS_BYOK.md).

## How Automatic chooses a model

In **Live setup → More options** you can pin a specific provider/model, or leave it on **Automatic** (balanced depth):

- **Automatic** leads with the strongest balanced route your keys can serve, with fast tiers as automatic failover. Among routes with equal standing, the one with the best *measured* time-to-first-token wins.
- Provider rate-limit headers are tracked: a route reporting no quota headroom is skipped *before* it can fail, until its window resets.
- **Settings → API keys** shows the current fast and strong picks.
- If your key cannot access the newest model, Automatic uses the newest one it can serve. Retired models are dropped automatically.

### Answer depth and the budget saver

Depth trades speed for quality:

| Depth | Behaviour |
| --- | --- |
| Fast | Lowest-latency tiers; keeps answers quick |
| Balanced (default) | Strong routes for Live answers |
| Fullest | Maximum tiers — slowest and most expensive by design |

Free tiers cap tokens *per minute*, so long sessions step down instead of dying at the limit: after roughly 15 answers (or ~60k tokens), the in-app **budget saver** switches the rest of the session to the fast tier with concise answers — watch for the notice next to the token gauge. If every provider reports exhaustion, the server retries once with a smaller fast request before giving up.

> [!WARNING]
> If answers feel slow, removing a key you do not want tried — or pinning a provider — helps more than adding keys. Every added key joins the failover pool.

## Testing a new key

After saving a key, run its connection test in Settings. A passed blocking + streaming probe proves the key can serve its models and makes that route preferred.
