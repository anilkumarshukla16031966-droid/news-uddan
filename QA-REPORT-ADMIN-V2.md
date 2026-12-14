# News Uddan Admin Workflow v2 — QA report

**Verification date:** 2026-12-12  
**Workspace:** isolated working copy at `/home/user/news-uddan-admin-workflow-v2/`  
**Deployment/live data:** none; this report describes local checks and read-only public-page inspection only.

## Results

- `node --check` passed for all **20 root JavaScript files**.
- `npm test` passed: **38 tests, 38 passed, 0 failed**.
- Tests use temporary directories, an isolated local child server, and local image fixtures. No production settings, external RSS refresh, external image host, or ad-network script was changed or executed.

## Sidebar-ad diagnosis

A read-only fetch of the public homepage showed that the rendered `ad-sidebar` iframe was using the `ae82…` unit configured as **728×90**, squeezed into the 320px sidebar column. The homepage source also uses the same 728×90 slot as the top banner. This is a size/slot mismatch; it does not prove whether the Admin's dedicated sidebar field was empty, unsaved, or copied from the top field. Public `/ads.txt` still contains only the placeholder comment, so the live ad-network seller configuration is also not confirmed.

The candidate fix now selects a dedicated sidebar unit only when its declared width fits the 320px column; otherwise it uses a width-compatible `adMiddle` unit (normally 320×50). It never forces the 728×90 top banner into the sidebar. If neither code fits, it shows the existing house-ad fallback. The Admin readiness text reports which source is selected. At viewport widths up to 900px, the existing responsive design stacks the sidebar below the feed rather than keeping it at the side.

## Coverage exercised locally

- Simplified Admin story editor; search before edit controls; inline Admin script syntax; selected-story editing and thumbnail reference removal; article deletion refusal.
- RSS thumbnail parsing for media tags/enclosures and embedded description/content HTML, including XML entities; video candidates and unsafe/credentialed URLs are rejected. The wire API keeps valid image URLs and a sanitized source-reference URL, while card links stay on News Uddan.
- Article markup uses the image proxy for a wire thumbnail and has a branded cover when an image is absent or fails. The homepage client script parses. The cover is a designed graphic, **not a replacement news photograph**.
- `/imgproxy` returned image bytes and the expected MIME type from a local fixture server. The live upstream image hosts were not queried.
- Sidebar markup tests cover the 320×50 fallback, a dedicated 300×250 side unit, and rejection of a 728×90 side unit in favor of a fitting fallback. These inspect server-rendered markup; they do not execute ad-network JavaScript.
- Admin thumbnail upload/edit behavior was exercised against temporary storage with the test-only persistent-storage attestation. Production upload remains gated on the operator verifying the actual host disk/mount and setting the explicit flag.
- Existing story retention, original Hindi source preservation, non-Hindi publish refusal when no translator is ready, and stale legacy translation removal.
- Default/custom/intentional-blank settings behavior; successful Admin settings save; blocked settings writes leave the old file and in-memory values intact, surface an Admin error, mark readiness unsafe, and refuse a full manual backup.
- Ad readiness reports configured placement/seller-record state without claiming delivery verification. The default `/ads.txt` record is emitted and tested. A sample AdSense unit is rendered directly in page markup; Adsterra `atOptions` snippets remain isolated per slot in sandboxed iframes. No external ad script was fetched or executed.
- Atomic private snapshots and recovery; unrecoverable malformed news file protection.
- Private-GitHub eligibility/path checks and `private: true` verification. Concurrent verification requests coalesce only for the same repository; another repository gets a separate check.
- Telegram private-chat/allowlist/sender restrictions, explicit `/publish` behavior, idempotency under duplicate/concurrent delivery, disabled webhook behavior, and private draft persistence across gateway restart.
- Media default-off behavior, isolated quota measurement/cleanup, and video prerequisite gates.

## Not verified / still gated

- No production or staging deployment, live settings edit, live article edit, GitHub write, manual live backup/restore, Telegram webhook registration, or real Telegram publish/video.
- No live RSS refresh or visual browser screenshot. Some feeds may provide no thumbnail; in that case the branded News Uddan graphic is shown instead of a real photo. Remote image hosts, hotlink restrictions, and production proxy behavior remain unverified.
- The live public HTML cannot reveal the Admin's stored private settings. Confirm the right-sized unit is saved under **Sidebar ad**, and confirm the new build is actually deployed before expecting this code fix on the public site.
- No actual private GitHub repository/API verification in this final test run. GitHub backup remains OFF by default and requires explicit environment flags, a token stored in host secrets, and API confirmation that the target repository is private.
- Translation provider is still a nonfunctional example template. Non-Hindi stories remain blocked until a real reviewed adapter is configured and tested.
- Telegram credentials, numeric private-chat allowlist, webhook secret, and network reachability remain unconfigured/unverified.
- Hosting persistent disk plan/mount/capacity were not verified. Media and on-demand video must remain disabled until the operator verifies storage. FFmpeg, ffprobe, and a Devanagari font were not verified; no MP4 was rendered.
- AdSense/Adsterra account approval, seller-record ownership, actual ad serving, revenue, and network-policy compliance were not verified. The configured seller record must match the operator's ad-network account; these checks do not indicate that resubmission is necessary.

## Rollout caution

This ZIP is a separate code build, not a data backup or deployment instruction. Review `README-ADMIN-WORKFLOW-HI.md` and `DEPLOY.md`, configure secrets in the host secret store, create a protected staging branch/service, and plan a private data backup/rollback before any production rollout. Do not upload runtime data, `.env`, credentials, private snapshots, media, or user news to a public repository or this ZIP.
