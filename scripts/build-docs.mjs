#!/usr/bin/env node
// Build the MockMate documentation site into public/docs/ from docs/guide/*.md.
//
// Zero dependencies (plain Node >= 18): a deliberately small Markdown subset —
// headings, paragraphs, lists, tables, fenced code, blockquotes/callouts,
// hr, and inline code/links/bold/italic. Keep guide sources inside that subset
// (see docs/DOCUMENTATION.md). Run: npm run docs:build
//
// Output (committed, served by Vite/Vercel from public/):
//   public/docs/index.html          home (hero, search, cards)
//   public/docs/<slug>.html         one page per manifest entry
// Assets public/docs/assets/docs.css|docs.js are hand-maintained, not generated.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'public', 'docs');
const REPO = 'https://github.com/vsv2014/MockMate';

/* Simple stroke icons (24x24) for card tiles. */
const I = (inner) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
const ICONS = {
  download: I('<path d="M12 3v12"/><path d="m7 11 5 5 5-5"/><path d="M4 21h16"/>'),
  key: I('<circle cx="8" cy="15" r="4.5"/><path d="m11.5 11.5 8-8"/><path d="M17 5l2.5 2.5"/>'),
  target: I('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/>'),
  mic: I('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0"/><path d="M12 18v3"/>'),
  radio: I('<circle cx="12" cy="12" r="1.6" fill="currentColor"/><path d="M8.5 15.5a5 5 0 0 1 0-7"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M6 18a9 9 0 0 1 0-12"/><path d="M18 6a9 9 0 0 1 0 12"/>'),
  file: I('<path d="M6 2h9l5 5v15H6z"/><path d="M15 2v5h5"/><path d="M9 12h6"/><path d="M9 16h6"/>'),
  briefcase: I('<rect x="3" y="8" width="18" height="12" rx="2"/><path d="M9 8V6a3 3 0 0 1 3-3v0a3 3 0 0 1 3 3v2"/><path d="M3 13h18"/>'),
  plug: I('<path d="M9 2v6"/><path d="M15 2v6"/><path d="M6 8h12v3a6 6 0 0 1-12 0z"/><path d="M12 17v5"/>'),
  sparkles: I('<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z"/>'),
  phone: I('<rect x="7" y="2" width="10" height="20" rx="2.5"/><path d="M11 18.5h2"/>'),
  shield: I('<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="m9 12 2 2 4-4"/>'),
  wrench: I('<path d="M14.5 6.5a4 4 0 0 1 5.6-3.4L17 6.2l1.8 1.8 3.1-3.1a4 4 0 0 1-5.4 4.6L7 19a2.1 2.1 0 0 1-3-3z"/>'),
  help: I('<circle cx="12" cy="12" r="9.5"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.4 2.3c-.6.3-.9.7-.9 1.5"/><circle cx="12" cy="17" r=".6" fill="currentColor"/>'),
  code: I('<path d="m8 8-4 4 4 4"/><path d="m16 8 4 4-4 4"/>'),
};

