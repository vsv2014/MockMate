// Public synthetic demonstration; grade rows are handwritten fixtures, NOT model output.
// This executes the actual shared rehearsal state and evidence-validation engine.
import { fileURLToPath } from 'node:url'
import { createRehearsal, advance, compareRehearsal, completeRehearsal, rehearsalReport } from '../shared/rehearsal/engine.js'
import { getScenario } from '../shared/rehearsal/scenarios.js'

export function runSyntheticPracticeDemo() {
  const scenario=getScenario('study-room-access')
  const initial='Store each room in a map. Check capacity and add the participant. Test one successful join.'
  const revised='A Room aggregate owns an immutable participant snapshot. Serialize join, close and expire commands under one lock. A join checks open status, capacity and member identity before inserting a unique membership. Only the host closes. Guest records carry an expiry and generation; remove only the matching expired generation, and recheck under the lock. Test repeat joins, concurrent capacity races, invalid close and stale expiry. Locking is simple for one process; durable multi-process storage needs transactions.'
  let record=createRehearsal('rehearsal_public_partner_demo',scenario.id,scenario.rubricVersion)
  record=advance(record,''); record=advance(record,initial); record=advance(record,revised)
  const beforeQuotes={
    correctness:'Check capacity and add the participant.',
    design:'Store each room in a map.',
    testing:'Test one successful join.'
  }
  const afterQuotes={
    correctness:'A join checks open status, capacity and member identity before inserting a unique membership.',
    design:'A Room aggregate owns an immutable participant snapshot.',
    ownership:'A Room aggregate owns an immutable participant snapshot.',
    extension:'Guest records carry an expiry and generation',
    concurrency:'Serialize join, close and expire commands under one lock.',
    failure:'Only the host closes.',
    testing:'Test repeat joins, concurrent capacity races, invalid close and stale expiry.',
    tradeoffs:'Locking is simple for one process; durable multi-process storage needs transactions.'
  }
  const changedQuotes={
    expiry:'remove only the matching expired generation, and recheck under the lock.',
    generation:'Guest records carry an expiry and generation; remove only the matching expired generation, and recheck under the lock.'
  }
  const rows=(rubric,quotes,score)=>rubric.map(c=>({
    id:c.id, score:quotes[c.id]?score:0, quote:quotes[c.id]||'',
    comment:'Illustrative fixture rating; not an AI evaluation.',
    action:'Explain and test the full invariant: '+c.expectation,
    ...(c.criticalRule?{criticalViolation:false}:{})
  }))
  const comparison=compareRehearsal(record,{
    before:rows(scenario.rubric,beforeQuotes,1),
    after:rows(scenario.rubric,afterQuotes,3),
    changed:rows(scenario.changedRubric,changedQuotes,3)
  })
  const completed=completeRehearsal(record,comparison)
  return { synthetic:true, grading:'handwritten fixture; not a live model evaluation or hiring outcome',
    scenario:scenario.title, report:rehearsalReport(completed) }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1])
  console.log(JSON.stringify(runSyntheticPracticeDemo(),null,2))
