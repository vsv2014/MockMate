/* MockMate Docs interactions: theme (shared `mm-theme` key with landing.html),
   mobile sidebar, documentation search (top bar + home hero), TOC scroll-spy,
   and copy buttons on code blocks. Plain script, no dependencies. */
(function () {
  'use strict';

  /* ---- Theme toggle ---- */
  var toggle = document.getElementById('theme-toggle');
  var meta = document.querySelector('meta[name="theme-color"]');
  function syncMeta() {
    if (!meta) return;
    var dark = document.documentElement.getAttribute('data-theme') === 'dark';
    meta.content = dark ? '#050d12' : '#f4f0e9';
  }
  syncMeta();
  if (toggle) {
    toggle.addEventListener('click', function () {
      var dark = document.documentElement.getAttribute('data-theme') === 'dark';
      if (dark) document.documentElement.removeAttribute('data-theme');
      else document.documentElement.setAttribute('data-theme', 'dark');
      try { localStorage.setItem('mm-theme', dark ? 'light' : 'dark'); } catch (e) {}
      syncMeta();
    });
  }

  /* ---- Mobile sidebar ---- */
  var menuBtn = document.getElementById('menu-btn');
  var sidebar = document.getElementById('docs-sidebar');
  var scrim = document.getElementById('docs-scrim');
  function closeSidebar() {
    if (sidebar) sidebar.classList.remove('open');
    if (scrim) scrim.classList.remove('open');
    if (menuBtn) menuBtn.setAttribute('aria-expanded', 'false');
  }
  if (menuBtn && sidebar) {
    menuBtn.addEventListener('click', function () {
      var open = sidebar.classList.toggle('open');
      if (scrim) scrim.classList.toggle('open', open);
      menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
  }
  if (scrim) scrim.addEventListener('click', closeSidebar);
  /* Escape closes the mobile drawer and hands focus back to its trigger, so a
     keyboard user is never left inside an off-screen panel. */
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape' || !sidebar || !sidebar.classList.contains('open')) return;
    closeSidebar();
    if (menuBtn && typeof menuBtn.focus === 'function') menuBtn.focus();
  });
  if (sidebar) sidebar.addEventListener('click', function (e) { if (e.target.closest('a')) closeSidebar(); });

  /* ---- Search ---- */
  var PAGES = [];
  document.querySelectorAll('[data-search]').forEach(function (el) {
    PAGES.push({
      title: el.getAttribute('data-title') || el.textContent.trim(),
      group: el.getAttribute('data-group') || '',
      href: el.getAttribute('href') || '#',
      hay: (el.getAttribute('data-search') || '').toLowerCase()
    });
  });

  function safeHref(value) {
    var href = String(value || '#');
    try {
      var url = new URL(href, document.baseURI || window.location.href);
      return url.protocol === 'http:' || url.protocol === 'https:' ? href : '#';
    } catch (e) { return '#'; }
  }

  function bindSearch(input, resultsBox, onPick) {
    if (!input || !resultsBox) return;
    var current = -1;
    function render(q) {
      q = (q || '').trim().toLowerCase();
      if (!q) {
        resultsBox.classList.remove('open');
        resultsBox.textContent = '';
        current = -1;
        return;
      }
      var hits = PAGES.filter(function (p) { return p.hay.indexOf(q) !== -1; }).slice(0, 8);
      resultsBox.textContent = '';
      if (hits.length) {
        hits.forEach(function (p) {
          var link = document.createElement('a');
          link.href = safeHref(p.href);
          var group = document.createElement('span');
          group.className = 'r-group';
          group.textContent = p.group;
          var title = document.createElement('span');
          title.className = 'r-title';
          title.textContent = p.title;
          link.appendChild(group);
          link.appendChild(title);
          resultsBox.appendChild(link);
        });
      } else {
        var none = document.createElement('div');
        none.className = 'r-none';
        none.textContent = 'No docs match “' + q + '”.';
        resultsBox.appendChild(none);
      }
      resultsBox.classList.add('open');
      current = hits.length ? 0 : -1;
      markCurrent();
      if (onPick) onPick(hits);
    }
    function markCurrent() {
      var links = resultsBox.querySelectorAll('a');
      links.forEach(function (a, i) { a.classList.toggle('current', i === current); });
    }
    input.addEventListener('input', function () { render(input.value); });
    input.addEventListener('focus', function () { if (input.value.trim()) render(input.value); });
    input.addEventListener('keydown', function (e) {
      var links = resultsBox.querySelectorAll('a');
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!links.length) return;
        current = e.key === 'ArrowDown' ? Math.min(current + 1, links.length - 1) : Math.max(current - 1, 0);
        markCurrent();
      } else if (e.key === 'Enter') {
        if (links[current]) window.location.href = links[current].getAttribute('href');
      } else if (e.key === 'Escape') {
        resultsBox.classList.remove('open'); input.blur();
      }
    });
    document.addEventListener('click', function (e) {
      if (!resultsBox.contains(e.target) && e.target !== input) resultsBox.classList.remove('open');
    });
  }

  var topInput = document.getElementById('docs-search-input');
  var topResults = document.getElementById('docs-search-results');
  bindSearch(topInput, topResults);

  /* "/" focuses search from anywhere (Mintlify-style). */
  document.addEventListener('keydown', function (e) {
    var tag = (e.target && e.target.tagName) || '';
    if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(tag)) {
      var target = document.getElementById('hero-search-input') || topInput;
      var wrap = target && target.closest('.search-wrap,.hero-search');
      if (wrap && getComputedStyle(wrap).display === 'none') return;
      if (target) { e.preventDefault(); target.focus(); target.select(); }
    }
  });

  /* Home hero search also filters the card grid. */
  var heroInput = document.getElementById('hero-search-input');
  var heroResults = document.getElementById('hero-search-results');
  bindSearch(heroInput, heroResults, function (hits) {
    var q = heroInput.value.trim().toLowerCase();
    var anyVisible = false;
    document.querySelectorAll('.doc-card[data-search]').forEach(function (card) {
      var show = !q || card.getAttribute('data-search').toLowerCase().indexOf(q) !== -1;
      card.classList.toggle('hidden', !show);
      if (show) anyVisible = true;
    });
    document.querySelectorAll('.section-head').forEach(function (h) {
      var grid = h.nextElementSibling;
      var visible = grid ? grid.querySelectorAll('.doc-card:not(.hidden)').length : 0;
      h.style.display = visible ? '' : 'none';
      if (grid) grid.style.display = visible ? '' : 'none';
    });
    var none = document.getElementById('no-results');
    if (none) none.classList.toggle('show', !!q && !anyVisible);
  });

  /* ---- TOC scroll-spy ---- */
  var tocLinks = Array.prototype.slice.call(document.querySelectorAll('.toc a'));
  if (tocLinks.length && 'IntersectionObserver' in window) {
    var byId = {};
    tocLinks.forEach(function (a) { byId[a.getAttribute('href').slice(1)] = a; });
    var spy = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) {
          tocLinks.forEach(function (a) { a.classList.remove('current'); });
          var link = byId[en.target.id];
          if (link) link.classList.add('current');
        }
      });
    }, { rootMargin: '-70px 0px -70% 0px' });
    tocLinks.forEach(function (a) {
      var target = document.getElementById(a.getAttribute('href').slice(1));
      if (target) spy.observe(target);
    });
  }

  /* ---- Copy buttons on code blocks ---- */
  document.querySelectorAll('.codeblock').forEach(function (block) {
    var btn = block.querySelector('.cb-copy');
    var code = block.querySelector('code');
    if (!btn || !code) return;
    btn.addEventListener('click', function () {
      var done = function () {
        btn.textContent = 'Copied';
        setTimeout(function () { btn.textContent = 'Copy'; }, 1600);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(code.textContent).then(done, done);
      } else {
        var ta = document.createElement('textarea');
        ta.value = code.textContent; document.body.appendChild(ta);
        ta.select(); try { document.execCommand('copy'); } catch (e) {}
        document.body.removeChild(ta); done();
      }
    });
  });
})();
