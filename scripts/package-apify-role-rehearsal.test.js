import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, symlinkSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { stageApifyRoleRehearsal } from './package-apify-role-rehearsal.mjs'

const rootFiles = [
  'integrations/apify-role-rehearsal/.actor/actor.json',
  'integrations/apify-role-rehearsal/.actor/input_schema.json',
  'integrations/apify-role-rehearsal/.actor/dataset_schema.json',
  'integrations/apify-role-rehearsal/Dockerfile',
  'integrations/apify-role-rehearsal/README.md',
  'scripts/apify-role-rehearsal.mjs','scripts/role-rehearsal-starter.mjs',
  'shared/rehearsal/scenarios.js','shared/transport/httpCore.js','LICENSE',
]
const outputFiles = rootFiles.map(p => p.replace('integrations/apify-role-rehearsal/', '')).concat('package.json').sort()
function fixture(root) {
  for (const path of rootFiles) {
    mkdirSync(dirname(join(root,path)),{recursive:true})
    writeFileSync(join(root,path),'synthetic fixture')
  }
}
const allFiles = (folder, prefix='') => readdirSync(folder,{withFileTypes:true})
  .flatMap(e => e.isDirectory() ? allFiles(join(folder,e.name),prefix+e.name+'/') : [prefix+e.name]).sort()

describe('Actor staging public file allowlist',()=>{
  it('only copies exact public runtime and metadata dependencies, even when extra files exist',()=>{
    const scratch=mkdtempSync(join(tmpdir(),'actor-stage-'))
    try{
      const root=join(scratch,'src'); fixture(root)
      writeFileSync(join(root,'integrations/apify-role-rehearsal/.actor/synthetic-private.txt'),'not distributable')
      const out=join(scratch,'stage')
      stageApifyRoleRehearsal(out,{sourceRoot:root})
      expect(allFiles(out)).toEqual(outputFiles)
      expect(readFileSync(join(out,'.actor/dataset_schema.json'),'utf8')).toBe('synthetic fixture')
      expect(()=>stageApifyRoleRehearsal(out,{sourceRoot:root})).toThrow(/already exists/)
    }finally{rmSync(scratch,{recursive:true,force:true})}
  })
  it('refuses required symlinked inputs before writing a stage',()=>{
    const scratch=mkdtempSync(join(tmpdir(),'actor-stage-'))
    try{
      const root=join(scratch,'src'); fixture(root)
      const target=join(scratch,'outside');writeFileSync(target,'not distributable')
      const source=join(root,'integrations/apify-role-rehearsal/.actor/dataset_schema.json')
      rmSync(source);symlinkSync(target,source)
      expect(()=>stageApifyRoleRehearsal(join(scratch,'stage'),{sourceRoot:root})).toThrow(/regular file|symlink/)
    }finally{rmSync(scratch,{recursive:true,force:true})}
  })
})
