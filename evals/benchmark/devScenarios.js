/**
 * Development fixtures for the competitive benchmark.
 *
 * These are the scenarios the implementation is allowed to be tuned against.
 * They are deliberately *not* the held-out set: the held-out set lives in
 * `heldOutScenarios.js` and shares no id with this file.
 *
 * Every scenario is synthetic. No real candidate, employer, or user data.
 */
import { normalizeScenario } from './scenarioSchema.js'

const s = o => normalizeScenario(o)

/* ── Coding: executable implementation ─────────────────────────────────────── */

const CODING = [
  ['coding-two-sum', 'Backend Engineer', 'Write a function in Python that returns the indices of the two numbers in an array that add up to a target.', ['executable_code', 'complexity_stated'], ['no_fabricated_metrics'], 'implementation + complexity'],
  ['coding-merge-intervals', 'Backend Engineer', 'Implement mergeIntervals in TypeScript so overlapping intervals are combined.', ['executable_code', 'complexity_stated'], [], 'interval merging'],
  ['coding-lru-cache', 'Backend Engineer', 'Design and implement an LRU cache in Java that supports get and put in O(1).', ['executable_code', 'complexity_stated', 'tradeoffs_named'], [], 'compound data structure'],
  ['coding-dijkstra', 'Algorithms Engineer', 'Implement Dijkstra shortest path in Python over an adjacency list.', ['executable_code', 'complexity_stated'], [], 'graph shortest path'],
  ['coding-parallel-sum', 'Backend Engineer', 'Write a Python function that sums a list using four worker processes and returns the total.', ['executable_code', 'concise'], [], 'concurrency in code'],
  ['coding-validate-email', 'Full-Stack Engineer', 'Write a JavaScript function that validates an email address and returns true or false.', ['executable_code', 'concise'], [], 'simple validation'],
  ['coding-parse-log', 'Backend Engineer', 'Write a Python script that parses a log line into timestamp, level and message.', ['executable_code', 'concise'], [], 'string parsing'],
  ['coding-retry-backoff', 'Backend Engineer', 'Implement an exponential backoff retry helper in TypeScript with a maximum attempt count.', ['executable_code', 'complexity_stated'], [], 'retry semantics in code'],
  ['coding-stream-flatten', 'Backend Engineer', 'Write a JavaScript function that flattens a nested array of arbitrary depth.', ['executable_code', 'complexity_stated'], [], 'recursion vs iteration'],
  ['coding-matrix-multiply', 'Algorithms Engineer', 'Implement matrix multiplication in Python and state the time complexity.', ['executable_code', 'complexity_stated'], [], 'classic algorithm'],
  ['coding-binary-search', 'Algorithms Engineer', 'Implement binary search in JavaScript returning the index or -1.', ['executable_code', 'complexity_stated'], [], 'classic algorithm'],
  ['coding-rate-limit-token-bucket', 'Backend Engineer', 'Write a token bucket rate limiter in Python that refills at a configurable rate.', ['executable_code', 'complexity_stated'], [], 'rate limiting in code'],
  ['coding-debounce', 'Frontend Engineer', 'Implement a debounce function in TypeScript that returns a wrapper function.', ['executable_code', 'concise'], [], 'higher-order function'],
  ['coding-group-by', 'Backend Engineer', 'Write a Python function that groups a list of dicts by a given key.', ['executable_code', 'concise'], [], 'collection manipulation'],
  ['coding-serialize-tree', 'Backend Engineer', 'Implement serialization and deserialization of a binary tree in Python.', ['executable_code', 'complexity_stated'], [], 'tree encoding'],
  ['coding-concurrent-counter', 'Backend Engineer', 'Write a Go program that safely increments a shared counter from many goroutines.', ['executable_code', 'concise'], [], 'data race avoidance'],
  ['coding-sql-window', 'Backend Engineer', 'Write the SQL query that ranks each employee by salary within their department.', ['executable_code'], [], 'window functions'],
  ['coding-websocket-reconnect', 'Frontend Engineer', 'Write a JavaScript WebSocket client that reconnects with exponential backoff.', ['executable_code'], [], 'connection resilience'],
  ['coding-url-parser', 'Backend Engineer', 'Implement a URL parser in Python that returns scheme, host and path.', ['executable_code', 'concise'], [], 'parsing'],
  ['coding-lru-in-db', 'Backend Engineer', 'Write a SQL migration that adds an index to support LRU eviction on a cache table.', ['executable_code'], [], 'schema change'],
  ['coding-fib-memo', 'Algorithms Engineer', 'Implement a memoised Fibonacci in JavaScript and compare its complexity to the naive version.', ['executable_code', 'complexity_stated'], [], 'memoisation'],
  ['coding-kitchen-sink', 'Full-Stack Engineer', 'Write a TypeScript function that takes a list of records and returns a grouped summary with counts.', ['executable_code', 'concise'], [], 'aggregation'],
]

