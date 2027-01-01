// Offline manual installation smoke. Requires the independent system unzip
// tool; no npm downloads, external agent runtime, telemetry, or publishing.
// Install to an isolated Agent Skills directory and compare every file to its
// canonical package entry, then delete the sandbox (uninstall).
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildSkill, validateSkill } from './skill-package.mjs'

const skillRoot=fileURLToPath(new URL('../skills/',import.meta.url))
const scratch=mkdtempSync(join(tmpdir(),'mockmate-manual-skills-'))
try {
  const installRoot=join(scratch,'.agents','skills')
  mkdirSync(installRoot,{recursive:true})
  const names=readdirSync(skillRoot,{withFileTypes:true})
    .filter(entry=>entry.isDirectory() && entry.name!=='dist').map(entry=>entry.name).sort()
  if (!names.length) throw new Error('No canonical skill packages.')
  for(const name of names){
    const built=buildSkill(join(skillRoot,name))
    const zip=join(scratch,name+'.zip')
    const target=join(installRoot,name)
    mkdirSync(target)
    writeFileSync(zip,built.zip)
    execFileSync('unzip',['-tq',zip],{stdio:'ignore'})
    execFileSync('unzip',['-q',zip,'-d',target],{stdio:'ignore'})
    const installed=validateSkill(target)
    if(installed.errors.length || installed.name!==name || installed.version!==built.version ||
      installed.files.length!==built.entries.length ||
      built.entries.some(entry=>!readFileSync(join(target,entry.name)).equals(entry.data)))
      throw new Error('Installed public skill does not match canonical package.')
    console.log(name+'@'+built.version+': independent ZIP extraction and isolated manual install verified')
  }
  console.log(names.length+' portable packages; no external agent runtime or marketplace acceptance claimed.')
} finally { rmSync(scratch,{recursive:true,force:true}) }
