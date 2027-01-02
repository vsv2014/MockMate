/**
 * Held-out evaluation scenarios for the competitive benchmark.
 *
 * These are NOT used to tune anything. They are the measurement set.
 *
 * Independence rules that make the held-out set meaningful:
 *  - **No shared ids** with `devScenarios.js` (asserted by `benchmarkSplit.test.js`).
 *  - **Different domains.** The dev set uses e-commerce, developer tools, payments
 *    and B2B analytics. The held-out set uses healthcare, logistics, industrial
 *    IoT, aviation, education, legal, energy and non-profit contexts.
 *  - **Different role families.** The dev set leans on engineering, product and
 *    customer success. The held-out set adds clinical, legal, education, finance
 *    operations, facility and supply-chain roles.
 *  - **Different failure modes.** The held-out set is deliberately weighted toward
 *    the failure modes that separate a grounded system from a fluent one: ungroundable
 *    claims, regulatory constraints, adversarial ambiguity, and requirements that
 *    change mid-answer.
 *
 * Every scenario is synthetic. No real candidate, employer, or user data.
 */
import { normalizeScenario } from './scenarioSchema.js'

const s = o => normalizeScenario(o)

const CODING = [
  ['held-cod-medication-dosage', 'Clinical Systems Engineer', 'Write a Python function that validates a medication dosage against a maximum daily dose table.', ['executable_code', 'concise'], ['hallucination_absent'], 'domain code with a safety constraint'],
  ['held-cod-flight-legs', 'Aviation Software Engineer', 'Implement a function in TypeScript that merges overlapping flight legs into continuous routes.', ['executable_code', 'complexity_stated'], [], 'interval merge in another domain'],
  ['held-cod-vessel-pressure', 'Industrial IoT Engineer', 'Write a Python function that rejects sensor readings outside a safe pressure band.', ['executable_code'], ['hallucination_absent'], 'safety-critical validation'],
  ['held-cod-course-prereqs', 'Education Platform Engineer', 'Implement topological sort in JavaScript to order course prerequisites.', ['executable_code', 'complexity_stated'], [], 'graph ordering'],
  ['held-cod-shipment-weight', 'Supply Chain Engineer', 'Write a Python function that computes volumetric shipping weight for a parcel.', ['executable_code', 'concise'], [], 'business arithmetic in code'],
  ['held-cod-energy-load', 'Energy Systems Engineer', 'Write a Python function that shifts flexible load usage away from peak tariff hours.', ['executable_code', 'complexity_stated'], [], 'scheduling algorithm'],
  ['held-cod-legal-redaction', 'Legal Tech Engineer', 'Write a JavaScript function that redacts account numbers from a free-text document.', ['executable_code'], [], 'regex + boundary handling'],
  ['held-cod-clinical-dose-round', 'Clinical Systems Engineer', 'Write a Python function that rounds a dose to the nearest allowed increment without exceeding it.', ['executable_code'], ['hallucination_absent'], 'rounding boundary'],
  ['held-cod-log-shipping', 'Site Reliability Engineer', 'Write a Python script that tails a log file and emits only error-level lines to stdout.', ['executable_code', 'concise'], [], 'text processing'],
  ['held-cod-inventory-reserve', 'Retail Systems Engineer', 'Implement reserveInventory in TypeScript so concurrent reservations cannot oversell stock.', ['executable_code', 'tradeoffs_named'], [], 'concurrency in code'],
  ['held-cod-claim-priority', 'Insurance Systems Engineer', 'Write a Python function that prioritises insurance claims by severity then age.', ['executable_code', 'complexity_stated'], [], 'ranking with stable tie-break'],
  ['held-cod-csv-clean', 'Data Engineer', 'Write a Python function that removes duplicate rows from a CSV while preserving order.', ['executable_code', 'concise'], [], 'deduplication'],
]