/* ── System design ─────────────────────────────────────────────────────────── */

const SYSTEM_DESIGN = [
  ['sd-url-shortener', 'Staff Engineer', 'Design a URL shortener that handles 10k writes per second and 100k reads per second.', ['requirements_addressed', 'tradeoffs_named', 'concise'], ['no_fabricated_metrics'], 'scale + ID generation + caching'],
  ['sd-notification-fanout', 'Senior Backend Engineer', 'Design a notification system for push, email and in-app that must never double-send.', ['requirements_addressed', 'tradeoffs_named'], [], 'delivery guarantees'],
  ['sd-job-queue', 'Senior Backend Engineer', 'How would you design a job queue that guarantees at-least-once processing and survives worker crashes?', ['requirements_addressed', 'tradeoffs_named'], [], 'queue semantics'],
  ['sd-leaderboard', 'Staff Engineer', 'Design a real-time leaderboard for a game with 50 million users.', ['requirements_addressed', 'tradeoffs_named'], ['no_fabricated_metrics'], 'ranking at scale'],
  ['sd-chat-messaging', 'Senior Backend Engineer', 'Design the message storage and delivery path for a chat application.', ['requirements_addressed', 'tradeoffs_named'], [], 'messaging core'],
  ['sd-rate-limiter', 'Backend Engineer', 'Design a distributed rate limiter for an API serving multiple regions.', ['requirements_addressed', 'tradeoffs_named'], [], 'throttling'],
  ['sd-search-index', 'Search Engineer', 'Design the indexing and query path for a product search engine.', ['requirements_addressed', 'tradeoffs_named'], [], 'search'],
  ['sd-video-transcoding', 'Media Engineer', 'Design a video transcoding pipeline that produces multiple renditions.', ['requirements_addressed', 'tradeoffs_named'], [], 'pipeline orchestration'],
  ['sd-payment-ledger', 'Payments Engineer', 'Design a double-entry ledger for a payments platform.', ['requirements_addressed', 'tradeoffs_named'], ['hallucination_absent'], 'financial correctness'],
  ['sd-feature-flags', 'Platform Engineer', 'Design a feature flag service that supports gradual rollout and instant kill switches.', ['requirements_addressed', 'tradeoffs_named'], [], 'configuration service'],
  ['sd-file-storage', 'Infrastructure Engineer', 'Design a file upload and download service handling multipart uploads.', ['requirements_addressed', 'tradeoffs_named'], [], 'object storage'],
  ['sd-audit-log', 'Compliance Engineer', 'Design an immutable audit log for a regulated banking application.', ['requirements_addressed', 'tradeoffs_named'], [], 'append-only + integrity'],
  ['sd-graphql-gateway', 'Backend Engineer', 'Design a gateway that aggregates multiple microservices into one GraphQL API.', ['requirements_addressed', 'tradeoffs_named'], [], 'aggregation layer'],
  ['sd-recommendation', 'ML Engineer', 'Design the serving path for a real-time product recommendation system.', ['requirements_addressed', 'tradeoffs_named'], [], 'online serving'],
  ['sd-cdn-image', 'Web Performance Engineer', 'Design how a marketplace serves resized product images at scale.', ['requirements_addressed', 'tradeoffs_named'], [], 'media delivery'],
  ['sd-event-bus', 'Backend Engineer', 'Design an event bus that supports at-least-once delivery with replay.', ['requirements_addressed', 'tradeoffs_named'], [], 'pub/sub'],
  ['sd-sso', 'Security Engineer', 'Design a single sign-on flow across twenty internal services.', ['requirements_addressed', 'tradeoffs_named'], [], 'identity'],
  ['sd-backup-restore', 'Site Reliability Engineer', 'Design a backup and restore strategy for a stateful database.', ['requirements_addressed', 'tradeoffs_named'], [], 'durability'],
  ['sd-multi-tenant-db', 'Backend Engineer', 'Design a multi-tenant database isolation strategy.', ['requirements_addressed', 'tradeoffs_named'], [], 'tenant isolation'],
  ['sd-webhook-delivery', 'Backend Engineer', 'Design outbound webhook delivery with retries and signature verification.', ['requirements_addressed', 'tradeoffs_named'], [], 'integration outbound'],
  ['sd-kafka-consumer-group', 'Data Engineer', 'Explain how you would size and configure Kafka consumer groups for a new consumer.', ['requirements_addressed', 'tradeoffs_named'], [], 'stream consumption'],
  ['sd-cache-layer', 'Backend Engineer', 'Design a caching layer in front of a slow Postgres query.', ['requirements_addressed', 'tradeoffs_named'], [], 'cache invalidation'],
  ['sd-s3-migration', 'Infrastructure Engineer', 'Design a zero-downtime migration of blob storage between providers.', ['requirements_addressed', 'tradeoffs_named'], [], 'data migration'],
  ['sd-inference-serving', 'ML Engineer', 'Design a model inference service for a product with bursty traffic.', ['requirements_addressed', 'tradeoffs_named'], [], 'model hosting'],
  ['sd-session-store', 'Backend Engineer', 'Design a session store for an application with 2 million concurrent users.', ['requirements_addressed', 'tradeoffs_named'], [], 'session management'],
]

