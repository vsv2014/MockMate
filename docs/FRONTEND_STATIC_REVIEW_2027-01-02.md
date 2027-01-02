# Public website: static accessibility and link review

Date: 2027-01-02 · Branch: `arena/b749afa9-mockmate`
Scope: step 3 of the 2027-01-02 brief — landing page and public docs pages: broken links, missing alt text, keyboard traps. **Static checks only.**

## 0. Why this is static

No browser exists in this sandbox: no `chromium`, `chromium-browser`, `google-chrome` or `firefox` binary is installed, and `npx playwright install chromium` resolves to `cdn.playwright.dev`, which is outside this environment's allowed hosts. So:

- no page was rendered, no layout was measured, no screenshot was taken;
- `public/docs/assets/docs.js` was exercised in a `vm` DOM fixture (the same harness `scripts/static-pages.test.js` already uses) — that proves keyboard *logic*, not rendering;
- **inline scripts were not moved out of `public/`**, exactly as instructed. The count is unchanged and re-measured below.

What follows is therefore a markup/CSS/asset review plus the new CI checks that lock it in.

## 1. What was checked, and the result

| Check | Method | Result |
| --- | --- | --- |
| Internal links and asset references on all 37 public pages | resolve `href`/`src` after stripping inline `<script>`/`<style>` bodies, query strings and fragments; fragments resolved against the target's ids | **0 broken after the fix** (2 before) |
| GitHub documentation links | 48 distinct `github.com/vsv2014/MockMate/blob|tree/main/...` paths compared against the `origin/main` tree | **0 missing** |
| External non-GitHub links | 11 absolute `mock-mate-theta-nine.vercel.app/...` plus `aced.io`, `hellointerview.com` | **not verified** — those hosts are outside the sandbox allowlist |
| `<img>` alt attribute | every `public/**/*.html`, markup only | **0 missing**; 39 intentional `alt=""` decorative images |
| Decorative inline SVG | 32 inline `<svg>` across 4 pages | **19 had no accessible-name handling → all 19 now `aria-hidden="true"`** |
| Inline event handler attributes | `\son[a-z]+="…"` outside scripts/styles | **0** — unchanged |
| Inline `<script>` blocks | same scan | **31 blocks on 29 pages** — reproduces the owner's figure exactly; unchanged by this work |
| Focus-trapping key handling | search for `Tab` / `keyCode 9` capture | **none** anywhere in `public/` |
| Modal keyboard behaviour | `public/landing.html:317` | dialog is `role="dialog" aria-modal="true" aria-labelledby`, closes on Escape and backdrop click |
| Skip link | `<main>` present with a nav above it | **18 pages had none → all 18 now have one** |
| Sitemap | 18 `<loc>` entries vs files on disk | **0 missing files** |
| Docs build determinism | `node scripts/build-docs.mjs` then `git status` | **byte-identical output**; the generated pages match the committed ones |

## 2. Findings and fixes

### 2.1 Anchors with no `href` (broken-link class)

`scripts/build-docs.mjs:337-338` emitted the pager placeholder as `<a class="spacer" aria-hidden="true" tabindex="-1"></a>` whenever a docs page had no previous/next entry, so `public/docs/developers.html` and `public/docs/getting-started.html` carried an anchor with no destination. The generator now emits `<span class="spacer" aria-hidden="true"></span>`; the pages were regenerated. The `.pager .spacer{visibility:hidden}` rule already targeted the class, so layout is unaffected — but that is a CSS reading, not a rendered check.

### 2.2 The closed mobile docs drawer was still focusable (real keyboard defect)

`public/docs/assets/docs.css:223` moved the drawer with `transform: translateX(-102%)` only. On a phone-width viewport every sidebar link stayed in the tab order while being off-screen: a keyboard user tabbed into an invisible panel with no way to see where the focus ring was. Fixed:

- CSS: the closed drawer gets `visibility:hidden`, `.sidebar.open` gets `visibility:visible`, with a matching transition delay so the slide animation still plays.
- `public/docs/assets/docs.js`: Escape now closes the drawer and returns focus to the `#menu-btn` trigger (it previously closed only on a scrim click or a link click).

Two unit tests cover the logic and one asserts the CSS contract — see §3.