/* Manifest: slug, sidebar group, title, one-line card description, source md. */
const PAGES = [
  { slug: 'getting-started', group: 'Getting started', title: 'Get MockMate', icon: 'download', source: 'docs/guide/getting-started.md', desc: 'Download the Windows preview, verify the checksum, and check platform availability.' },
  { slug: 'ai-keys', group: 'Getting started', title: 'AI keys & models', icon: 'key', source: 'docs/guide/ai-keys.md', desc: 'BYOK vs Managed AI, where keys go, how Automatic picks a model, and the budget saver.' },
  { slug: 'first-interview-kit', group: 'Getting started', title: 'Your first Interview Kit', icon: 'target', source: 'docs/guide/first-interview-kit.md', desc: 'The core loop: build a role-specific Kit, practice in Solo, improve with evidence.' },
  { slug: 'solo-practice', group: 'Product guides', title: 'Solo practice', icon: 'mic', source: 'docs/guide/solo-practice.md', desc: 'Grounded rehearsal with typed or voice answers, hints, feedback, and retries.' },
  { slug: 'live-companion', group: 'Product guides', title: 'Live companion', icon: 'radio', source: 'docs/guide/live-companion.md', desc: 'Ready Room checks, live transcription and guidance, and the source-only recording design.' },
  { slug: 'resume-studio-and-jobs', group: 'Product guides', title: 'Resume Studio & Jobs', icon: 'briefcase', source: 'docs/guide/resume-studio-and-jobs.md', desc: 'Tailor your résumé per role, turn job descriptions into practice, and draft referrals.' },
  { slug: 'connected-sources', group: 'Product guides', title: 'Documents & connected sources', icon: 'plug', source: 'docs/guide/connected-sources.md', desc: 'Import local documents and reviewed connector material — selection controls retrieval.' },
  { slug: 'agent-skills', group: 'Reference', title: 'Agent Skills', icon: 'sparkles', source: 'docs/guide/agent-skills.md', desc: 'Nine standalone skills for your own AI agent — install, validate, and package.' },
  { slug: 'mobile-app', group: 'Reference', title: 'Mobile companion', icon: 'phone', source: 'docs/guide/mobile-app.md', desc: 'Private-beta status for Android and iOS, and the physical-device gates still open.' },
  { slug: 'security-and-privacy', group: 'Reference', title: 'Security & privacy', icon: 'shield', source: 'docs/guide/security-and-privacy.md', desc: 'Local-first keys and data, capture and recording boundaries, and responsible use.' },
  { slug: 'troubleshooting', group: 'Reference', title: 'Troubleshooting & diagnostics', icon: 'wrench', source: 'docs/guide/troubleshooting.md', desc: 'Symptom table for common issues, plus how to export redacted diagnostics.' },
  { slug: 'faq', group: 'Reference', title: 'FAQ', icon: 'help', source: 'docs/guide/faq.md', desc: 'Platforms, keys, recording, consent, and source-only features — answered directly.' },
  { slug: 'developers', group: 'Developers', title: 'For developers', icon: 'code', source: 'docs/guide/developers.md', desc: 'Workspace setup, verification commands, code ownership, and where the full record lives.' },
];
const GROUPS = ['Getting started', 'Product guides', 'Reference', 'Developers'];
const bySource = new Map(PAGES.map((p) => [p.source, p]));
const bySlug = new Map(PAGES.map((p) => [p.slug, p]));

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9\s-]/g, '').trim().replace(/\s+/g, '-').replace(/-+/g, '-');

/** Rewrite a markdown link target (relative to its source file) for the site. */
function rewriteLink(href, sourceRel) {
  if (!href || /^(https?:|mailto:|#|\/)/.test(href)) return href;
  const [p, anchor] = href.split('#');
  if (!p) return href;
  const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(sourceRel), p));
  const page = bySource.get(resolved);
  if (page) return page.slug + '.html' + (anchor ? '#' + anchor : '');
  if (p.endsWith('.md') || p.endsWith('.json') || p.endsWith('.html')) {
    return `${REPO}/blob/main/${resolved}` + (anchor ? '#' + anchor : '');
  }
  return `${REPO}/blob/main/${resolved}` + (anchor ? '#' + anchor : '');
}

function inlineMd(text, sourceRel) {
  const codeSpans = [];
  let t = esc(text);
  t = t.replace(/`([^`]+)`/g, (_, c) => { codeSpans.push(c); return `\u0000${codeSpans.length - 1}\u0000`; });
  t = t.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, src) => `<img src="${esc(rewriteLink(src, sourceRel))}" alt="${alt}" loading="lazy">`);
  t = t.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) => {
    const url = rewriteLink(href.replace(/&amp;/g, '&'), sourceRel);
    const ext = /^https?:/.test(url) ? ' target="_blank" rel="noopener"' : '';
    return `<a href="${esc(url)}"${ext}>${label}</a>`;
  });
  t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  t = t.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  t = t.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  t = t.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codeSpans[Number(i)]}</code>`);
  return t;
}