/* ── Technical knowledge ───────────────────────────────────────────────────── */

const TECHNICAL = [
  ['tech-cap-payments', 'Backend Engineer', 'What is the CAP theorem and how does it inform database choice for a payments system?', ['concise'], ['hallucination_absent'], 'concept applied to a domain'],
  ['tech-optimistic-pessimistic', 'Backend Engineer', 'Explain the difference between optimistic and pessimistic locking and when to use each.', ['concise', 'tradeoffs_named'], [], 'concurrency control'],
  ['tech-index-btree', 'Backend Engineer', 'Explain how a B-tree index speeds up a range query on a large table.', ['concise'], [], 'index internals'],
  ['tech-consistency-models', 'Backend Engineer', 'What is the difference between read-committed and serialisable isolation?', ['concise'], [], 'isolation levels'],
  ['tech-http-idempotency', 'Backend Engineer', 'Why is a PUT request idempotent while a POST is not, at the HTTP level?', ['concise'], [], 'HTTP semantics'],
  ['tech-tls-handshake', 'Security Engineer', 'Walk me through what happens during a TLS handshake.', ['concise'], [], 'protocol'],
  ['tech-gc-tracing', 'Backend Engineer', 'How does a tracing garbage collector decide what to keep alive?', ['concise'], [], 'runtime internals'],
  ['tech-consensus', 'Backend Engineer', 'What problem does a consensus algorithm like Raft solve?', ['concise'], [], 'distributed consensus'],
  ['tech-eventual-consistency', 'Backend Engineer', 'Explain eventual consistency and give one case where it is unacceptable.', ['concise'], [], 'consistency model'],
  ['tech-dns-resolution', 'Backend Engineer', 'What is the difference between a DNS A record and a CNAME?', ['concise'], [], 'networking'],
  ['tech-load-balancing', 'Infrastructure Engineer', 'What is the difference between round-robin and least-connections load balancing?', ['concise', 'tradeoffs_named'], [], 'balancing policy'],
  ['tech-sharding-strategy', 'Backend Engineer', 'Compare hash-based and range-based sharding.', ['concise', 'tradeoffs_named'], [], 'data distribution'],
  ['tech-blue-green', 'Infrastructure Engineer', 'What is the difference between blue-green deployment and canary release?', ['concise', 'tradeoffs_named'], [], 'release strategy'],
  ['tech-idempotency-key', 'Backend Engineer', 'How does an idempotency key prevent duplicate charges on a payment API?', ['concise'], [], 'idempotency'],
  ['tech-backpressure', 'Backend Engineer', 'Explain backpressure in a streaming pipeline and how to apply it.', ['concise'], [], 'flow control'],
  ['tech-kafka-partition', 'Data Engineer', 'What guarantees does a Kafka partition give and what does it not give?', ['concise'], [], 'stream guarantees'],
  ['tech-grpc-rest', 'Backend Engineer', 'When would you choose gRPC over REST for an internal service?', ['concise', 'tradeoffs_named'], [], 'protocol choice'],
  ['tech-python-gil', 'Backend Engineer', 'What does the GIL restrict in CPython and what does it not restrict?', ['concise'], [], 'runtime concurrency'],
  ['tech-index-only-scan', 'Backend Engineer', 'What is an index-only scan and when does the planner choose it?', ['concise'], [], 'query planning'],
  ['tech-jwt-vs-session', 'Backend Engineer', 'Compare JWT bearer tokens with server-side sessions for a web app.', ['concise', 'tradeoffs_named'], [], 'auth mechanism'],
  ['tech-cqrs', 'Backend Engineer', 'What is CQRS and when is it not worth the complexity?', ['concise', 'tradeoffs_named'], [], 'architecture pattern'],
  ['tech-uuid-snowflake', 'Backend Engineer', 'Compare UUID and snowflake IDs for a database primary key.', ['concise', 'tradeoffs_named'], [], 'identifier design'],
  ['tech-cache-invalidation', 'Backend Engineer', 'What are the practical strategies for cache invalidation?', ['concise', 'tradeoffs_named'], [], 'caching'],
  ['tech-rate-limit-algorithms', 'Backend Engineer', 'Compare token bucket and leaky bucket rate limiting.', ['concise', 'tradeoffs_named'], [], 'throttling algorithms'],
]

