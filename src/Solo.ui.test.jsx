import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import Solo from './Solo.jsx'
import SoloFeedback from './SoloFeedback.jsx'

describe('Solo practice layout', () => {
  it('puts the ready Kit start action above the optional materials and playbook editors', () => {
    const markup = renderToStaticMarkup(<Solo
      kitId="synthetic-kit"
      kitName="Canary rollout practice"
      initialProfile={{ targetRole: 'Platform engineer' }}
    />)

    expect(markup).toContain('Canary rollout practice')
    expect(markup.indexOf('Begin interview')).toBeLessThan(markup.indexOf('Your materials'))
    expect(markup).toMatch(/<details\b[^>]*><summary\b[^>]*>Your materials<\/summary>/)
    expect(markup).not.toMatch(/<details\b[^>]*\bopen=""[^>]*><summary\b[^>]*>Your materials<\/summary>/)
    expect(markup).toMatch(/<details\b[^>]*><summary\b[^>]*>Interview playbook<\/summary>/)
  })

  it('opens the materials editor when practice lacks grounding', () => {
    const markup = renderToStaticMarkup(<Solo kitId="empty-kit" initialProfile={{}} />)

    expect(markup).toMatch(/<button\b[^>]*\bdisabled=""[^>]*>Begin interview<\/button>/)
    expect(markup).toMatch(/<details\b[^>]*\bopen=""[^>]*><summary\b[^>]*>Your materials<\/summary>/)
  })

  it('keeps the next practice action before the detailed feedback while retaining the report', () => {
    const report = { overallScore: 78, summary: 'Explain the rollback threshold.', strengths: ['Clear comparison'], improvements: ['Name the limit.'] }
    const markup = renderToStaticMarkup(<SoloFeedback report={report} onAgain={() => {}} />)

    expect(markup).toContain('Explain the rollback threshold.')
    expect(markup).toContain('Clear comparison')
    expect(markup.indexOf('Practice again')).toBeLessThan(markup.indexOf('Clear comparison'))
    expect(markup).toContain('Copy feedback')
  })
})

it('fails closed when saved rehearsal feedback is corrupt',()=>{
  const report={rehearsal:{contractVersion:'1.0.0',comparison:{afterScore:100}},overallScore:100}
  const markup=renderToStaticMarkup(<SoloFeedback report={report} onAgain={()=>{}}/>)
  expect(markup).toContain('No score is displayed')
  expect(markup).not.toContain('100%')
})

it('disables the rehearsal next-exercise action while retry persistence is pending',()=>{
  const markup=renderToStaticMarkup(<SoloFeedback report={{rehearsal:{}}} onAgain={()=>{}} onAgainLabel="Next exercise" onAgainDisabled />)
  expect(markup).toMatch(/<button\b[^>]*\bdisabled=""[^>]*>Next exercise<\/button>/)
})
