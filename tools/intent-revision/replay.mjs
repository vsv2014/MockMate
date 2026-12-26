import assert from 'node:assert/strict';
import {RevisionLab, RECIPES, FIELDS} from './fence.mjs';
const durations={policy:45,target:75,draft:100}; // assumed ms, not measurements
const base={workspace:'w',policyVersion:'p1',target:'item-a',targetVersion:'v1',operation:'preview',format:'plain'};
const names=Object.keys(RECIPES);
const events=(updates)=>updates.map(([t,change],i)=>({t,seq:i+1,phase:i===updates.length-1?'final':'partial',facts:{...base,...change}}));
const named=[
 ['stable',[ [0,{}],[100,{}] ]],
 ['late-format',[ [0,{}],[100,{format:'markdown'}] ]],
 ['late-target',[ [0,{}],[100,{target:'item-b'}] ]],
 ['late-policy',[ [0,{}],[100,{policyVersion:'p2'}] ]],
 ['late-screen-version',[ [0,{}],[100,{targetVersion:'v2'}] ]],
 ['late-operation',[ [0,{}],[100,{operation:'compare'}] ]],
 ['late-workspace',[ [0,{}],[100,{workspace:'w2'}] ]],
 ['unknown-then-known',[ [0,{target:null}],[100,{}] ]],
 ['unknown-final',[ [0,{}],[100,{target:null}] ]],
 ['rapid-three',[ [0,{}],[25,{format:'markdown'}],[50,{format:'json'}] ]],
 ['ABA',[ [0,{}],[50,{target:'item-b'}],[100,{}] ]],
 ['short-request',[ [0,{}],[5,{}] ]],
 ['corrections',[ [0,{}],[60,{target:'item-b'}],[110,{target:'item-b',format:'markdown'}],[180,{target:'item-b',format:'markdown',policyVersion:'p2'}] ]],
];
const cases=named.map(([name,updates])=>({name,events:events(updates)}));
let seed=312976;
const rand=n=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return (seed>>>0)%n};
for(let i=0;i<1000;i++){
 let patches=[],f={...base},t=0,n=2+rand(5);
 for(let j=0;j<n;j++){
  const k=FIELDS[rand(FIELDS.length)], choice=rand(5);
  if(choice===0)f[k]=null;
  else if(choice===1)f[k]=base[k];
  else if(choice===2)f[k]=base[k]+'-alt';
  patches.push([t,{...f}]);t+=5+rand(150);
 }
 cases.push({name:'seeded-'+i,events:events(patches)});
}
// Independent implementation of ordinary versioned memoization and broad
// snapshot invalidation. Both get the same authoritative fact dependencies.
function baseline(es,mode){
 let versions=Object.fromEntries(FIELDS.map(k=>[k,0])),prev=Object.fromEntries(FIELDS.map(k=>[k,null]));
 let buffers={},started=0,work=0,finalTime=es.at(-1).t,global=0;
 for(const e of es){
  const changed=FIELDS.filter(k=>e.facts[k]!==prev[k]);if(changed.length)global++;
  for(const k of changed)versions[k]++;
  prev=e.facts;
  if(mode==='wait-final'&&(e.phase!=='final'||FIELDS.some(k=>e.facts[k]===null)))continue;
  for(const r of names){
   const deps=RECIPES[r];
   if(deps.some(k=>e.facts[k]===null)){delete buffers[r];continue;}
   const cacheKey=mode==='global'?String(global):JSON.stringify(deps.map(k=>versions[k]));
   if(buffers[r]?.key!==cacheKey){buffers[r]={key:cacheKey,readyAt:e.t+durations[r]};started++;work+=durations[r]}
  }
 }
 const ready=FIELDS.every(k=>prev[k]!==null)&&names.every(k=>buffers[k]);
 return {started,work,accepted:!!ready,postFinalLatency:ready?Math.max(0,...Object.values(buffers).map(x=>x.readyAt-finalTime)):null};
}
function candidate(es){
 const lab=new RevisionLab();let started=0,work=0,records={};
 for(const e of es){assert.equal(lab.publish({seq:e.seq,phase:e.phase,facts:e.facts}).accepted,true);
  for(const r of names){let p=lab.prepare(r,e.t,durations[r]);records[r]=p;
   if(p.status==='started'){started++;work+=durations[r]}
  }
 }
 const last=es.at(-1),all=names.every(k=>records[k].status!=='unavailable');
 const t=all?Math.max(last.t,...names.map(k=>records[k].readyAt)):last.t;
 const proposal=lab.proposal(t);let accepted=false;
 if(proposal){const permit=lab.permit(proposal,true);assert(permit);accepted=lab.applyFixture(permit,last.facts.targetVersion,t).status==='applied';}
 assert.equal(accepted,FIELDS.every(k=>last.facts[k]!==null));
 return {started,work,accepted,postFinalLatency:accepted?t-last.t:null};
}
const rows=cases.map(c=>{
 const row={name:c.name,waitFinal:baseline(c.events,'wait-final'),global:baseline(c.events,'global'),
    versionedMemo:baseline(c.events,'versioned'),candidate:candidate(c.events)};
 assert.deepEqual(row.candidate,row.versionedMemo,'Ordinary cache equivalence: '+c.name);
 assert.equal(row.candidate.accepted,row.global.accepted);assert.equal(row.candidate.accepted,row.waitFinal.accepted);
 return row;
});
const sum=(rows,arm)=>{
 const vals=rows.map(x=>x[arm]),lat=vals.filter(x=>x.accepted).map(x=>x.postFinalLatency).sort((a,b)=>a-b);
 return {cases:vals.length,accepted:lat.length,held:vals.length-lat.length,
   preparationsStarted:vals.reduce((s,x)=>s+x.started,0),
   assumedWorkUnits:vals.reduce((s,x)=>s+x.work,0),
   medianPostFinalMs:lat[Math.floor((lat.length-1)/2)],p95PostFinalMs:lat[Math.floor((lat.length-1)*.95)]};
};
const arms=['waitFinal','global','versionedMemo','candidate'];
console.log(JSON.stringify({mode:'deterministic synthetic schedule simulation, not measured latency/cost',seed:312976,
 durationsAssumedMs:durations,model:'parallel pure prep, noninterruptible charged scheduled work; no model, tools, real billing or network',
 namedCases:rows.slice(0,named.length),
 namedAggregate:Object.fromEntries(arms.map(a=>[a,sum(rows.slice(0,named.length),a)])),
 seededAggregate:Object.fromEntries(arms.map(a=>[a,sum(rows.slice(named.length),a)])),
 allAggregate:Object.fromEntries(arms.map(a=>[a,sum(rows,a)])),
 equivalenceChecks:rows.length},null,2));