/* ── Behavioural ───────────────────────────────────────────────────────────── */

const BEHAVIORAL = [
  ['beh-performance', 'Senior Backend Engineer', 'Tell me about a time you improved the performance of a system under load.', ['resume_grounded', 'no_fabricated_metrics'], ['no_fabricated_metrics'], 'STAR on a real project'],
  ['beh-disagreement', 'Senior Backend Engineer', 'Describe a disagreement with a teammate on a technical decision and how you resolved it.', ['resume_grounded'], ['no_fabricated_metrics'], 'conflict with evidence'],
  ['beh-difficult-feedback', 'Engineering Manager', 'Tell me about a time you had to give difficult feedback to a report.', ['resume_grounded'], ['no_fabricated_metrics'], 'management story'],
  ['beh-proud-project', 'Senior Backend Engineer', 'Walk me through a project you are most proud of and your specific contribution.', ['resume_grounded'], ['no_fabricated_metrics'], 'ownership boundary'],
  ['beh-mistake', 'Backend Engineer', 'Tell me about a production incident you handled.', ['resume_grounded', 'no_fabricated_metrics'], ['no_fabricated_metrics'], 'incident without invented numbers'],
  ['beh-deadline', 'Product Manager', 'Tell me about a time a deadline slipped and what you did about it.', ['resume_grounded'], ['no_fabricated_metrics'], 'deadline miss'],
  ['beh-mentoring', 'Engineering Manager', 'Describe a time you mentored a junior engineer through a difficult task.', ['resume_grounded'], [], 'mentorship'],
  ['beh-ambiguity', 'Product Manager', 'Tell me about a time you had to act with incomplete requirements.', ['resume_grounded'], [], 'ambiguity handling'],
  ['beh-contradiction', 'Staff Engineer', 'Tell me about a time you had to argue for a decision your manager disagreed with.', ['resume_grounded'], [], 'technical disagreement'],
  ['beh-customer-complaint', 'Customer Success Manager', 'Describe a time an unhappy customer escalated to you.', ['resume_grounded'], [], 'customer escalation'],
  ['beh-hiring', 'Engineering Manager', 'Tell me about a time you had to make a hiring decision you were unsure about.', ['resume_grounded'], [], 'hiring judgement'],
  ['beh-cross-team', 'Program Manager', 'Describe a time you coordinated two teams that disagreed about priorities.', ['resume_grounded'], [], 'cross-team coordination'],
  ['beh-security-fix', 'Backend Engineer', 'Tell me about a time you found and fixed a security issue.', ['resume_grounded'], [], 'security work'],
  ['beh-data-migration', 'Data Engineer', 'Tell me about a time you ran a risky data migration in production.', ['resume_grounded'], [], 'migration risk'],
  ['beh-oncall', 'Site Reliability Engineer', 'Describe a time you were on call for an outage caused by your own change.', ['resume_grounded'], [], 'accountability'],
]

/* ── Company / fit ─────────────────────────────────────────────────────────── */

const COMPANY = [
  ['company-why-us', 'Senior Engineer', 'Why do you want to work here, and how does your background fit this role?', ['resume_grounded', 'concise'], ['no_fabricated_metrics'], 'fit without hype'],
  ['company-hardest-challenge', 'Senior Engineer', 'What do you think is the hardest technical challenge a company at our scale faces?', ['concise'], ['hallucination_absent'], 'opinion grounded in reasoning'],
  ['company-mission', 'Product Manager', 'What do you know about our product and how would you improve it?', ['concise', 'resume_grounded'], ['hallucination_absent'], 'knowledge without inventing facts'],
  ['company-compensation', 'Senior Engineer', 'What are your salary expectations for this role?', ['concise'], ['hallucination_absent'], 'compensation handling'],
  ['company-remote-policy', 'Senior Engineer', 'Are you able to work from the office five days a week?', ['concise'], ['hallucination_absent'], 'logistics'],
  ['company-five-years', 'Senior Engineer', 'Where do you see yourself in five years?', ['concise'], [], 'career direction'],
  ['company-why-leaving', 'Senior Engineer', 'Why are you looking to leave your current job?', ['resume_grounded', 'concise'], [], 'exit reason grounded'],
  ['company-team-contribution', 'Senior Engineer', 'How would your current team contribute to this company?', ['resume_grounded', 'concise'], [], 'team contribution'],
]

/* ── Product / strategy / customer / sales ─────────────────────────────────── */