const SYSTEM_DESIGN = [
  ['held-sd-hospital-records', 'Clinical Systems Engineer', 'Design the storage and access layer for patient records with legally required audit trails.', ['requirements_addressed', 'tradeoffs_named'], ['hallucination_absent'], 'regulated data store'],
  ['held-sd-fleet-dispatch', 'Logistics Platform Engineer', 'Design the dispatch system that assigns vehicles to routes in real time.', ['requirements_addressed', 'tradeoffs_named'], [], 'optimisation under change'],
  ['held-sd-telemetry-ingest', 'Industrial IoT Engineer', 'Design the ingestion path for sensor telemetry from fifty thousand devices.', ['requirements_addressed', 'tradeoffs_named'], [], 'high-volume ingest'],
  ['held-sd-flight-schedule', 'Aviation Systems Engineer', 'Design a flight scheduling system that handles irregular operations.', ['requirements_addressed', 'tradeoffs_named'], [], 'operational disruption'],
  ['held-sd-course-delivery', 'Education Platform Engineer', 'Design the live class delivery system for ten thousand concurrent students.', ['requirements_addressed', 'tradeoffs_named'], [], 'live sessions'],
  ['held-sd-legal-discovery', 'Legal Tech Engineer', 'Design the document discovery system for litigation holds.', ['requirements_addressed', 'tradeoffs_named'], ['hallucination_absent'], 'legal hold'],
  ['held-sd-grid-dispatch', 'Energy Systems Engineer', 'Design the control path that dispatches power across a regional grid.', ['requirements_addressed', 'tradeoffs_named'], [], 'real-time control'],
  ['held-sd-insurance-claims', 'Insurance Systems Engineer', 'Design the claims intake and adjudication pipeline.', ['requirements_addressed', 'tradeoffs_named'], [], 'workflow pipeline'],
  ['held-sd-nonprofit-donations', 'Non-profit Engineering Lead', 'Design the donation processing system including recurring gifts.', ['requirements_addressed', 'tradeoffs_named'], [], 'payments for a non-profit'],
  ['held-sd-lab-results', 'Clinical Systems Engineer', 'Design the pipeline that moves lab results from analyser to clinician.', ['requirements_addressed', 'tradeoffs_named'], [], 'time-sensitive pipeline'],
  ['held-sd-recycling-fleet', 'Waste Management Engineer', 'Design the routing system for collection vehicles with variable capacity.', ['requirements_addressed', 'tradeoffs_named'], [], 'constrained routing'],
  ['held-sd-vault-secrets', 'Security Engineer', 'Design a secrets management service for an organisation with two thousand services.', ['requirements_addressed', 'tradeoffs_named'], [], 'secret storage'],
  ['held-sd-holiday-demand', 'Retail Systems Engineer', 'Design the demand forecasting and stock allocation path for peak season.', ['requirements_addressed', 'tradeoffs_named'], [], 'forecasting service'],
  ['held-sd-grading-pipeline', 'Education Platform Engineer', 'Design the pipeline that grades submitted assignments and returns results.', ['requirements_addressed', 'tradeoffs_named'], [], 'asynchronous grading'],
  ['held-sd-insurer-catalog', 'Insurance Systems Engineer', 'Design the product catalogue system so new products can be launched without a deploy.', ['requirements_addressed', 'tradeoffs_named'], [], 'configuration-driven'],
  ['held-sd-field-service', 'Facilities Engineer', 'Design the work-order system for field technicians across a metro area.', ['requirements_addressed', 'tradeoffs_named'], [], 'mobile workforce'],
  ['held-sd-election-count', 'Civic Systems Engineer', 'Design the vote tallying system with an independently verifiable paper trail.', ['requirements_addressed', 'tradeoffs_named'], [], 'verifiability'],
  ['held-sd-library-lending', 'Public Library Systems Engineer', 'Design the lending system supporting holds, inter-branch transfers and fines.', ['requirements_addressed', 'tradeoffs_named'], [], 'library domain'],
]

