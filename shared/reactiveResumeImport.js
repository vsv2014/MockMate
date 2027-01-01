// Local text interoperability for user-provided Reactive Resume JSON exports.
// No provider credentials, network, embedded HTML rendering, or template import.
export const MAX_RESUME_JSON_BYTES = 1024 * 1024;
export const MAX_IMPORTED_RESUME_CHARS = 40_000;

const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function plain(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/<(script|style|iframe|object)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<\/(p|div|li|h[1-6])\s*>|<br\s*\/?\s*>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '• ')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (whole, name) => {
      if (name[0] !== '#') return entities[name.toLowerCase()] ?? whole;
      const cp = name[1].toLowerCase() === 'x' ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
      return cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : '';
    })
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ').replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n').trim();
}
const visible = value => object(value) && value.hidden !== true && value.visible !== false;
const joined = values => values.map(plain).filter(Boolean).join(' · ');
const list = values => Array.isArray(values) ? values.map(plain).filter(Boolean).join(', ') : plain(values);
const dates = row => plain(row.period) || plain(row.date) || plain(row.dates?.raw)
  || joined([row.startDate || row.dates?.start, row.endDate || row.dates?.end || (row.dates?.present === true ? 'Present' : '')]);

const sections = {
  experience: ['Experience', ['position', 'company', 'location']],
  education: ['Education', ['degree', 'studyType', 'area', 'institution', 'school', 'grade', 'score', 'location']],
  projects: ['Projects', ['name', 'title']],
  skills: ['Skills', ['name', 'level']],
  certifications: ['Certifications', ['name', 'issuer']],
  awards: ['Awards', ['title', 'awarder']],
  publications: ['Publications', ['name', 'publisher']],
  volunteer: ['Volunteer', ['position', 'organization', 'location']],
  languages: ['Languages', ['language', 'name', 'fluency', 'level']],
  interests: ['Interests', ['name']],
};

function sectionRows(section, name) {
  if (!visible(section)) return [];
  const rows = section.items;
  if (!Array.isArray(rows)) return [];
  if (rows.length > 1000) throw new Error('Too many résumé entries. Export a smaller résumé.');
  const [fallback, fields] = sections[name];
  const result = [];
  for (const row of rows) {
    if (!visible(row)) continue;
    const heading = joined([...fields.map(k => row[k]), dates(row)]);
    const details = [plain(row.description), plain(row.summary), plain(row.companyDescription), list(row.keywords), list(row.highlights)];
    if (Array.isArray(row.roles)) {
      if (row.roles.length > 1000) throw new Error('Too many résumé roles. Export a smaller résumé.');
      for (const role of row.roles.filter(visible)) details.push(joined([role.position, dates(role)]), plain(role.description));
    }
    const item = [heading, ...details.filter(Boolean)].filter(Boolean).join('\n');
    if (item) result.push(item);
  }
  return result.length ? [plain(section.title) || plain(section.name) || fallback.toUpperCase(), ...result] : [];
}

/** Returns career text, not a full visual/template round-trip. The preview must
 * be explicitly accepted before replacing locally stored profile text. */
export function parseReactiveResumeJSON(raw) {
  if (typeof raw !== 'string' || new TextEncoder().encode(raw).length > MAX_RESUME_JSON_BYTES)
    throw new Error('Résumé JSON is too large. Choose a file under 1 MB.');
  let decoded;
  try { decoded = JSON.parse(raw.replace(/^\uFEFF/, '')); }
  catch { throw new Error('Choose a valid Reactive Resume JSON export.'); }
  const data = object(decoded?.data) ? decoded.data : decoded;
  if (!object(data) || !object(data.basics) || !object(data.sections)
      || !Object.keys(sections).some(key => object(data.sections[key])))
    throw new Error('Unsupported résumé JSON. Export a Reactive Resume document as JSON.');
  const base = data.basics;
  const blocks = [joined([base.name, base.headline, typeof base.location === 'string' ? base.location : ''])];
  const summary = data.summary ?? data.sections.summary;
  if (visible(summary) && plain(summary.content)) blocks.push(['SUMMARY', plain(summary.content)].join('\n'));
  for (const key of Object.keys(sections)) {
    const rows = sectionRows(data.sections[key], key);
    if (rows.length) blocks.push(rows.join('\n\n'));
  }
  const text = blocks.filter(Boolean).join('\n\n').trim();
  if (!text || text.length < 20) throw new Error('No usable visible career content found in this résumé.');
  if (text.length > MAX_IMPORTED_RESUME_CHARS) throw new Error('Résumé text is too long. Export a shorter résumé.');
  return { text, source: 'reactive-resume-json' };
}