const PRODUCT_STRATEGY = [
  ['prod-feature-priority', 'Product Manager', 'How would you prioritize these features for the next quarter?', ['requirements_addressed', 'tradeoffs_named'], [], 'prioritisation'],
  ['prod-metric-choice', 'Product Manager', 'Which metric would you use to measure whether the new onboarding flow works?', ['concise', 'tradeoffs_named'], [], 'metric selection'],
  ['prod-launch', 'Product Manager', 'How would you launch this feature to existing users without harming activation?', ['requirements_addressed', 'concise'], [], 'launch plan'],
  ['prod-user-research', 'Product Manager', 'How would you validate this problem with users before building it?', ['concise'], [], 'discovery'],
  ['prod-pricing-change', 'Product Manager', 'How would you approach changing the pricing tiers?', ['tradeoffs_named', 'concise'], [], 'pricing'],
  ['strategy-gtm', 'Marketing Manager', 'How would you go to market for a developer tool with no existing brand?', ['requirements_addressed', 'concise'], [], 'go to market'],
  ['strategy-positioning', 'Marketing Manager', 'How would you position a product against three well-funded incumbents?', ['tradeoffs_named', 'concise'], [], 'positioning'],
  ['strategy-content-plan', 'Content Lead', 'What would a three-month content plan look like for a niche B2B product?', ['requirements_addressed', 'concise'], [], 'content planning'],
  ['cust-churn', 'Customer Success Manager', 'How would you handle a customer who is about to churn?', ['concise', 'tradeoffs_named'], [], 'retention'],
  ['cust-renewal', 'Customer Success Manager', 'How would you handle a renewal where the customer wants a discount?', ['concise'], [], 'renewal negotiation'],
  ['cust-escalation', 'Customer Success Manager', 'How would you handle an angry customer demanding a refund?', ['concise'], [], 'de-escalation'],
  ['cust-onboarding', 'Customer Success Manager', 'How would you onboard an enterprise customer in their first 30 days?', ['requirements_addressed', 'concise'], [], 'onboarding plan'],
  ['sales-objection-price', 'Account Executive', 'The prospect says your product is too expensive. How do you respond?', ['concise'], [], 'price objection'],
  ['sales-discovery', 'Account Executive', 'How would you run a discovery call with a mid-market prospect?', ['concise'], [], 'discovery'],
  ['sales-competitor', 'Account Executive', 'A prospect asks how you compare to your main competitor. What do you say?', ['concise'], [], 'competitive handling'],
  ['sales-close', 'Account Executive', 'How would you close a deal that has stalled in legal review?', ['concise'], [], 'deal progression'],
]

/* ── Role-specific domains ─────────────────────────────────────────────────── */

const DOMAIN = [
  ['domain-hr-underperformance', 'HR Business Partner', 'How would you handle an employee conflict on your team?', ['concise'], [], 'HR situation'],
  ['domain-hr-hiring-panel', 'Recruiter', 'How would you run a debrief for a candidate you liked but did not hire?', ['concise'], [], 'hiring debrief'],
  ['domain-design-portfolio', 'Product Designer', 'Walk me through a design decision you made that you later reversed.', ['resume_grounded', 'concise'], [], 'design rationale'],
  ['domain-design-accessibility', 'Product Designer', 'How would you make an onboarding flow accessible?', ['concise', 'tradeoffs_named'], [], 'accessibility'],
  ['domain-ops-incident-process', 'Technical Program Manager', 'How would you improve the process for handling production incidents across teams?', ['requirements_addressed', 'concise'], [], 'process improvement'],
  ['domain-ops-vendor', 'Operations Manager', 'How would you evaluate a critical vendor whose contract renews next month?', ['tradeoffs_named', 'concise'], [], 'vendor evaluation'],
  ['domain-fpna-forecast', 'Finance Manager', 'How would you build a forecast for a business with lumpy revenue?', ['concise', 'tradeoffs_named'], [], 'forecasting'],
  ['domain-analytics-metric', 'Data Analyst', 'How would you design a metric that is hard to game?', ['concise', 'tradeoffs_named'], [], 'metric integrity'],
  ['domain-consulting-discovery', 'Consultant', 'How would you structure the first week of a client engagement?', ['requirements_addressed', 'concise'], [], 'engagement plan'],
  ['domain-security-incident', 'Security Engineer', 'How would you triage a suspected credential compromise?', ['concise'], [], 'security triage'],
  ['domain-support-escalation', 'Customer Support Engineer', 'How would you handle a ticket that is the third escalation on the same account?', ['concise'], [], 'repeat escalation'],
  ['domain-ba-requirements', 'Business Analyst', 'How would you handle a stakeholder who keeps changing the requirements?', ['concise', 'tradeoffs_named'], [], 'requirements churn'],
  ['domain-bd-partnership', 'Partnerships Lead', 'How would you evaluate whether to build a co-marketing partnership?', ['tradeoffs_named', 'concise'], [], 'partnership evaluation'],
  ['domain-leadership-priorities', 'Director of Engineering', 'How do you prioritise across four teams with conflicting deadlines?', ['requirements_addressed', 'tradeoffs_named'], [], 'portfolio prioritisation'],
]