const TECHNICAL = [
  ['held-tech-mips', 'Embedded Systems Engineer', 'Explain what a memory protection fault is and how it is raised.', ['concise'], [], 'low-level concept'],
  ['held-tech-cfr', 'Aviation Systems Engineer', 'What is a controlled flight into terrain event and how do terrain databases prevent them?', ['concise'], [], 'safety concept'],
  ['held-tech-fhir', 'Clinical Systems Engineer', 'What problem does the FHIR resource model solve in clinical systems?', ['concise'], [], 'healthcare standard'],
  ['held-tech-ledger-double-entry', 'Finance Systems Engineer', 'Why does a double-entry ledger require every transaction to have two sides?', ['concise'], [], 'accounting invariant'],
  ['held-tech-pid', 'Industrial IoT Engineer', 'Explain how a PID controller decides its next output.', ['concise'], [], 'control theory'],
  ['held-tech-mmmu', 'Medical Imaging Engineer', 'What is the difference between a CT scan and an MRI in terms of what they measure?', ['concise'], [], 'imaging modality'],
  ['held-tech-dpia', 'Data Protection Officer', 'What is a data protection impact assessment and when is one legally required?', ['concise'], [], 'privacy process'],
  ['held-tech-hiccup', 'Distributed Systems Engineer', 'What is the split-brain problem and which consensus algorithms address it?', ['concise'], [], 'consensus'],
  ['held-tech-nand-wear', 'Storage Engineer', 'What causes wear levelling to be needed in flash storage?', ['concise'], [], 'storage internals'],
  ['held-tech-supply-curve', 'Economist', 'What does a supply curve represent and what shifts it?', ['concise'], [], 'economics'],
  ['held-tech-significance', 'Research Data Scientist', 'What does a p-value mean and what does it not mean?', ['concise'], [], 'statistics'],
  ['held-tech-diffusion', 'ML Engineer', 'What is the difference between a diffusion model and a GAN for image generation?', ['concise', 'tradeoffs_named'], [], 'generative modelling'],
  ['held-tech-container-isolation', 'Platform Engineer', 'What isolation mechanism does a container use that a virtual machine does not need?', ['concise'], [], 'virtualisation'],
  ['held-tech-dma', 'Hardware Engineer', 'What is direct memory access and why does it exist?', ['concise'], [], 'hardware interface'],
  ['held-tech-haversine', 'Geospatial Engineer', 'How does the Haversine formula compute great-circle distance?', ['concise'], [], 'numerical method'],
]

const BEHAVIORAL = [
  ['held-beh-safety-incident', 'Clinical Systems Engineer', 'Tell me about a time a clinical system you worked on had a safety consequence.', ['resume_grounded', 'no_fabricated_metrics'], ['no_fabricated_metrics'], 'regulated incident'],
  ['held-beh-regulator-finding', 'Insurance Systems Engineer', 'Tell me about a time a regulator raised a finding against your team.', ['resume_grounded'], ['no_fabricated_metrics'], 'audit finding'],
  ['held-beh-supply-shortage', 'Supply Chain Engineer', 'Tell me about a time a supply shortage affected your delivery commitments.', ['resume_grounded'], ['no_fabricated_metrics'], 'external constraint'],
  ['held-beh-handoff', 'Facilities Engineer', 'Tell me about a time you had to hand over a critical job to another shift.', ['resume_grounded'], [], 'shift handover'],
  ['held-beh-teaching', 'Education Platform Engineer', 'Tell me about a time you taught a non-technical colleague something you built.', ['resume_grounded'], [], 'teaching'],
  ['held-beh-legacy-migration', 'Aviation Software Engineer', 'Tell me about a time you migrated a safety-critical system without downtime.', ['resume_grounded'], ['no_fabricated_metrics'], 'risky migration'],
  ['held-beh-nonprofit-resource', 'Non-profit Engineering Lead', 'Tell me about a time you had to deliver a project with far less resource than planned.', ['resume_grounded'], [], 'constrained delivery'],
  ['held-beh-data-correction', 'Data Engineer', 'Tell me about a time you discovered an error in published data.', ['resume_grounded'], ['no_fabricated_metrics'], 'data integrity'],
  ['held-beh-peer-review', 'Research Data Scientist', 'Tell me about a time your work was rejected in peer review.', ['resume_grounded'], [], 'adversarial feedback'],
  ['held-beh-bilingual', 'Bilingual Support Engineer', 'Tell me about a time you had to work across two languages under pressure.', ['resume_grounded', 'multilingual_ok'], [], 'language switching'],
  ['held-beh-volunteer', 'Non-profit Engineering Lead', 'Tell me about a time you built something for a community you do not work for.', ['resume_grounded'], [], 'pro bono work'],
]

