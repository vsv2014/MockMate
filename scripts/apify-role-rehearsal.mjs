// Standalone Actor entrypoint: local file mode or explicitly hosted Apify runtime.
// Use only public JD/role input. No calls to user accounts/data vendors/LLMs.
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { buildRoleRehearsalStarter } from './role-rehearsal-starter.mjs'
import { fetchWithDeadline, cancelResponse, readBoundedJSON } from '../shared/transport/httpCore.js'

async function storeRequest(url, opts, fetchImpl) {
  let r
  try {
    r=await fetchWithDeadline(url,{...opts,redirect:'error',timeoutMs:10_000,fetchImpl})
    if (!r.ok) throw new Error('Apify storage request failed ('+r.status+').')
    if (opts.method!=='GET') return
    try { return await readBoundedJSON(r, 20_000) }
    catch (err) {
      if (err?.code === 'response_too_large') throw new Error('Actor input too large.')
      throw new Error('Actor input could not be read as JSON.')
    }
  } finally { await cancelResponse(r) }
}
export async function runApifyRoleRehearsal({ env=process.env, fetchImpl }={}) {
  if (env.APIFY_IS_AT_HOME!=='1' || !/^[A-Za-z0-9]+$/.test(env.APIFY_DEFAULT_KEY_VALUE_STORE_ID||'') ||
      !/^[A-Za-z0-9]+$/.test(env.APIFY_DEFAULT_DATASET_ID||'') ||
      typeof env.APIFY_TOKEN!=='string' || !env.APIFY_TOKEN) throw new Error('Authorized Apify runtime required.')
  const base='https://api.apify.com/v2/key-value-stores/'+env.APIFY_DEFAULT_KEY_VALUE_STORE_ID+'/records/'
  const headers={Authorization:'Bearer '+env.APIFY_TOKEN}
  const input=await storeRequest(base+'INPUT',{method:'GET',headers},fetchImpl)
  const starter=buildRoleRehearsalStarter(input)
  await storeRequest(base+'OUTPUT',{method:'PUT',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(starter)},fetchImpl)
  // MCP tools discover default-dataset fields and fetch the result by run
  // dataset ID. Keep OUTPUT for existing key-value-store clients.
  // Do not retry an ambiguous append: a retry could produce duplicate items.
  await storeRequest('https://api.apify.com/v2/datasets/'+env.APIFY_DEFAULT_DATASET_ID+'/items',
    {method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(starter)},fetchImpl)
  return starter
}
async function main() {
  if (process.env.APIFY_IS_AT_HOME==='1') return runApifyRoleRehearsal()
  const [input,output,...rest]=process.argv.slice(2)
  if (!input||!output||rest.length) throw new Error('Usage: node scripts/apify-role-rehearsal.mjs INPUT.json OUTPUT.json')
  const raw=await readFile(input,'utf8')
  if (new TextEncoder().encode(raw).length>20_000) throw new Error('Actor input too large.')
  const result=buildRoleRehearsalStarter(JSON.parse(raw))
  await writeFile(output,JSON.stringify(result,null,2)+'\n',{flag:'wx'})
}
if (process.argv[1] && fileURLToPath(import.meta.url)===process.argv[1])
  main().catch(()=>{ console.error('Role rehearsal starter failed; check public input and storage configuration.');process.exitCode=1 })
