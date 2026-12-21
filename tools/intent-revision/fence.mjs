import { randomUUID } from 'node:crypto';
const validValue=x=>x===null||(typeof x==='string'&&x.length<=512);
const assert=(condition,message)=>{if(!condition)throw new Error(message)};
const key=x=>JSON.stringify(x);
const copy=x=>structuredClone(x);
const recipes=Object.freeze({
  policy:Object.freeze(['workspace','policyVersion']),
  target:Object.freeze(['workspace','target','targetVersion']),
  draft:Object.freeze(['workspace','target','operation','format']),
});
export const RECIPES=recipes;
const fields=Object.freeze([...new Set([...Object.values(recipes).flat()])].sort());
export const FIELDS=fields;

// Single in-memory *test* controller. No speech interpretation/authentication,
// actual external tools, durable CAS or trusted clock is provided here.
export class RevisionLab {
  #scope=randomUUID(); #seq=0; #phase='partial'; #facts=new Map();
  #cache=new Map(); #lastEvent=null; #permits=new Map(); #effects=new Map(); #proposals=new WeakSet();
  constructor(){ for(const name of fields)this.#facts.set(name,{value:null,version:0}); }
  get phase(){return this.#phase}
  get revision(){return this.#seq}
  snapshot(){return Object.fromEntries([...this.#facts].map(([k,v])=>[k,copy(v)]))}
  publish(event){
    if(this.#phase==='blocked'||this.#phase==='stopped')return {accepted:false,reason:'closed'};
    if(!event||typeof event!=='object'||Array.isArray(event)){
      this.#close('blocked');return {accepted:false,reason:'invalid_snapshot'};
    }
    const {seq,phase,facts}=event;
    // Full ordered snapshots: absent or unknown is explicit, never inferred.
    if(!Number.isSafeInteger(seq)||seq<1||!['partial','final'].includes(phase)||!facts||
       typeof facts!=='object'||Array.isArray(facts)||Object.keys(facts).sort().join('|')!==fields.join('|')||
       !fields.every(k=>validValue(facts[k]))){
      this.#close('blocked');return {accepted:false,reason:'invalid_snapshot'};
    }
    const normalized=key([seq,phase,fields.map(k=>facts[k])]);
    if(seq===this.#seq&&normalized===this.#lastEvent)return {accepted:false,reason:'duplicate'};
    if(seq<this.#seq)return {accepted:false,reason:'stale'};
    if(seq!==this.#seq+1){this.#close('blocked');return {accepted:false,reason:'gap_or_conflict'}}
    for(const k of fields){const prev=this.#facts.get(k);if(prev.value!==facts[k])this.#facts.set(k,{value:facts[k],version:prev.version+1})}
    this.#seq=seq;this.#phase=phase;this.#lastEvent=normalized;this.#permits.clear();
    // Reclaim data no longer usable; late workers cannot restore it.
    for(const [k,p] of this.#cache)if(!this.#valid(p.ticket))this.#cache.delete(k);
    return {accepted:true,revision:seq};
  }
  #close(phase){this.#phase=phase;this.#cache.clear();this.#permits.clear()}
  stop(){this.#close('stopped')}
  #signature(recipe){
    if(!Object.hasOwn(recipes,recipe)||['blocked','stopped'].includes(this.#phase))return null;
    const d=recipes[recipe].map(k=>[k,this.#facts.get(k).version,this.#facts.get(k).value]);
    if(d.some(x=>x[2]===null))return null;
    return key([this.#scope,recipe,d]);
  }
  #valid(ticket){return this.#signature(ticket.recipe)===ticket.signature}
  // A recipe's trusted declaration, not the model, defines its dependencies.
  // Prepare means only simulated pure work; a ticket is not a tool permit.
  prepare(recipe,now,duration){
    assert(Number.isFinite(now)&&now>=0&&Number.isFinite(duration)&&duration>=0&&Number.isFinite(now+duration),'invalid clock/duration');
    const sig=this.#signature(recipe);
    if(!sig)return {status:'unavailable'};
    const cached=this.#cache.get(recipe);
    if(cached&&this.#valid(cached.ticket))return {status:'reused',ticket:cached.ticket,readyAt:cached.readyAt};
    const ticket=Object.freeze({recipe,signature:sig,issuedAt:now,nonce:randomUUID()});
    const record={ticket,readyAt:now+duration};
    this.#cache.set(recipe,record);
    return {status:'started',ticket,readyAt:record.readyAt};
  }
  complete(ticket,now){
    if(!ticket||!Number.isFinite(now))return false;
    const rec=this.#cache.get(ticket.recipe);
    return Boolean(rec&&rec.ticket===ticket&&this.#valid(ticket)&&now>=rec.readyAt);
  }
  // This action is a synthetic fixture only; no arbitrary commands, tool names,
  // callback, outbound network or live OS effects are accepted.
  #action(){
    if(this.#phase!=='final'||fields.some(k=>this.#facts.get(k).value===null))return null;
    return {workspace:this.#facts.get('workspace').value,target:this.#facts.get('target').value,
      operation:this.#facts.get('operation').value,format:this.#facts.get('format').value,
      targetVersion:this.#facts.get('targetVersion').value,policyVersion:this.#facts.get('policyVersion').value};
  }
  proposal(now){
    const a=this.#action();
    if(!a||!Object.keys(recipes).every(k=>this.complete(this.#cache.get(k)?.ticket,now)))return null;
    const p=Object.freeze({revision:this.#seq,action:Object.freeze(a)});
    this.#proposals.add(p);return p;
  }
  // In the lab only the harness can stand in for a user approval. No claim
  // that final speech itself provides approval, nor that this authenticates it.
  permit(proposal,approved){
    const a=this.#action();
    if(approved!==true||!proposal||!this.#proposals.has(proposal)||proposal.revision!==this.#seq||!a||key(a)!==key(proposal.action))return null;
    const p=Object.freeze({id:randomUUID(),revision:this.#seq});
    this.#permits.set(p.id,{permit:p,action:copy(a)});return p;
  }
  // Simulated destination-side acceptance at one synchronous linearization
  // point. The supplied target version is the fixture's independent read.
  // No await between the check and fixture mutation. This is not distributed CAS.
  applyFixture(permit,actualTargetVersion,now){
    if(!permit)return {status:'denied'};
    const confirmed=this.#effects.get(permit.id);
    if(confirmed&&confirmed.permit===permit)return {status:'duplicate',effect:copy(confirmed.effect)};
    const rec=this.#permits.get(permit.id),a=this.#action(),proposal=this.proposal(now);
    if(!rec||rec.permit!==permit||permit.revision!==this.#seq||!a||!proposal||
       key(a)!==key(rec.action))return {status:'denied'};
    if(actualTargetVersion!==a.targetVersion){this.#close('blocked');return {status:'denied'};}
    // Consume all permits at this revision; at most one effect per final revision.
    const effect={revision:this.#seq,action:copy(a),scope:this.#scope};
    this.#effects.set(permit.id,{permit,effect});
    this.#permits.clear();
    // Mark this final revision consumed even if a fresh proposal is requested.
    this.#close('stopped');
    return {status:'applied',effect:copy(effect)};
  }
}