const CALLOUTS = {
  NOTE: ['note', 'Note'],
  TIP: ['tip', 'Tip'],
  WARNING: ['warning', 'Warning'],
  IMPORTANT: ['important', 'Important'],
};

/** Render one markdown source to { bodyHtml, toc, lede } (first H1 stripped). */
function renderMarkdown(md, sourceRel) {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const out = [];
  const toc = [];
  const seenIds = new Map();
  const headingId = (text) => {
    let base = slugify(text.replace(/[*_`]/g, '')) || 'section';
    const n = seenIds.get(base) || 0;
    seenIds.set(base, n + 1);
    return n ? `${base}-${n}` : base;
  };
  let lede = '';
  let i = 0;
  let firstHeading = true;

  const isBlockStart = (l) => /^(#{1,6}\s|```|---+\s*$|\s*\|.*\|\s*$|\s*[-*+]\s|\s*\d+\.\s|>\s?)/.test(l);

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }

    // Fenced code
    const fence = line.match(/^```(\S*)\s*$/);
    if (fence) {
      const buf = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) buf.push(lines[i++]);
      i++;
      const lang = fence[1] || 'text';
      out.push(`<div class="codeblock"><div class="cb-head"><span class="cb-lang">${esc(lang)}</span><button type="button" class="cb-copy">Copy</button></div><pre><code>${esc(buf.join('\n'))}\n</code></pre></div>`);
      continue;
    }

    // Headings
    const h = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (h) {
      const level = h[1].length;
      const text = h[2];
      i++;
      if (firstHeading && level === 1) { firstHeading = false; continue; }
      firstHeading = false;
      const id = headingId(text);
      if (level === 2 || level === 3) toc.push({ id, level, text: text.replace(/[*_`]/g, '') });
      out.push(`<h${level} id="${id}">${inlineMd(text, sourceRel)}</h${level}>`);
      continue;
    }
    firstHeading = false;

    // Horizontal rule
    if (/^---+\s*$/.test(line)) { out.push('<hr>'); i++; continue; }

    // Table
    if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1]) && lines[i + 1].includes('-')) {
      const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const head = cells(line);
      i += 2;
      const rows = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(cells(lines[i++]));
      const thead = head.map((c) => `<th>${inlineMd(c, sourceRel)}</th>`).join('');
      const tbody = rows.map((r) => `<tr>${r.map((c) => `<td>${inlineMd(c, sourceRel)}</td>`).join('')}</tr>`).join('');
      out.push(`<div class="table-wrap"><table><thead><tr>${thead}</tr></thead><tbody>${tbody}</tbody></table></div>`);
      continue;
    }

    // Blockquote / callout
    if (/^>\s?/.test(line)) {
      const buf = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^>\s?/, ''));
      const joined = buf.join('\n').trim();
      const call = joined.match(/^\[!(NOTE|TIP|WARNING|IMPORTANT)\]\s*\n?([\s\S]*)$/);
      if (call) {
        const [cls, label] = CALLOUTS[call[1]];
        out.push(`<div class="callout callout-${cls}"><div class="co-title">${label}</div>${renderBlocks(call[2], sourceRel)}</div>`);
      } else {
        out.push(`<blockquote>${renderBlocks(joined, sourceRel)}</blockquote>`);
      }
      continue;
    }

    // Lists (one nesting level)
    if (/^\s*([-*+]|\d+\.)\s/.test(line)) {
      const ordered = /^\s*\d+\.\s/.test(line);
      const items = [];
      while (i < lines.length) {
        const l = lines[i];
        const item = l.match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
        if (item) {
          items.push({ indent: item[1].length, text: item[3] });
          i++;
        } else if (/^\s{2,}\S/.test(l) && items.length) {
          items[items.length - 1].text += ' ' + l.trim();
          i++;
        } else break;
      }
      out.push(renderList(items, ordered, sourceRel));
      continue;
    }

    // Paragraph
    const buf = [line.trim()];
    i++;
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) buf.push(lines[i++].trim());
    const html = inlineMd(buf.join(' '), sourceRel);
    if (!lede && !/^<h/.test(out[out.length - 1] || '') && out.length === 0) lede = buf.join(' ').replace(/\*\*|[_`]/g, '');
    out.push(`<p>${html}</p>`);
  }
  return { body: out.join('\n'), toc, lede };
}

/** Render paragraphs inside callouts/blockquotes (no nested block parsing). */
function renderBlocks(text, sourceRel) {
  return text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)
    .map((p) => `<p>${inlineMd(p.replace(/\n/g, ' '), sourceRel)}</p>`).join('');
}

function renderList(items, ordered, sourceRel) {
  const tag = ordered ? 'ol' : 'ul';
  let html = `<${tag}>`;
  let nested = false;
  for (const item of items) {
    if (item.indent >= 2 && !nested) { html += `<${tag}>`; nested = true; }
    if (item.indent < 2 && nested) { html += `</${tag}>`; nested = false; }
    if (item.indent >= 2 && items.indexOf(item) > 0 && items[items.indexOf(item) - 1].indent < 2) {
      // first child of a nested list follows its parent <li>
    }
    html += `<li>${inlineMd(item.text, sourceRel)}`;
    if (item.indent < 2) html += '</li>';
  }
  if (nested) html += `</${tag}>`;
  html += `</${tag}>`;
  // Close any <li> left open before a nested list by simple repair pass is overkill;
  // browsers tolerate the structure, and our guides use flat lists.
  return html;
}

/* ---------- Page templates ---------- */
const themeInit = `<script>(function(){try{var s=localStorage.getItem('mm-theme');if(s==='dark'||(!s&&window.matchMedia('(prefers-color-scheme: dark)').matches))document.documentElement.setAttribute('data-theme','dark');}catch(e){}})();</script>`;

function sidebarNav(activeSlug) {
  let html = '';
  for (const group of GROUPS) {
    html += `<h4>${group}</h4>`;
    for (const p of PAGES.filter((x) => x.group === group)) {
      const active = p.slug === activeSlug ? ' class="active" aria-current="page"' : '';
      html += `<a href="${p.slug}.html"${active} data-group="${esc(p.group)}" data-title="${esc(p.title)}" data-search="${esc((p.title + ' ' + p.desc + ' ' + p.group).toLowerCase())}">${esc(p.title)}</a>`;
    }
  }
  html += `<h4>More from MockMate</h4>
    <a href="/landing.html">Website</a>
    <a href="/download.html">Download</a>
    <a href="/pricing.html">Pricing</a>
    <a href="/trust.html">Trust &amp; security</a>
    <a href="/roadmap.html">Roadmap</a>
    <a href="/changelog.html">Changelog</a>
    <a href="${REPO}" target="_blank" rel="noopener">GitHub repository</a>`;
  return html;
}

function topbar() {
  return `<header class="topbar">
    <button class="menu-btn" id="menu-btn" type="button" aria-label="Toggle documentation navigation" aria-expanded="false">☰</button>
    <a class="brand" href="index.html"><img src="/icon.svg" alt="" width="30" height="30"><span>MockMate</span></a>
    <span class="docs-badge">Docs</span>
    <div class="search-wrap" role="search">
      <span class="sicon" aria-hidden="true">⌕</span>
      <input id="docs-search-input" type="search" placeholder="Search docs…" aria-label="Search documentation" autocomplete="off">
      <kbd>/</kbd>
      <div class="search-results" id="docs-search-results"></div>
    </div>
    <nav class="topnav" aria-label="MockMate">
      <a class="nl" href="/landing.html">Website</a>
      <a class="nl" href="${REPO}" target="_blank" rel="noopener">GitHub</a>
      <button class="theme-toggle" id="theme-toggle" type="button" aria-label="Toggle dark mode">◐</button>
      <a class="btn-download" href="https://github.com/vsv2014/MockMate/releases/tag/v1.7.0" id="docs-download" target="_blank" rel="noopener">↓ Windows preview</a>
    </nav>
  </header>`;
}

function siteFooter() {
  return `<footer class="site-foot">
    <a class="flogo" href="/landing.html"><img src="/icon.png" alt="" width="24" height="24">MockMate</a>
    <span>© 2026 MockMate</span>
    <nav aria-label="Footer">
      <a href="/roadmap.html">Roadmap</a><a href="/pricing.html">Pricing</a><a href="/trust.html">Trust</a><a href="/changelog.html">Changelog</a><a href="index.html">Documentation</a><a href="${REPO}/issues" target="_blank" rel="noopener">Report issue</a>
    </nav>
  </footer>`;
}

function shell({ title, desc, activeSlug, content, tocHtml }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(title)} — MockMate Docs</title>
<meta name="description" content="${esc(desc)}">
<meta name="theme-color" content="#f4f0e9">
<link rel="icon" href="/icon.png" type="image/png">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="stylesheet" href="/docs/assets/docs.css">
${themeInit}
</head>
<body>
<a class="skip-link" href="#main">Skip to content</a>
${topbar()}
<div class="scrim" id="docs-scrim"></div>
<div class="layout">
  <aside class="sidebar" id="docs-sidebar" aria-label="Documentation">
    <nav>${sidebarNav(activeSlug)}</nav>
    <div class="side-foot">Source v1.7.1 · Published installer v1.7.0 Windows preview.<br><a href="${REPO}/blob/main/docs/README.md" target="_blank" rel="noopener">Full documentation index →</a></div>
  </aside>
  <div class="main-col">
    <main id="main">${content}
      ${siteFooter()}
    </main>
  </div>
  <aside class="toc" aria-label="On this page">
    ${tocHtml || '<h4>On this page</h4><p class="toc-empty">No sections on this page.</p>'}
  </aside>
</div>
<script src="/docs/assets/docs.js" defer></script>
</body>
</html>
`;
}

function contentPage(page, rendered) {
  const idx = PAGES.indexOf(page);
  const prev = PAGES[idx - 1];
  const next = PAGES[idx + 1];
  const tocHtml = rendered.toc.length
    ? `<h4>On this page</h4>` + rendered.toc.map((t) => `<a href="#${t.id}" class="${t.level === 3 ? 'lvl3' : ''}">${esc(t.text)}</a>`).join('')
    : '';
  const pager = `<nav class="pager" aria-label="Page navigation">
    ${prev ? `<a href="${prev.slug}.html"><span class="p-dir">← Previous</span><span class="p-title">${esc(prev.title)}</span></a>` : '<a class="spacer" aria-hidden="true" tabindex="-1"></a>'}
    ${next ? `<a class="next" href="${next.slug}.html"><span class="p-dir">Next →</span><span class="p-title">${esc(next.title)}</span></a>` : '<a class="spacer" aria-hidden="true" tabindex="-1"></a>'}
  </nav>`;
  const content = `
    <div class="crumbs"><a href="index.html">Documentation</a><span aria-hidden="true">/</span><span>${esc(page.group)}</span></div>
    <article class="article">
      <h1>${esc(page.title)}</h1>
      <p class="lede">${esc(page.desc)}</p>
      ${rendered.body}
      <div class="page-meta">
        <span>Built from <a href="${REPO}/blob/main/${page.source}" target="_blank" rel="noopener">${esc(page.source)}</a></span>
        <span aria-hidden="true">·</span>
        <a href="${REPO}/issues/new" target="_blank" rel="noopener">Suggest an edit / report an issue</a>
      </div>
    </article>
    ${pager}`;
  return shell({ title: page.title, desc: page.desc, activeSlug: page.slug, content, tocHtml });
}

function homePage() {
  const quick = [
    { step: 'Step 1 · Install', page: bySlug.get('getting-started'), text: 'Get the unsigned Windows preview, verify its checksum, and understand platform availability.' },
    { step: 'Step 2 · Keys', page: bySlug.get('ai-keys'), text: 'Add your own provider key in Settings — one free Gemini key plus Deepgram covers everything.' },
    { step: 'Step 3 · Practice', page: bySlug.get('first-interview-kit'), text: 'Build an Interview Kit, rehearse in Solo, and review feedback on what you actually said.' },
  ];
  const quickHtml = quick.map((q) => `
      <a class="quick-card" href="${q.page.slug}.html" data-group="${esc(q.page.group)}" data-title="${esc(q.page.title)}" data-search="${esc((q.page.title + ' ' + q.text).toLowerCase())}">
        <span class="qc-step">${q.step}</span><h3>${esc(q.page.title)}</h3><p>${esc(q.text)}</p>
      </a>`).join('');

  const sections = GROUPS.map((group) => {
    const cards = PAGES.filter((p) => p.group === group).map((p) => `
      <a class="doc-card" href="${p.slug}.html" data-group="${esc(p.group)}" data-title="${esc(p.title)}" data-search="${esc((p.title + ' ' + p.desc + ' ' + p.group).toLowerCase())}">
        <span class="icon-tile">${ICONS[p.icon] || ''}</span>
        <span><h3>${esc(p.title)}</h3><p>${esc(p.desc)}</p></span>
      </a>`).join('');
    return `<div class="section-head"><h2>${esc(group)}</h2></div><div class="card-grid">${cards}</div>`;
  }).join('');

  const content = `
  <div class="home-hero">
    <img class="hero-mark" src="/icon.svg" alt="MockMate logo" width="76" height="76">
    <h1>MockMate documentation.<br><span class="hl">Prepare with evidence.</span></h1>
    <p class="sub">Guides for the desktop-first AI workspace for interview preparation, practice, session review, and career tools — in the same teal as the logo.</p>
    <div class="hero-actions">
      <a class="btn-download" href="getting-started.html">Start with Get MockMate →</a>
      <a class="btn-ghost" href="https://github.com/vsv2014/MockMate/releases/tag/v1.7.0" target="_blank" rel="noopener">↓ Windows preview (v1.7.0)</a>
      <a class="btn-ghost" href="/landing.html">Website</a>
    </div>
    <div class="hero-search" role="search">
      <span class="sicon" aria-hidden="true">⌕</span>
      <input id="hero-search-input" type="search" placeholder="Search guides… try “keys”, “live”, or “resume”" aria-label="Search documentation" autocomplete="off">
      <kbd>/</kbd>
      <div class="search-results" id="hero-search-results"></div>
    </div>
    <div class="status-strip">
      <span><strong>Published:</strong> v1.7.0 unsigned Windows x64 preview · BYOK · manual updates</span>
      <span><strong>Source:</strong> v1.7.1 — newer features are labelled source-only where they appear</span>
    </div>
  </div>
  <div class="quick-grid">${quickHtml}</div>
  ${sections}
  <p class="no-results" id="no-results">No guides match your search. Try “keys”, “solo”, “live”, or browse the sections above.</p>
  <div class="page-meta">
    <span>Looking for engineering records, dated reviews, or fundraising material?</span>
    <a href="${REPO}/blob/main/docs/README.md" target="_blank" rel="noopener">Full documentation index →</a>
  </div>`;
  return shell({
    title: 'Documentation home',
    desc: 'MockMate documentation — install, AI keys, Solo and Live practice, Resume Studio, Skills, security, troubleshooting, and developer guides.',
    activeSlug: '',
    content,
    tocHtml: `<h4>On this page</h4><p class="toc-empty">Use a card above, or press <kbd>/</kbd> to search.</p>`,
  });
}

/* ---------- Build ---------- */
fs.mkdirSync(outDir, { recursive: true });
const written = [];
for (const page of PAGES) {
  const srcPath = path.join(root, page.source);
  if (!fs.existsSync(srcPath)) throw new Error(`Missing guide source: ${page.source}`);
  const rendered = renderMarkdown(fs.readFileSync(srcPath, 'utf8'), page.source);
  const out = path.join(outDir, `${page.slug}.html`);
  fs.writeFileSync(out, contentPage(page, rendered));
  written.push(path.relative(root, out));
}
fs.writeFileSync(path.join(outDir, 'index.html'), homePage());
written.push(path.relative(root, path.join(outDir, 'index.html')));
console.log(`Built ${written.length} docs pages:`);
written.forEach((f) => console.log('  ' + f));
