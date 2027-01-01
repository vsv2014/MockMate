import { test } from 'vitest';
import assert from 'node:assert/strict';
import { parseReactiveResumeJSON, MAX_RESUME_JSON_BYTES } from './reactiveResumeImport.js';

const fixture = () => ({
  basics: { name: 'Fictional Candidate', headline: 'Backend Engineer', email: 'private@example.test', phone: 'private phone' },
  summary: { content: '<p>Builds reliable services.</p>' },
  sections: {
    experience: { title: 'WORK', items: [
      { company: 'Example Co', position: 'Engineer', period: '2023–2026', description: '<ul><li>Implemented queues &amp; tests.</li></ul>' },
      { company: 'Hidden Employer', hidden: true }
    ] },
    skills: { items: [{ name: 'Node.js', keywords: ['MongoDB', 'TypeScript'] }] },
    certifications: { hidden: true, items: [{ name: 'Hidden Certificate' }] },
    education: { items: [{ school: 'Example School', degree: 'BTech' }] }
  },
  metadata: { secret: 'not visible' }, picture: { url: 'https://example.test/image' }
});

test('imports visible career content deterministically, not contact information or design metadata', () => {
  const result = parseReactiveResumeJSON(JSON.stringify(fixture()));
  assert.equal(result.source, 'reactive-resume-json');
  for (const v of ['Fictional Candidate','Example Co','Implemented queues & tests.', 'Node.js','TypeScript','Example School']) assert.ok(result.text.includes(v), v);
  for (const v of ['private@example.test','private phone','Hidden Employer','Hidden Certificate','not visible','https://','<li>']) assert.ok(!result.text.includes(v), v);
});
test('supports wrapper and v4 visible/summary content without invented dates', () => {
  const data = fixture();
  delete data.summary;
  data.sections.summary = { visible:true, content:'Former platform engineer' };
  data.sections.experience.items.push({ visible:false, company:'Old hidden' });
  data.sections.experience.items.push({ company:'Second example', position:'Developer', dates:{start:'2025', present:true}, roles:[{position:'Lead',description:'Documented API changes'}] });
  const {text} = parseReactiveResumeJSON(JSON.stringify({data}));
  assert.match(text, /Former platform engineer/); assert.match(text,/2025 · Present/); assert.match(text,/Documented API changes/); assert.doesNotMatch(text,/Old hidden/);
});
test('rejects wrong, malformed, empty, oversized and too-long exports without returning raw input', () => {
  for (const v of ['{broken', '[]', '{"basics":{"name":"x"},"sections":{}}', 'x'.repeat(MAX_RESUME_JSON_BYTES+1)]) {
    assert.throws(() => parseReactiveResumeJSON(v));
  }
  const data=fixture(); data.sections.experience.items[0].description='a'.repeat(40_001);
  assert.throws(()=>parseReactiveResumeJSON(JSON.stringify(data)), /too long/);
});
test('does not interpret executable markup or follow embedded URLs', () => {
  const data=fixture();
  data.summary.content='<script>secret</script><p>Hello <img src=x onerror=bad()>world.</p>';
  const {text}=parseReactiveResumeJSON(JSON.stringify(data));
  assert.match(text,/Hello world/); assert.doesNotMatch(text,/secret|onerror/);
});
test('excludes hidden candidate basics while preserving visible sections', () => {
  const data=fixture();
  data.basics.hidden=true;
  const {text}=parseReactiveResumeJSON(JSON.stringify(data));
  assert.doesNotMatch(text,/Fictional Candidate|Backend Engineer/);
  assert.match(text,/Example Co/);

  const onlyHidden={
    basics:{name:'Hidden Candidate',hidden:true},
    sections:{experience:{items:[{company:'Hidden Employer',hidden:true}]}},
  };
  assert.throws(()=>parseReactiveResumeJSON(JSON.stringify(onlyHidden)),/No usable visible career content/);
});

test('imports current typed career sections, including title-only certificates and publications, and legacy custom career entries', () => {
  const data = {
    basics: {},
    sections: {
      certifications: { items: [{ title: 'Current training credential' }] },
      publications: { items: [{ title: 'Current publication title' }] },
      custom: {
        references: { name: 'References', items: [{ name: 'Private legacy reference' }] },
        unrelated: { name: 'Unknown', items: [{ name: 'Private legacy unknown' }] },
        letters: { name: 'Cover Letters', items: [{ name: 'Private legacy letter' }] },
        learning: { name: 'Training', visible: true, items: [
          { name: 'Legacy custom course', description: 'Completed coursework', date: '2024', visible: true },
          { name: 'Hidden legacy entry', visible: false },
        ] },
      },
    },
    customSections: [
      { type: 'summary', title: 'Specialization', items: [{ content: '<p>Supported data pipelines.</p>' }] },
      { type: 'experience', title: 'Additional experience', items: [{ company: 'Example Lab', position: 'Engineer' }] },
      { type: 'skills', title: 'Languages and tools', items: [{ name: 'TypeScript', level: 4 }] },
      { type: 'summary', hidden: true, items: [{ content: 'Hidden modern summary' }] },
      { type: 'summary', items: [{ content: 'Hidden modern item', hidden: true }] },
      { type: 'references', items: [{ name: 'Private reference', phone: 'private' }] },
      { type: 'cover-letter', items: [{ content: 'Private letter' }] },
      { type: 'unknown', items: [{ content: 'Unrecognized payload' }] },
    ],
  };
  const { text } = parseReactiveResumeJSON(JSON.stringify(data));
  for (const item of ['Current training credential', 'Current publication title', 'Training', 'Legacy custom course', 'Specialization',
    'Supported data pipelines.', 'Additional experience', 'Example Lab', 'TypeScript', 'Level 4/5']) assert.ok(text.includes(item), item);
  for (const item of ['Hidden legacy entry', 'Hidden modern summary', 'Hidden modern item', 'Private reference', 'Private letter', 'Unrecognized payload', 'Private legacy reference','Private legacy unknown','Private legacy letter']) {
    assert.ok(!text.includes(item), item);
  }
});

test('allows a recognized custom-only career export but rejects a contact-only or malformed custom export', () => {
  const custom = { basics: {}, sections: {}, customSections: [
    { type: 'summary', items: [{ content: 'A synthetic summary of career experience.' }] },
  ] };
  assert.match(parseReactiveResumeJSON(JSON.stringify(custom)).text, /synthetic summary/);
  assert.throws(() => parseReactiveResumeJSON(JSON.stringify({
    basics: {}, sections: {}, customSections: [{ type: 'references', items: [{ name: 'Contact only' }] }],
  })));
  assert.throws(() => parseReactiveResumeJSON(JSON.stringify({ basics: {}, sections: {}, customSections: 'unexpected' })));
});
