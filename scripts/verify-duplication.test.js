import { describe, expect, it } from 'vitest'
import { checkDuplicationBudget, normalizeSourceLines } from './verify-duplication.mjs'

function files(entries) {
  return new Map(Object.entries(entries))
}

function config() {
  return {
    version: 1,
    blockLines: 8,
    budget: {
      newExactFilePairs: 0,
      newBlockPairs: 0,
      approvedExactFilePairs: 0,
      approvedBlockPairs: 0,
    },
    allow: [],
  }
}

const sharedBlock = Array.from({ length: 8 }, (_, index) => `const shared${index} = ${index}`).join('\n')

describe('duplication budget fixtures', () => {
  it('ignores exact and block pairs already present in the merge base', () => {
    const source = `${sharedBlock}\nconst terminal = true\n`
    const current = files({ 'src/a.js': source, 'src/b.js': source })
    const result = checkDuplicationBudget(current, current, config())
    expect(result.newFindings).toEqual([])
    expect(result.errors).toEqual([])
  })

  it('fails a new byte-identical file pair', () => {
    const current = files({ 'src/a.js': 'one\ntwo\nthree\n', 'src/b.js': 'one\ntwo\nthree\n' })
    const base = files({ 'src/a.js': 'one\ntwo\nthree\n', 'src/b.js': 'different\n' })
    const result = checkDuplicationBudget(current, base, config())
    expect(result.counts.exactFile).toBe(1)
    expect(result.counts.block).toBe(0)
    expect(result.errors).toContain('new exact-file duplicate pairs 1 exceed budget 0')
    expect(result.unapproved[0]).toMatchObject({ kind: 'exact-file', files: ['src/a.js', 'src/b.js'] })
  })

  it('fails a new eight-line block pair without exact-file duplication', () => {
    const current = files({
      'src/a.js': `const beforeA = 0\n${sharedBlock}\nconst afterA = 1\n`,
      'src/b.js': `const beforeB = 9\n${sharedBlock}\nconst afterB = 8\n`,
    })
    const result = checkDuplicationBudget(current, files({}), config())
    expect(result.counts.exactFile).toBe(0)
    expect(result.counts.block).toBe(1)
    expect(result.errors).toContain('new eight-line block pairs 1 exceed budget 0')
    expect(result.unapproved[0].locations).toHaveLength(2)
  })

  it('normalizes indentation, blank lines, and full-line comments in blocks', () => {
    const formatted = sharedBlock.split('\n').map((line, index) => (
      index % 2 ? `  ${line}  \n// retained code follows\n` : `\n${line}\n`
    )).join('')
    const current = files({
      'src/a.js': sharedBlock,
      'src/b.js': formatted,
    })
    const result = checkDuplicationBudget(current, files({}), config())
    expect(result.counts.block).toBe(1)
    expect(normalizeSourceLines(formatted).map(line => line.text)).toEqual(
      normalizeSourceLines(sharedBlock).map(line => line.text),
    )
  })

  it('allows a registered new pair only with reason, owner, removal, and budget', () => {
    const current = files({ 'src/a.js': 'one\ntwo\nthree\n', 'src/b.js': 'one\ntwo\nthree\n' })
    const base = files({})
    const boundary = config()
    const initial = checkDuplicationBudget(current, base, boundary)
    const finding = initial.unapproved[0]
    boundary.allow.push({
      kind: finding.kind,
      files: [...finding.files].reverse(),
      hash: finding.hash,
      owner: 'Platform compatibility owner',
      reason: 'Intentional wire-compatible fixture',
      removal: 'Replace the copy with the canonical adapter in the next migration.',
    })
    expect(checkDuplicationBudget(current, base, boundary).errors)
      .toContain('approved exact-file pairs 1 exceed budget 0')

    boundary.budget.approvedExactFilePairs = 1
    const approved = checkDuplicationBudget(current, base, boundary)
    expect(approved.errors).toEqual([])
    expect(approved.counts.approvedExactFile).toBe(1)
    expect(approved.unapproved).toEqual([])

    boundary.allow[0].removal = ''
    expect(checkDuplicationBudget(current, base, boundary).errors)
      .toEqual(expect.arrayContaining([expect.stringContaining('needs removal')]))
  })

  it('rejects stale allowances and approved block pairs over budget', () => {
    const current = files({
      'src/a.js': `const beforeA = 0\n${sharedBlock}\nconst afterA = 1\n`,
      'src/b.js': `const beforeB = 9\n${sharedBlock}\nconst afterB = 8\n`,
    })
    const boundary = config()
    const initial = checkDuplicationBudget(current, files({}), boundary)
    const block = initial.unapproved.find(finding => finding.kind === 'block')
    boundary.allow.push({
      kind: block.kind,
      files: block.files,
      hash: block.hash,
      owner: 'Test owner',
      reason: 'Deliberate protocol fixture',
      removal: 'Import the shared fixture instead.',
    })
    boundary.budget.approvedBlockPairs = 1
    const approved = checkDuplicationBudget(current, files({}), boundary)
    expect(approved.errors).toEqual([])
    expect(approved.counts.approvedBlock).toBe(1)

    boundary.budget.approvedBlockPairs = 0
    expect(checkDuplicationBudget(current, files({}), boundary).errors)
      .toContain('approved block pairs 1 exceed budget 0')

    const stale = checkDuplicationBudget(current, current, boundary)
    expect(stale.errors).toEqual(expect.arrayContaining([expect.stringContaining('stale duplication allowance')]))
  })

  it('does not permit changing the eight-line policy or negative budgets', () => {
    const boundary = config()
    boundary.blockLines = 20
    boundary.budget.newBlockPairs = -1
    expect(checkDuplicationBudget(files({}), files({}), boundary).errors).toEqual(expect.arrayContaining([
      'duplication blockLines must remain 8',
      'duplication budget.newBlockPairs must be a non-negative integer',
    ]))
  })

  it('does not permit unapproved budget headroom to bypass a finding', () => {
    const boundary = config()
    boundary.budget.newExactFilePairs = 1
    boundary.budget.newBlockPairs = 1
    expect(checkDuplicationBudget(files({}), files({}), boundary).errors).toEqual(expect.arrayContaining([
      'duplication budget.newExactFilePairs must remain 0; register an owned allowance instead',
      'duplication budget.newBlockPairs must remain 0; register an owned allowance instead',
    ]))
  })
})
