# QA Report — News Uddan Admin Workflow V3

**Updated:** 2026-12-12  
**Scope:** isolated `/home/user/news-uddan-admin-workflow-v3` copy only.

## Result

The local V3 workflow passes syntax checks and the automated test suite. The original site, original ZIP and separate ad-fix candidate were not modified by this work. Nothing was deployed; no production settings, account credentials, live news data or Cloudflare bucket were changed.

## Changes and checks

- Added a manual thumbnail URL field to the Admin story form, with URL copy/open actions and preview. The Kapil preset now fills the exact user-provided headline and full story, the explicitly supplied मनोरंजन category and उत्तर प्रदेश state, and the bundled thumbnail URL. Those category/state values are set only when this preset is clicked; the blank form still keeps both optional fields blank. The UI asks the editor to verify details before publishing.
- Bundled `assets/kapil-panipuri-thumbnail.webp` (1376×768, 120,700 bytes; source PNG was about 2.1 MB) and added an allowlisted `/images/kapil-panipuri-thumbnail.webp` route. A temporary local integration test fetched the asset, checked the WebP MIME type, and attached it to a temporary story record with मनोरंजन/उत्तर प्रदेश and the supplied story text. This is **not** evidence of a live upload or published story.
- Kept the optional Cloudflare R2 thumbnail uploader OFF until valid bucket-scoped environment credentials are configured. Uploads are image-only and fail closed; R2 adapter tests use a mocked S3-compatible endpoint and do not validate a real account or bucket.
- Re-enabled the existing eight-slot prewritten template publisher in this isolated V3 build: default `AUTO_NEWS_ENABLED=1`, fresh settings `autoNews=1`, and the Render Blueprint explicitly opts in for a separate staging service. It is explicitly **not** a verified-current-headlines service. An integration test ran against a temporary child server with the environment flag omitted and verified the V3 opt-in default, eight IST slots, due-only publishing, and retry idempotence. Render Free sleep/ephemeral filesystem limitations mean exact timing and durable storage are not guaranteed.
- Corrected IST slot timestamps to absolute UTC instants so the configured slot clock does not depend on the host's timezone.
- No ad-serving code or ad files were intentionally changed. Existing ad markup regression tests pass in the isolated copy.

## Automated verification

- `node --check` passed for **23/23** root JavaScript files.
- `npm test`: **45 passed, 0 failed**.
- Tests include Admin form rendering and inline-script syntax, blank optional category/state handling, Kapil thumbnail serving/attachment, ad markup regression checks, R2 fail-closed/mocked paths, auto-publisher opt-in/slot/idempotence, and other existing V3 workflows.

## Not verified / not done

- No deployment, GitHub push, Cloudflare bucket/token creation, R2 credential test, live upload, live article save, or production publication occurred.
- The Kapil story is not present in any production site/data store. The Admin preset supplies the full story text the user provided, मनोरंजन/उत्तर प्रदेश, and thumbnail URL; an editor must review and press Save/Publish in the intended deployed environment.
- R2 remains unconfigured and OFF. Its free allowance is finite; overages may be billable. It stores photos only, not Render-hosted JSON/settings.
- The auto-publisher uses existing prewritten evergreen/template articles, not fresh reporting. It should not be described as current verified news. Admin setting may need to be turned ON manually if an existing settings file contains `autoNews=0`.
- Render Free may sleep and loses local filesystem data across relevant restarts/redeploys; this does not provide reliable scheduling or durable news storage.
- Video creation remains OFF behind the verified persistent-storage/FFmpeg/ffprobe gate. The existing module makes a silent still-thumbnail plus captions clip; it is not a full generative-AI video service and no video was generated or uploaded.

## Archive safety

The original `/home/user/News-Uddan-Admin-v2.zip` and separate `/home/user/News-Uddan-Admin-v2-Ads-Fix-Candidate.zip` remain untouched. The separate GitHub-ready archive for this release is `/home/user/News-Uddan-Admin-Workflow-v3-Autopilot-ON.zip`. Earlier V3 and original/ad-fix archives remain untouched. This package excludes `.env`, runtime `data/`, private backups, dependencies/caches, uploads and secrets. It includes the compressed Kapil thumbnail asset. Its SHA-256 is recorded in the adjacent `.sha256` file.
