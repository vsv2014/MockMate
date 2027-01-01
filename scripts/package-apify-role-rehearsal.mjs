// Stage only exact canonical dependencies, no source-tree copies or account data.
import { cpSync, mkdirSync, existsSync, copyFileSync, writeFileSync } from 'node:fs'
import { resolve, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..')
if (!process.argv[2]) throw new Error('Provide a new staging directory.')
const out=resolve(process.argv[2])
if (existsSync(out)) throw new Error('Staging directory already exists.')
mkdirSync(out,{recursive:true})
cpSync(join(root,'integrations/apify-role-rehearsal'),out,{recursive:true})
for (const name of ['scripts/apify-role-rehearsal.mjs','scripts/role-rehearsal-starter.mjs','shared/rehearsal/scenarios.js','shared/transport/httpCore.js','LICENSE']) {
  mkdirSync(dirname(join(out,name)),{recursive:true})
  copyFileSync(join(root,name),join(out,name))
}
writeFileSync(join(out,'package.json'),JSON.stringify({name:'mockmate-role-rehearsal-starter',private:true,type:'module',version:'0.1.0'},null,2)+'\n')
