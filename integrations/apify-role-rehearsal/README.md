# Role rehearsal starter (unpublished Actor candidate)

This zero-dependency Actor candidate accepts explicitly approved public role and job-description text. It selects a candidate-facing practice scenario from the canonical MockMate rehearsal bank, does not scrape or generate hiring claims, and does not receive a resume or candidate account. The output is a starter, not a full interview or AI assessment. Changed requirements and assessor notes are not returned.

From MockMate root, stage a minimal Actor project in a new directory:

```sh
node scripts/package-apify-role-rehearsal.mjs /tmp/mockmate-role-actor
```

The staged project can be exercised locally with `node scripts/apify-role-rehearsal.mjs INPUT.json OUTPUT.json`. On an authorized Apify runtime it reads INPUT and writes OUTPUT to the current run's default key-value store, then appends one matching result to that run's default dataset. The declared dataset fields are the MCP-discoverable result contract; a caller must wait for a successful Actor run, then use the returned dataset ID (or read OUTPUT from the run's key-value store). No extra stores are created, and an ambiguous append is not automatically retried. The staging command copies only the explicit Actor metadata and canonical runtime dependencies. Local mode does not contact Apify or make paid provider calls.

Local schema and transport fixture evidence do not establish hosted deployment, marketplace approval, data rights, pricing, demand or payout eligibility. Do not publish or activate any hosted execution without approval.

Reference: https://docs.apify.com/actors/development/actor-definition and https://docs.apify.com/api/v2/key-value-store-record-get.

MCP reference: https://docs.apify.com/mcp; dataset schema: https://docs.apify.com/storage/dataset-schema. Hosted tool discovery, run/result retrieval, permissions and publication need authorized acceptance; no installed MCP connection was exercised here.