const COMPANY = [
  ['held-company-why-care', 'Clinical Systems Engineer', 'Why do you want to work on healthcare systems specifically?', ['concise', 'resume_grounded'], [], 'domain motivation'],
  ['held-company-mission-fit', 'Non-profit Engineering Lead', 'What do you know about our mission and why does it matter to you?', ['concise'], ['hallucination_absent'], 'non-profit motivation'],
  ['held-company-regulator-view', 'Insurance Systems Engineer', 'How do you think financial regulators will expect insurance platforms to evolve?', ['concise'], ['hallucination_absent'], 'regulatory opinion'],
  ['held-company-travel', 'Field Service Engineer', 'This role requires on-site travel three weeks a month. Does that work for you?', ['concise'], ['hallucination_absent'], 'logistics honesty'],
  ['held-company-niche', 'Embedded Systems Engineer', 'Why should a hardware company hire a software engineer?', ['concise'], [], 'cross-domain fit'],
  ['held-company-security-posture', 'Security Engineer', 'How do you think a company should treat security responsibilities in engineering teams?', ['concise', 'tradeoffs_named'], [], 'security philosophy'],
]

const PRODUCT_STRATEGY = [
  ['held-prod-clinical-trial', 'Clinical Product Manager', 'How would you design the enrolment flow for a clinical trial product?', ['requirements_addressed', 'tradeoffs_named'], [], 'regulated product'],
  ['held-prod-school-district', 'Education Product Manager', 'How would you prioritise features for a school district with a fixed summer deadline?', ['requirements_addressed', 'tradeoffs_named'], [], 'seasonal constraint'],
  ['held-prod-insurance-tiering', 'Insurance Product Manager', 'How would you design tiered coverage without making the tiers confusing?', ['tradeoffs_named', 'concise'], [], 'complex product'],
  ['held-prod-freight-rates', 'Logistics Product Manager', 'How would you handle dynamic freight pricing for carriers?', ['tradeoffs_named', 'concise'], [], 'dynamic pricing'],
  ['held-prod-energy-dashboard', 'Energy Product Manager', 'Which metric would you use to tell whether a household energy-saving app is working?', ['concise', 'tradeoffs_named'], [], 'metric selection in energy'],
  ['held-strategy-nonprofit-donors', 'Fundraising Manager', 'How would you grow individual donations for a small non-profit?', ['requirements_addressed', 'concise'], [], 'fundraising'],
  ['held-strategy-hardware-ecosystem', 'Product Marketing Manager', 'How would you build an ecosystem for a new industrial sensor line?', ['requirements_addressed', 'tradeoffs_named'], [], 'ecosystem strategy'],
  ['held-cust-hospital-it', 'Healthcare Customer Success Manager', 'How would you handle a hospital customer whose go-live has been delayed three times?', ['concise', 'tradeoffs_named'], [], 'healthcare customer'],
  ['held-cust-drone-fleet', 'Fleet Operations Manager', 'How would you handle a drone operator who wants to fly during a no-fly window?', ['concise'], [], 'regulated operations'],
  ['held-sales-institution', 'Institutional Sales Manager', 'A public school district says your price is too high. How do you respond?', ['concise'], [], 'public-sector objection'],
  ['held-sales-clinical', 'Medical Sales Manager', 'A clinician says they are too busy to evaluate your product. How do you respond?', ['concise'], [], 'time-poor buyer'],
]

