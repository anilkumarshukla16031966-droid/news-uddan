# QA Report — News Uddan Admin Workflow V3

**Updated:** 2026-12-12  
**Scope:** isolated `/home/user/news-uddan-admin-workflow-v3` copy only.

## Result

The local V3 workflow passes syntax checks and the automated test suite. The original site, original ZIP and separate ad-fix candidate were not modified by this work. Nothing was deployed; no production settings, account credentials, live news data or Cloudflare bucket were changed.

## Changes and checks

- Added a manual thumbnail URL field to the Admin story form, with URL copy/open actions and preview. The Kapil preset now fills the exact user-provided headline and full story, the explicitly supplied मनोरंजन category and उत्तर प्रदेश state, and the bundled thumbnail URL. Those category/state values are set only when this preset is clicked; the blank form still keeps both optional fields blank. The UI asks the editor to verify details before publishing.
- Bundled `assets/kapil-panipuri-thumbnail.webp` (1376×768, 120,700 bytes; source PNG was about 2.1 MB) and added an allowlisted `/images/kapil-panipuri-thumbnail.webp` route. A temporary local integration test fetched the asset, checked the WebP MIME type, and attached it to a temporary story record with मनोरंजन/उत्तर प्रदेश and the supplied story text. This is **not** evidence of a live upload or published story.
- Enabled user-approved temporary local thumbnail uploads (256 MiB total, 10 MiB/image) without claiming persistence. Files may disappear after restart/redeploy. This mode is thumbnail-only; `MEDIA_ENABLED=0`, persistent-storage attestation remains `0`, and videos remain gated. The optional R2 uploader is still OFF until valid bucket-scoped credentials are configured; mocked R2 tests do not verify a real account or bucket.
- If `own-news.json` is unreadable with no recovery copy, V3 can back up the raw file privately and permit new posts, per the user's data-loss consent. The `settings.json` that holds ad configuration is not rewritten by this fallback. If the disk/path is not writable, saving still fails safely.
- Enabled the existing eight-slot prewritten-template publisher in this isolated V3 build. `AUTO_NEWS_FORCE_ON=1` defaults ON, `AUTO_NEWS_ENABLED=1` is also set in the example/Blueprint, and old saved `autoNews=0` is set to ON in memory at startup. The scheduler itself does not rewrite settings/ad data. The integration test starts with saved `autoNews=0`, checks that ad/settings file bytes remain identical after publishing, and verifies eight IST slots, due-only publishing, and retry idempotence. This is explicitly **not** a verified-current-headlines service. Render Free sleep/ephemeral filesystem limitations mean exact timing and durable storage are not guaranteed.
- Corrected IST slot timestamps to absolute UTC instants so the configured slot clock does not depend on the host's timezone.
- No ad-serving code or ad files were intentionally changed. Existing ad markup regression tests pass in the isolated copy.

## Automated verification

- `node --check` passed for **26/26** root JavaScript files.
- `npm test`: **48 passed, 0 failed**.
- Tests include Admin form rendering and inline-script syntax, blank optional category/state handling, Kapil thumbnail serving/attachment, ephemeral thumbnail upload and post-save without R2, private backup/recovery when own-news is unreadable while ad settings stay byte-identical, ad markup regression checks, R2 fail-closed/mocked paths, auto-publisher force-on/slot/idempotence, and other existing V3 workflows.

## Not verified / not done

- No deployment, GitHub push, Cloudflare bucket/token creation, R2 credential test, live upload, live article save, or production publication occurred. The user-reported live `https://news-uddan.onrender.com/images/kapil-panipuri-thumbnail.webp` 404 is consistent with the V3 asset route not being deployed there.
- The Kapil story is not present in any production site/data store. The Admin preset supplies the full story text the user provided, मनोरंजन/उत्तर प्रदेश, and thumbnail URL; an editor must review and press Save/Publish in the intended deployed environment.
- R2 remains unconfigured and OFF. The new V3 build uses temporary local thumbnail storage instead; its free/ephemeral host may discard photos and news data after restart/redeploy. R2's free allowance is finite and does not store the app's news/settings JSON.
- The auto-publisher uses existing prewritten evergreen/template articles, not fresh reporting; do not describe them as current verified news. Startup force-on overrides a saved `autoNews=0` in memory without the scheduler writing the settings/ad file. An Admin toggle can stop it for the current process; a restart applies force-on again.
- Render Free may sleep and loses local filesystem data across relevant restarts/redeploys; this does not provide reliable scheduling or durable news storage.
- Video creation remains OFF behind the verified persistent-storage/FFmpeg/ffprobe gate. The existing module makes a silent still-thumbnail plus captions clip; it is not a full generative-AI video service and no video was generated or uploaded.

## Archive safety

The original `/home/user/News-Uddan-Admin-v2.zip`, separate `/home/user/News-Uddan-Admin-v2-Ads-Fix-Candidate.zip`, and earlier V3 ZIPs remain untouched. The refreshed GitHub-ready archive for this release is `/home/user/News-Uddan-Admin-Workflow-v3-Autopilot-ON-Refresh.zip`. It excludes `.env`, runtime `data/`, private backups, dependencies/caches, uploads and secrets. It includes the compressed Kapil thumbnail asset. Its SHA-256 is recorded in the adjacent `.sha256` file.
