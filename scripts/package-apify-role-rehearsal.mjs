// Stage only exact canonical dependencies, no source-tree copies or account data.
import { mkdirSync, existsSync, copyFileSync, writeFileSync, lstatSync } from 'node:fs'
import { resolve, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..')
const integration='integrations/apify-role-rehearsal/'
const actorFiles=['.actor/actor.json','.actor/input_schema.json','.actor/dataset_schema.json','Dockerfile','README.md']
const runtimeFiles=['scripts/apify-role-rehearsal.mjs','scripts/role-rehearsal-starter.mjs','shared/rehearsal/scenarios.js','shared/transport/httpCore.js','LICENSE']

export function stageApifyRoleRehearsal(destination,{sourceRoot=root}={}) {
  if (!destination) throw new Error('Provide a new staging directory.')
  const out=resolve(destination)
  if (existsSync(out)) throw new Error('Staging directory already exists.')
  const files=[...actorFiles.map(path=>[integration+path,path]),...runtimeFiles.map(path=>[path,path])]
  // Preflight all source paths including ancestor directories; never follow
  // a symlink into an unrelated folder or ship extra integration files.
  for(const [source] of files){
    let path=resolve(sourceRoot)
    const parts=source.split('/')
    for(const [i,part] of parts.entries()){
      path=join(path,part)
      const stat=lstatSync(path)
      if(stat.isSymbolicLink() || (i===parts.length-1 ? !stat.isFile() : !stat.isDirectory()))
        throw new Error('Actor staging requires regular files and directories, not symlinks.')
    }
  }
  mkdirSync(out,{recursive:true})
  for (const [source,dest] of files) {
    mkdirSync(dirname(join(out,dest)),{recursive:true})
    copyFileSync(join(sourceRoot,source),join(out,dest))
  }
  writeFileSync(join(out,'package.json'),JSON.stringify({name:'mockmate-role-rehearsal-starter',private:true,type:'module',version:'0.1.0'},null,2)+'\n')
}

if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url))
  stageApifyRoleRehearsal(process.argv[2])