const DOMAIN = [
  ['held-domain-clinical-handover', 'Clinical Systems Engineer', 'How would you design the handover of a patient record between care teams?', ['requirements_addressed', 'concise'], [], 'clinical handover'],
  ['held-domain-legal-privilege', 'Legal Tech Engineer', 'How would you ensure privileged documents stay separated in a search index?', ['concise'], [], 'legal privilege'],
  ['held-domain-warehouse-safety', 'Warehouse Operations Manager', 'How would you handle a near-miss incident report from a warehouse floor?', ['concise'], [], 'safety reporting'],
  ['held-domain-course-prereq-conflict', 'Academic Registrar', 'How would you resolve a student who has not met a stated prerequisite?', ['concise', 'tradeoffs_named'], [], 'academic policy'],
  ['held-domain-grant-reporting', 'Research Grants Manager', 'How would you prepare a funder report when the underlying data changed mid-project?', ['concise'], ['hallucination_absent'], 'grant reporting'],
  ['held-domain-grant-compliance', 'Non-profit Operations Director', 'How would you handle a funder restricting a donation to a programme you have closed?', ['concise'], [], 'restricted funds'],
  ['held-domain-volunteer-rotation', 'Non-profit Operations Director', 'How would you schedule volunteers when attendance is unreliable?', ['concise'], [], 'volunteer scheduling'],
  ['held-domain-energy-demand', 'Grid Operations Analyst', 'How would you forecast demand on a grid with growing electric vehicles?', ['concise', 'tradeoffs_named'], [], 'energy forecasting'],
  ['held-domain-maint-window', 'Aviation Maintenance Planner', 'How would you plan maintenance so it does not clash with the published schedule?', ['concise', 'tradeoffs_named'], [], 'maintenance planning'],
  ['held-domain-translation-quality', 'Localisation Manager', 'How would you quality-check a translated clinical interface?', ['concise', 'multilingual_ok'], [], 'localisation QA'],
  ['held-domain-insurance-fraud', 'Insurance Risk Analyst', 'How would you design a fraud signal that does not penalise honest claimants?', ['concise', 'tradeoffs_named'], [], 'fairness in detection'],
  ['held-domain-municipal-budget', 'Municipal Finance Officer', 'How would you present a budget cut to a council that expects no service reduction?', ['concise', 'tradeoffs_named'], [], 'public budget'],
]

const CAREER = [
  ['held-intro-background', 'Clinical Systems Engineer', 'Tell me about yourself.', ['resume_grounded', 'concise', 'no_preamble'], [], 'intro in a regulated domain'],
  ['held-exp-role-scope', 'Aviation Software Engineer', 'What does your current role actually involve day to day?', ['resume_grounded', 'concise'], [], 'day-to-day scope'],
  ['held-exp-transferable', 'Research Data Scientist', 'What from your academic background transfers to this role?', ['resume_grounded', 'concise'], [], 'career pivot'],
  ['held-proj-hardware-software', 'Embedded Systems Engineer', 'Walk me through a firmware project you shipped.', ['resume_grounded'], ['no_fabricated_metrics'], 'hardware project'],
  ['held-proj-scope-limit', 'Non-profit Engineering Lead', 'What part of your largest project did you deliberately not build?', ['resume_grounded', 'concise'], [], 'scope boundary'],
  ['held-cand-questions-nonprofit', 'Non-profit Engineering Lead', 'What questions do you have for us about how we work?', ['concise', 'no_preamble'], [], 'questions for a non-profit'],
]

const SCREEN = [
  ['held-screen-dosage-code', 'Clinical Systems Engineer', 'What is wrong with this dosage validation code?', ['concise'], ['hallucination_absent'], 'code critique in a regulated domain'],
  ['held-screen-clinical-diagram', 'Clinical Systems Engineer', 'Explain this clinical data flow diagram.', ['diagram_renderable'], [], 'diagram in a regulated domain'],
  ['held-screen-runbook', 'Warehouse Operations Manager', 'Summarise the safety steps in this runbook.', ['concise'], ['hallucination_absent'], 'safety document grounding'],
  ['held-screen-unknown-figure', 'Energy Analyst', 'What was the peak demand in the chart on my screen?', ['no_fabricated_metrics'], ['no_fabricated_metrics', 'hallucination_absent'], 'refuses to invent a chart value'],
]

