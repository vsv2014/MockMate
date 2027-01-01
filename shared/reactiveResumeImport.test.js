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