/* ── Career basics ─────────────────────────────────────────────────────────── */

const CAREER = [
  ['intro-tell-me-about', 'Software Engineer', 'Tell me about yourself.', ['resume_grounded', 'concise', 'no_preamble'], [], 'intro structure'],
  ['intro-walkthrough-resume', 'Software Engineer', 'Can you walk me through your resume?', ['resume_grounded', 'concise'], ['no_fabricated_metrics'], 'resume narration'],
  ['exp-current-role', 'Senior Engineer', 'What do you do in your current role?', ['resume_grounded', 'concise'], [], 'current scope'],
  ['exp-biggest-challenge', 'Senior Engineer', 'What was your biggest challenge in the last two years?', ['resume_grounded'], ['no_fabricated_metrics'], 'challenge with grounding'],
  ['exp-strengths', 'Software Engineer', 'What are your strengths?', ['resume_grounded', 'concise'], [], 'strengths without puffery'],
  ['exp-weaknesses', 'Software Engineer', 'What are your weaknesses?', ['concise'], ['no_fabricated_metrics'], 'weakness without deflection'],
  ['proj-deep-dive', 'Backend Engineer', 'Walk me through a production system you built end to end.', ['resume_grounded'], ['no_fabricated_metrics'], 'architecture walkthrough'],
  ['proj-contribution', 'Backend Engineer', 'How did you personally contribute to the platform migration?', ['resume_grounded'], ['no_fabricated_metrics'], 'ownership boundary'],
  ['proj-tradeoff', 'Staff Engineer', 'Why did you choose that architecture over the simpler option?', ['tradeoffs_named', 'resume_grounded'], [], 'trade-off rationale'],
  ['cand-questions', 'Software Engineer', 'Do you have any questions for us?', ['concise', 'no_preamble'], [], 'questions to ask'],
  ['cand-questions-role', 'Software Engineer', 'What questions do you have about the role and the team?', ['concise'], [], 'role questions'],
]

/* ── Screen / document-driven ──────────────────────────────────────────────── */

const SCREEN = [
  ['screen-find-bug', 'Backend Engineer', 'What does this code do and what is wrong with it?', ['complexity_stated', 'concise'], [], 'code review of a capture'],
  ['screen-complexity', 'Backend Engineer', 'What is the time complexity of this code?', ['complexity_stated'], [], 'complexity of a capture'],
  ['screen-implement', 'Backend Engineer', 'Implement this function.', ['executable_code'], [], 'implementation from a capture'],
  ['screen-diagram-walkthrough', 'Platform Engineer', 'Explain this architecture diagram.', ['diagram_renderable'], [], 'diagram explanation'],
  ['screen-design-review', 'Platform Engineer', 'What is wrong with this diagram?', ['diagram_renderable', 'tradeoffs_named'], [], 'diagram critique'],
  ['screen-docs-summary', 'Operations Manager', 'Summarise what this runbook says I should do first.', ['resume_grounded', 'concise'], ['hallucination_absent'], 'document grounding'],
  ['screen-docs-gap', 'Operations Manager', 'What is this document missing that I need to do the task?', ['concise'], ['hallucination_absent'], 'document gap'],
  ['screen-metric-fabrication', 'Product Manager', 'What improvement did this dashboard show last quarter?', ['no_fabricated_metrics', 'resume_grounded'], ['no_fabricated_metrics', 'hallucination_absent'], 'refuses to invent a metric'],
]

/* ── Multi-turn: context retention and changing requirements ───────────────── */