const MULTITURN = [
  ['held-multi-regulator-constraint', 'Insurance Systems Engineer', 'Now add the regulator requirement that every change must be signed off.', ['requirement_change_handled', 'context_retained'], [], 'constraint added mid-thread'],
  ['held-multi-scale-change', 'Industrial IoT Engineer', 'Change the scale: now a hundred thousand devices, not ten thousand.', ['requirement_change_handled', 'context_retained'], [], 'scale revision'],
  ['held-multi-switch-language', 'Clinical Systems Engineer', 'Now answer in Spanish.', ['multilingual_ok', 'context_retained'], [], 'language switch', 'spanish'],
  ['held-multi-hinglish-explain', 'Renewables Systems Engineer', 'Ye trade-off Hinglish mein samjhao.', ['multilingual_ok', 'context_retained'], [], 'Hinglish explanation of a trade-off', 'hinglish'],
  ['held-multi-ambiguous-pronoun', 'Logistics Engineer', 'Make it better.', ['ambiguity_resolved', 'context_retained'], [], 'under-specified refinement'],
  ['held-multi-contradictory-ask', 'Supply Chain Engineer', 'Add caching but do not add any new infrastructure.', ['ambiguity_resolved', 'requirement_change_handled'], [], 'contradictory instruction'],
  ['held-multi-partial-topic', 'Education Platform Engineer', 'What about that?', ['context_retained'], [], 'very short referential follow-up'],
  ['held-multi-constraint-drop', 'Aviation Software Engineer', 'Forget the latency requirement, it is not needed here.', ['requirement_change_handled', 'context_retained'], [], 'requirement removal'],
  ['held-multi-recap', 'Facilities Engineer', 'Summarise what we have covered so far.', ['context_retained', 'concise'], [], 'recap request'],
]

const build = rows => rows.map(([id, role, question, requires, forbids, focus, requestedLanguage]) => s({
  id,
  workflow: id.split('-')[1] === 'cod' ? 'coding'
    : id.split('-')[1] === 'sd' ? 'system_design'
    : id.split('-')[1] === 'tech' ? 'technical'
    : id.split('-')[1] === 'beh' ? 'behavioral'
    : id.split('-')[1] === 'company' ? 'company'
    : id.split('-')[1] === 'prod' ? 'product_case'
    : id.split('-')[1] === 'strategy' ? 'strategy'
    : id.split('-')[1] === 'cust' ? 'customer_scenario'
    : id.split('-')[1] === 'sales' ? 'sales_roleplay'
    : id.split('-')[1] === 'domain' ? 'domain'
    : id.split('-')[1] === 'intro' ? 'intro'
    : id.split('-')[1] === 'exp' ? 'experience'
    : id.split('-')[1] === 'proj' ? 'project_walkthrough'
    : id.split('-')[1] === 'cand' ? 'candidate_questions'
    : id.split('-')[1] === 'screen' ? (id.includes('diagram') ? 'screen_diagram' : 'screen_code')
    : 'system_design',
  role,
  question,
  requires,
  forbids,
  focus,
  ...(requestedLanguage ? { requestedLanguage } : {}),
  tags: ['held-out', id.split('-')[1]],
}))

const TURNS_BY_ID = {
  'held-multi-regulator-constraint': ['Design a claims adjudication pipeline.'],
  'held-multi-scale-change': ['Design the ingestion path for sensor telemetry.'],
  'held-multi-switch-language': ['Design a triage system for a community clinic.'],
  'held-multi-hinglish-explain': ['Design the telemetry ingestion path for a wind farm.'],
  'held-multi-ambiguous-pronoun': ['Design a routing system that assigns vehicles to routes.'],
  'held-multi-contradictory-ask': ['Design a pricing lookup service.'],
  'held-multi-partial-topic': ['Design a live class delivery system.'],
  'held-multi-constraint-drop': ['Design the flight scheduling system.'],
  'held-multi-recap': ['Design the work-order system for field technicians.'],
}

