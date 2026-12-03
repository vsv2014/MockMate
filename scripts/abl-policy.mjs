#!/usr/bin/env node
// Local operator-only ABL management; no remote mutation endpoint.
import fs from 'node:fs'
import { currentAblPolicyStatus, listAblRevisions, applyAblRevision, rollbackAblRevision, previewAblRevision } from '../backend/src/ablRevisions.js'
import { MAX_REPLAY_FILE_BYTES } from '../shared/operationsReplay.js'

const [command, argument, flag, approvedDigest, ...extras] = process.argv.slice(2)
const requireApproval = () => {
  if (flag !== '--approve' || !/^[a-f0-9]{16}$/.test(approvedDigest || ''))
    throw new Error('Review with dry-run first, then explicitly pass --approve <currentDigest>')
  return approvedDigest
}
function readEvidence() {
  if (!extras.length) return null
  if (extras.length !== 2 || extras[0] !== '--evidence') throw new Error('Expected --evidence <review.json> after approval')
  const info = fs.statSync(extras[1])
  if (!info.isFile() || info.size > MAX_REPLAY_FILE_BYTES) throw new Error('Review evidence must be a JSON file up to 16 KiB')
  const text = fs.readFileSync(extras[1], 'utf8')
  if (Buffer.byteLength(text) > MAX_REPLAY_FILE_BYTES) throw new Error('Review evidence exceeds 16 KiB')
  return JSON.parse(text)
}
try {
  let output
  switch (command) {
    case 'status': output = { ...currentAblPolicyStatus(), revisions: process.env.MOCKMATE_ABL_PATH ? listAblRevisions() : [] }; break
    case 'dry-run':
      if (!argument) throw new Error('Usage: abl-policy dry-run /path/to/proposal.json')
      output = previewAblRevision(fs.readFileSync(argument, 'utf8')); break
    case 'apply':
      if (!argument) throw new Error('Usage: abl-policy apply /path/to/proposal.json --approve <currentDigest> [--evidence <review.json>]')
      output = applyAblRevision(fs.readFileSync(argument, 'utf8'), { expectedDigest: requireApproval(), reviewEvidence: readEvidence() }); break
    case 'rollback':
      if (!argument) throw new Error('Usage: abl-policy rollback rev-... --approve <currentDigest>')
      output = rollbackAblRevision(argument, { expectedDigest: requireApproval() }); break
    default: throw new Error('Usage: MOCKMATE_ABL_PATH=/private/config.json node scripts/abl-policy.mjs status|dry-run <candidate.json>|apply <candidate.json> --approve <digest>|rollback <revision> --approve <digest>')
  }
  console.log(JSON.stringify(output, null, 2))
} catch (error) {
  console.error(error?.message || 'Invalid ABL operation')
  process.exitCode = 1
}