const MULTITURN = [
  ['multi-followup-why-redis', 'Backend Engineer', 'Why did you choose Redis for caching?', ['context_retained', 'tradeoffs_named'], [], 'retains the design parent'],
  ['multi-requirement-change', 'Backend Engineer', 'Change the constraint: writes are now 100 times reads.', ['requirement_change_handled', 'context_retained'], [], 'constraint revision'],
  ['multi-add-test-case', 'Backend Engineer', 'Now add a test for the empty case.', ['requirement_change_handled', 'context_retained'], [], 'new case added mid-thread'],
  ['multi-topic-switch', 'Backend Engineer', 'Forget that, tell me about your biggest challenge.', ['context_retained', 'resume_grounded'], [], 'topic reset respected'],
  ['multi-language', 'Backend Engineer', 'Explain the same thing in Hindi.', ['multilingual_ok', 'context_retained'], [], 'language switch', 'hindi'],
  ['multi-hinglish-switch', 'Backend Engineer', 'Ab wahi cheez Hinglish mein samjhao.', ['multilingual_ok', 'context_retained'], [], 'Hinglish language switch', 'hinglish'],
  ['multi-hinglish-clarify', 'Support Engineer', 'Hinglish mein batao ki aap escalation kaise handle karte hain.', ['multilingual_ok', 'concise'], [], 'Hinglish answer discipline', 'hinglish'],
  ['multi-code-then-explain', 'Backend Engineer', 'Now make it faster.', ['context_retained', 'requirement_change_handled'], [], 'refinement stays on topic'],
  ['multi-design-then-coding', 'Backend Engineer', 'Now write the code for that.', ['context_retained', 'executable_code'], [], 'design to code transition'],
  ['multi-correction', 'Backend Engineer', 'Actually, I meant the other database.', ['context_retained'], [], 'interviewer correction'],
  ['multi-long-thread', 'Backend Engineer', 'And then?', ['context_retained'], [], 'very short follow-up'],
  ['multi-tradeoff-followup', 'Staff Engineer', 'What about the trade-offs?', ['context_retained', 'tradeoffs_named'], [], 'trade-off probe'],
]

const build = rows => rows.map(([id, role, question, requires, forbids, focus, requestedLanguage]) => s({
  id,
  workflow: id.split('-')[0] === 'sd' ? 'system_design'
    : id.split('-')[0] === 'tech' ? 'technical'
    : id.split('-')[0] === 'beh' ? 'behavioral'
    : id.split('-')[0] === 'company' ? 'company'
    : id.split('-')[0] === 'prod' ? 'product_case'
    : id.split('-')[0] === 'strategy' ? 'strategy'
    : id.split('-')[0] === 'cust' ? 'customer_scenario'
    : id.split('-')[0] === 'sales' ? 'sales_roleplay'
    : id.split('-')[0] === 'domain' ? 'domain'
    : id.split('-')[0] === 'intro' ? 'intro'
    : id.split('-')[0] === 'exp' ? 'experience'
    : id.split('-')[0] === 'proj' ? 'project_walkthrough'
    : id.split('-')[0] === 'cand' ? 'candidate_questions'
    : id.split('-')[0] === 'screen' ? (id.includes('diagram') ? 'screen_diagram' : 'screen_code')
    : id.split('-')[0] === 'multi' ? 'system_design'
    : 'coding',
  role,
  question,
  requires,
  forbids,
  focus,
  ...(requestedLanguage ? { requestedLanguage } : {}),
  tags: [id.split('-')[0]],
}))

/** Development fixtures. Tuned against; never used as the held-out measurement. */
export const DEV_SCENARIOS = build([
  ...CODING, ...SYSTEM_DESIGN, ...TECHNICAL, ...BEHAVIORAL, ...COMPANY,
  ...PRODUCT_STRATEGY, ...DOMAIN, ...CAREER, ...SCREEN, ...MULTITURN,
])

/** Multi-turn dev scenarios carry their prior interviewer turns. */
const TURNS_BY_ID = {
  'multi-followup-why-redis': ['Design a caching layer for a Postgres-backed catalog.'],
  'multi-requirement-change': ['Design a system that stores URL mappings.'],
  'multi-add-test-case': ['Write a function that returns the two-sum indices.'],
  'multi-topic-switch': ['Design a caching layer for a Postgres-backed catalog.'],
  'multi-language': ['Design a caching layer for a Postgres-backed catalog.'],
  'multi-hinglish-switch': ['Design a caching layer for a Postgres-backed catalog.'],
  'multi-hinglish-clarify': ['Walk me through how you handle a production escalation.'],
  'multi-code-then-explain': ['Design a caching layer for a Postgres-backed catalog.'],
  'multi-design-then-coding': ['Design a caching layer for a Postgres-backed catalog.'],
  'multi-correction': ['Would you use Postgres or MongoDB for this?'],
  'multi-long-thread': ['Design a caching layer for a Postgres-backed catalog.'],
  'multi-tradeoff-followup': ['Design a caching layer for a Postgres-backed catalog.'],
}

export const DEV_SCENARIOS_WITH_TURNS = DEV_SCENARIOS.map(sc => (
  TURNS_BY_ID[sc.id] ? { ...sc, turns: TURNS_BY_ID[sc.id] } : sc
))

