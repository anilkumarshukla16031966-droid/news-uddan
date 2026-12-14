# QA report — staged update

No live Render deployment or live-data write was performed. Tests used isolated local folders and temporary ports only.

## Passed

- `node --check server.js` and `node --check media-store.js`.
- Home, `/about`, `/sitemap.xml`, and admin rendered successfully (HTTP 200) in isolated staging.
- New Amethi, State / States, and Krishi navigation labels appeared; state picker rendered 36 state/UT values plus its prompt.
- Unauthenticated `/api/admin/media` returned 401.
- With storage environment unset, upload controls remained disabled and upload endpoint returned 503.
- Amethi post without all Hindi/English/Awadhi fields was rejected; complete staging-only post appeared under `category=amethi&state=uttar-pradesh` and rendered English/Awadhi language buttons.
- State article filtered to its selected state; a different state returned zero matches.
- Rajya article without a state was rejected.
- Krishi article without source URL/check was rejected; staging-only article with both was accepted.
- Legacy bulk-copy rewrite route redirected to an explanatory error and did not add an article.
- Browser inline scripts from home/admin/article passed `node --check`.
- Media upload/range/quota behavior was tested in isolated staging with a tiny MP4-header fixture (not a playable video): Range returned 206; an invalid upload returned 415 without deleting the old valid video; after valid uploads, quota eviction removed only old video assets; article row count stayed unchanged; the 4th same-day upload was rejected with 429 at the 3/day cap.

## Not tested / intentionally not enabled

- No upload or deploy to `news-uddan.onrender.com`.
- No real Render persistent disk or 500 GB quota was available to inspect. Production upload remains disabled by default.
- No voice cloning or automatic video production: this requires a user-provided sample, a chosen third-party voice-cloning provider/API, and media-generation runtime. This patch only accepts ready MP4/WebM uploads.
- Hindi/English/Awadhi translations are admin-entered and must be human-checked; no machine translation service is bundled.