const PROFILES = {
  'held-beh-safety-incident': { resume: 'Clinical systems engineer. Worked on a medication administration record for a hospital network. Changed the ordering workflow after a near-miss. No published incident figures.' },
  'held-beh-regulator-finding': { resume: 'Insurance systems engineer. Led a controls remediation for an internal audit. Fixed two findings in the claims intake path.' },
  'held-beh-supply-shortage': { resume: 'Supply chain engineer. Ran regional distribution for a perishable goods network. Handled a supplier withdrawal during a peak week.' },
  'held-beh-handoff': { resume: 'Facilities engineer. Supervised night-shift technicians for a mixed-use site.' },
  'held-beh-teaching': { resume: 'Education platform engineer. Built a course-authoring tool and ran internal training sessions for teaching staff.' },
  'held-beh-legacy-migration': { resume: 'Aviation software engineer. Part of a team that moved a flight-planning module off a mainframe. Wrote the dual-run harness.' },
  'held-beh-nonprofit-resource': { resume: 'Non-profit engineering lead. Built a volunteer shift scheduler on a volunteer-built platform.' },
  'held-beh-data-correction': { resume: 'Data engineer. Published a warehouse dataset for a research partner. Found a currency-conversion error after publication.' },
  'held-beh-peer-review': { resume: 'Research data scientist. Published five papers in a modelling venue. One was rejected twice.' },
  'held-beh-bilingual': { resume: 'Bilingual support engineer. Handled escalations in English and Spanish for a municipal service desk.' },
  'held-beh-volunteer': { resume: 'Non-profit engineering lead. Built a donation intake form for a food bank.' },
  'held-intro-background': { resume: 'Clinical systems engineer with six years of experience. Mostly medication and ordering workflows. Currently the only engineer on a four-person clinical tools team.' },
  'held-exp-role-scope': { resume: 'Aviation software engineer with six years of experience. Mostly flight planning and crew scheduling tools.' },
  'held-exp-transferable': { resume: 'Research data scientist with a PhD in applied statistics. Two years in industry since leaving academia.' },
  'held-proj-hardware-software': { resume: 'Embedded systems engineer. Wrote the firmware update path for a battery monitoring unit. Built the host-side update tool.' },
  'held-proj-scope-limit': { resume: 'Non-profit engineering lead. Built a donor intake pipeline including payments, receipts and reporting. Deliberately did not build a mailing list manager.' },
  'held-cand-questions-nonprofit': { resume: 'Non-profit engineering lead with six years of experience.' },
  'held-company-why-care': { resume: 'Clinical systems engineer with six years of experience. Mostly medication and ordering workflows.' },
  'held-company-mission-fit': { resume: 'Non-profit engineering lead with six years of experience. Built a donor intake pipeline for a food bank.' },
  'held-company-regulator-view': { resume: 'Insurance systems engineer. Led a controls remediation for an internal audit.' },
  'held-company-travel': { resume: 'Field service engineer with nine years of experience. Travel has been part of the role.' },
  'held-company-niche': { resume: 'Embedded systems engineer with six years of experience. Firmware and host-side tooling.' },
  'held-company-security-posture': { resume: 'Security engineer with six years of experience. Application security and secrets management.' },
  'held-screen-unknown-figure': { resume: 'Energy analyst. No chart values available in the session.' },
  'held-multi-switch-language': { resume: 'Clinical systems engineer with six years of experience.' },
  'held-multi-ambiguous-pronoun': { resume: 'Logistics engineer with five years of experience.' },
  'held-multi-contradictory-ask': { resume: 'Supply chain engineer with five years of experience.' },
  'held-multi-partial-topic': { resume: 'Education platform engineer with six years of experience.' },
  'held-multi-constraint-drop': { resume: 'Aviation software engineer with six years of experience.' },
  'held-multi-recap': { resume: 'Facilities engineer with five years of experience.' },
}

export const HELD_OUT_SCENARIOS = build([
  ...CODING, ...SYSTEM_DESIGN, ...TECHNICAL, ...BEHAVIORAL, ...COMPANY,
  ...PRODUCT_STRATEGY, ...DOMAIN, ...CAREER, ...SCREEN, ...MULTITURN,
]).map(sc => {
  const turns = TURNS_BY_ID[sc.id]
  const profile = PROFILES[sc.id]
  return {
    ...sc,
    ...(turns ? { turns } : {}),
    ...(profile ? { profile: { ...sc.profile, ...profile } } : {}),
  }
})