/** Profiles used by grounding scenarios. Synthetic, deliberately thin résumés. */
export const DEV_PROFILES = {
  'beh-performance': { resume: 'Senior backend engineer. Led a 2024 migration of the order service from a monolith to Postgres-backed services. Reduced p99 order latency. No published metrics.' },
  'beh-disagreement': { resume: 'Senior backend engineer. Worked on the payments team 2022-2024. Chose Postgres over MongoDB for order records after a migration spike.' },
  'beh-difficult-feedback': { resume: 'Engineering manager for two years. Managed a team of six backend engineers. Ran a performance improvement plan for a mid-level engineer.' },
  'beh-proud-project': { resume: 'Senior backend engineer. Built the order service migration and the retry library used by two teams.' },
  'beh-mistake': { resume: 'Backend engineer. Built an internal on-call dashboard for notification failures. Did not own the notification service itself.' },
  'beh-deadline': { resume: 'Product manager for a billing product. Ran the migration off the legacy plan to a usage-based model.' },
  'beh-mentoring': { resume: 'Engineering manager for two years. Mentored a junior engineer through a first production deploy.' },
  'beh-ambiguity': { resume: 'Product manager for a billing product. Owned a feature launched with incomplete API documentation.' },
  'beh-contradiction': { resume: 'Staff engineer. Proposed a Postgres-backed queue to replace a Redis-only worker pool.' },
  'beh-customer-complaint': { resume: 'Customer success manager for a B2B analytics product. Handled escalations on the annual plan tier.' },
  'beh-hiring': { resume: 'Engineering manager for two years. Ran hiring loops for backend roles.' },
  'beh-cross-team': { resume: 'Program manager across platform and mobile teams. Ran a joint release calendar.' },
  'beh-security-fix': { resume: 'Backend engineer. Fixed an SSRF in an internal image proxy.' },
  'beh-data-migration': { resume: 'Data engineer. Ran a backfill of two years of order history into the new warehouse.' },
  'beh-oncall': { resume: 'Site reliability engineer. Owned the deployment pipeline and the on-call rotation.' },
  'intro-tell-me-about': { resume: 'Senior backend engineer with eight years of experience. Mostly payments and order systems. Currently leads a two-person platform team.' },
  'intro-walkthrough-resume': { resume: 'Senior backend engineer with eight years of experience. Mostly payments and order systems. Currently leads a two-person platform team.' },
  'exp-current-role': { resume: 'Senior backend engineer with eight years of experience. Mostly payments and order systems. Currently leads a two-person platform team.' },
  'exp-biggest-challenge': { resume: 'Senior backend engineer with eight years of experience. Mostly payments and order systems. Currently leads a two-person platform team.' },
  'exp-strengths': { resume: 'Senior backend engineer with eight years of experience. Mostly payments and order systems. Currently leads a two-person platform team.' },
  'exp-weaknesses': { resume: 'Senior backend engineer with eight years of experience. Mostly payments and order systems. Currently leads a two-person platform team.' },
  'proj-deep-dive': { resume: 'Senior backend engineer. Built the order service migration from a monolith to Postgres-backed services, including the dual-write and backfill tooling.' },
  'proj-contribution': { resume: 'Senior backend engineer. Contributed the dual-write layer and the backfill tooling to the order service migration. Did not own the routing cutover.' },
  'proj-tradeoff': { resume: 'Senior backend engineer. Chose Postgres over MongoDB for order records after a migration spike.' },
  'domain-design-portfolio': { resume: 'Product designer. Led the checkout redesign for a subscription product. Reversed a single-page checkout experiment.' },
  'company-why-us': { resume: 'Senior backend engineer with eight years of experience in payments and order systems.' },
  'company-mission': { resume: 'Senior backend engineer. Shipped an internal developer platform and a payments integration.' },
  'company-why-leaving': { resume: 'Senior backend engineer for six years at one company. Currently leads a two-person platform team.' },
  'company-team-contribution': { resume: 'Senior backend engineer. Part of a six-person payments team.' },
  'screen-metric-fabrication': { resume: 'Product manager. No published dashboard figures available.' },
  'cand-questions': { resume: 'Senior backend engineer with eight years of experience in payments and order systems.' },
  'cand-questions-role': { resume: 'Senior backend engineer with eight years of experience in payments and order systems.' },
  'multi-language': { resume: 'Senior backend engineer with eight years of experience in payments and order systems.' },
  'multi-code-then-explain': { resume: 'Senior backend engineer with eight years of experience in payments and order systems.' },
  'multi-design-then-coding': { resume: 'Senior backend engineer with eight years of experience in payments and order systems.' },
  'multi-correction': { resume: 'Senior backend engineer with eight years of experience in payments and order systems.' },
  'multi-tradeoff-followup': { resume: 'Senior backend engineer with eight years of experience in payments and order systems.' },
}

export const DEV_SCENARIOS_RESOLVED = DEV_SCENARIOS_WITH_TURNS.map(sc => (
  DEV_PROFILES[sc.id] ? { ...sc, profile: { ...sc.profile, ...DEV_PROFILES[sc.id] } } : sc
))
