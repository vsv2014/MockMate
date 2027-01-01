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
  certifications: ['Certifications', ['title', 'name', 'issuer']],
  awards: ['Awards', ['title', 'awarder']],
  publications: ['Publications', ['title', 'name', 'publisher']],
  volunteer: ['Volunteer', ['position', 'organization', 'location']],
  languages: ['Languages', ['language', 'name', 'fluency', 'level']],
  interests: ['Interests', ['name']],
};
const legacyCustom = ['Additional experience', ['name', 'location']];
// Legacy custom sections have no semantic type. Import only clear career
// headings, not arbitrary custom text that may contain contact/letter data.
const legacyCareerHeadings = new Set([
  'training', 'courses', 'coursework', 'professional development', 'work experience',
  'additional experience', 'volunteer experience', ...Object.values(sections).map(([title]) => title.toLowerCase()),
]);
const isCareerType = type => typeof type === 'string' && (type === 'summary' || Object.hasOwn(sections, type));
const sectionTitle = (section, fallback) => plain(section.title) || plain(section.name) || fallback.toUpperCase();
const levelLabel = row => Number.isInteger(row.level) && row.level >= 1 && row.level <= 5 ? 'Level ' + row.level + '/5' : '';

function sectionRows(section, name, schema = sections[name]) {
  if (!visible(section)) return [];
  const rows = section.items;
  if (!Array.isArray(rows)) return [];
  if (rows.length > 1000) throw new Error('Too many résumé entries. Export a smaller résumé.');
  const [fallback, fields] = schema;
  const result = [];
  for (const row of rows) {
    if (!visible(row)) continue;
    if (name === 'summary') {
      const content = plain(row.content);
      if (content) result.push(content);
      continue;
    }
    const heading = joined([...fields.map(k => row[k]), dates(row), ...(name === 'skills' || name === 'languages' ? [levelLabel(row)] : [])]);
    const details = [plain(row.description), plain(row.summary), plain(row.companyDescription), list(row.keywords), list(row.highlights)];
    if (Array.isArray(row.roles)) {
      if (row.roles.length > 1000) throw new Error('Too many résumé roles. Export a smaller résumé.');
      for (const role of row.roles.filter(visible)) details.push(joined([role.position, dates(role)]), plain(role.description));
    }
    const item = [heading, ...details.filter(Boolean)].filter(Boolean).join('\n');
    if (item) result.push(item);
  }
  return result.length ? [sectionTitle(section, fallback), ...result] : [];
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
      || !(Object.keys(sections).some(key => object(data.sections[key]))
        || object(data.sections.summary) || object(data.summary)
        || object(data.sections.custom)
        || (Array.isArray(data.customSections) && data.customSections.some(s => object(s) && isCareerType(s.type)))))
    throw new Error('Unsupported résumé JSON. Export a Reactive Resume document as JSON.');
  const base = data.basics;
  const blocks = visible(base)
    ? [joined([base.name, base.headline, typeof base.location === 'string' ? base.location : ''])]
    : [];
  const summary = data.summary ?? data.sections.summary;
  if (visible(summary) && plain(summary.content)) blocks.push([sectionTitle(summary, 'Summary'), plain(summary.content)].join('\n'));
  for (const key of Object.keys(sections)) {
    const rows = sectionRows(data.sections[key], key);
    if (rows.length) blocks.push(rows.join('\n\n'));
  }
  // Current exports have typed custom sections; v4 has a map of generic
  // custom entries. Keep known career fields only and never import contacts,
  // references, cover letters, links, or arbitrary custom metadata.
  const olderCustom = object(data.sections.custom) ? Object.values(data.sections.custom) : [];
  const currentCustom = Array.isArray(data.customSections) ? data.customSections : [];
  if (olderCustom.length + currentCustom.length > 1000) throw new Error('Too many résumé sections. Export a smaller résumé.');
  for (const section of olderCustom) {
    if (!object(section) || !legacyCareerHeadings.has(plain(section.name || section.title).toLowerCase())) continue;
    const rows = sectionRows(section, 'legacy-custom', legacyCustom);
    if (rows.length) blocks.push(rows.join('\n\n'));
  }
  for (const section of currentCustom) {
    if (!object(section) || !isCareerType(section.type)) continue;
    const schema = section.type === 'summary' ? ['Summary', []] : sections[section.type];
    const rows = sectionRows(section, section.type, schema);
    if (rows.length) blocks.push(rows.join('\n\n'));
  }
  const text = blocks.filter(Boolean).join('\n\n').trim();
  if (!text || text.length < 20) throw new Error('No usable visible career content found in this résumé.');
  if (text.length > MAX_IMPORTED_RESUME_CHARS) throw new Error('Résumé text is too long. Export a shorter résumé.');
  return { text, source: 'reactive-resume-json' };
}