### 2.3 No skip link on 18 of the public pages

Every marketing, guide, role and comparison page repeats the same navigation above its content, and only `landing.html` and the 12 docs pages offered a way past it. Added to all 18: `<a class="skip" href="#main">Skip to content</a>` as the first child of `<body>`, `id="main"` on the `<main>` element, and one CSS rule (off-screen until focused, `var(--paper,#fff)`-style fallbacks so pages without theme variables still render it). 33 of 37 pages now have a skip link; the four that do not are `dashboard.html`, `reset.html`, `verify.html` (no `<main>` — single-purpose utility pages) and `hr-demo.html` (no nav above the content).

### 2.4 Decorative SVGs were announced as unnamed graphics

19 inline icons in `landing.html`, `dashboard.html`, `reset.html` and `verify.html` sat next to their own text labels with no accessible-name handling, so assistive technology announced an extra unlabelled graphic per icon. Each now carries `aria-hidden="true"`. None of the 19 was the sole content of a link or button — checked individually before the change.

## 3. The checks are now CI-enforced

`scripts/public-pages.test.js` (new, 10 tests) asserts: no anchor without `href`; every internal link/asset/fragment resolves; every `<img>` has `alt`; every inline `<svg>` is decorative-hidden or `role="img"`; no inline event handler attribute survives in the markup; every page with a nav above its content has a working skip link; the docs drawer closes on Escape and returns focus; a closed drawer is out of the tab order in CSS.

Red/green was checked by mutating real files: a bad `href="/no-such-page.html"` in `pricing.html` → *"resolves every internal link and asset reference"* fails with `pricing.html: /no-such-page.html`; removing `aria-hidden` from three landing SVGs and the `trust.html` skip link → those two tests fail with the offending files named. All three mutations were then reverted.

Deliberately **not** asserted, because a fixture cannot prove them: focus-ring visibility, colour contrast, actual drawer animation, the modal's focus containment, and anything that needs layout.

## 4. Left alone on purpose

| Item | Why |
| --- | --- |
| 31 inline `<script>` blocks on 29 pages (the CSP blocker, audit P1-13) | Moving them out is exactly what needs a browser per the standing instruction. The count is now pinned by a test so it cannot drift silently, and `0` inline event attributes means an enforced CSP still only needs the script blocks moved. |
| Landing auth dialog focus management | Focus is not moved into the dialog on open and is not restored to the trigger on close. Correct fix needs a browser to verify focus order. |
| `public/reset.html:17` `input{outline:none}` | `input:focus` swaps the border colour, so a focus indicator exists but is weak. Changing focus visuals blind is not verifiable here. |
| `.js .reveal{opacity:0}` + IntersectionObserver | Content is invisible until it intersects. `<noscript>` and `prefers-reduced-motion` fallbacks already force it visible. Not a trap (nothing captures `Tab`); needs a real scroll test. |
| 11 absolute `mock-mate-theta-nine.vercel.app/...` URLs (canonicals, OG tags, cross-page links) | Those are the Vercel-hosted URLs; the hosting decision is audit P1-6/P1-11, an owner item. Rewriting them while the site is still served from there would break canonicals. |
| 23 pages absent from `sitemap.xml` (all docs pages, `landing.html`, `dashboard.html`, `investors.html`, `reset.html`, `verify.html`) | Looks deliberate (canonical `/` is the landing page), and sitemap scope is an SEO/marketing call, not a defect I should silently change. |
| `docs/` Markdown vs `public/docs/*.html` version strings | `public/docs/*` is generated from `docs/guide/*.md`; PR #233 (draft, not merged) is the release-metadata sync that owns those strings. Not touched here. |

## 5. Not verified

- **Any rendering.** No page was opened in a browser; no CSS was evaluated. The CSS-level claims above are readings of the stylesheet, plus one VM-executed script test.
- **Screen-reader behaviour.** `aria-hidden` on decorative icons is standard practice, but nothing here was read aloud by an AT.
- **External links to non-GitHub hosts**, listed in §1.
- **Keyboard behaviour at real viewport widths.** The drawer fix is asserted in the `max-width:760px` block; what happens between 761 px and 1024 px was not observed.
