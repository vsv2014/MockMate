# MockMate marketing

Website-first campaign copy and publishing notes for MockMate. Current positioning: desktop-first interview preparation, structured practice, session review and career intelligence. Distinguish published installer features from newer source-only features. Existing campaign art and narrated walkthrough are earlier illustrative assets, not current product screenshots or testimonials. Capture new verified media only from a clean consented/synthetic test workspace. Check [`public/product-release.json`](../public/product-release.json) before publication.

Public landing page:

**https://mock-mate-theta-nine.vercel.app/landing.html**

## Canonical media

All source-controlled campaign/landing media lives in [`public/media/`](../public/media/). That directory is the single source of truth for website delivery and promo rendering.

Do not add duplicate video, image, audio, caption, transcript, or bundled ZIP copies under `marketing/`.

Current campaign copy remains here:

- `mockmate-post-copy.txt` — hook, caption, CTA, hashtags, alt text, and publishing note.

The full content-research and production prompt is in [`docs/MARKETING_CONTENT_PROMPT.md`](../docs/MARKETING_CONTENT_PROMPT.md).
The repeatable media workflow and compliance contract are in [`docs/MEDIA_PRODUCTION_PLAN.md`](../docs/MEDIA_PRODUCTION_PLAN.md).

## Generated outputs

Promo renders and downloadable bundles belong under `artifacts/marketing/`, which is gitignored. Generate fresh artifacts from the canonical `public/media/` inputs rather than storing snapshots in Git.

## Publishing notes

The people shown are illustrative AI-generated campaign visuals, not customers or testimonials. The sample question in the video is illustrative, not a product screenshot or a promise that every session asks that exact question. Verify current setup, feature availability, and download options on the landing page before publishing.
