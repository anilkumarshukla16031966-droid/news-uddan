# News Uddan Admin Workflow v2 — QA report

**Verification date:** 2026-12-12  
**Workspace:** isolated working copy at `/home/user/news-uddan-admin-workflow-v2/`  
**Deployment/live data:** none; this report describes local checks only.

## Results

- `node --check` passed for all **18 JavaScript files** in the project root.
- `npm test` passed: **34 tests, 34 passed, 0 failed**.
- Tests use temporary directories and isolated local child servers. No production service, Telegram endpoint, GitHub API, external RSS refresh, or ad network was exercised by this run.

## Coverage exercised locally

- Simplified Admin story editor; search before edit controls; inline Admin script syntax; selected-story editing and thumbnail reference removal; article deletion refusal.
- Existing story retention, original Hindi source preservation, non-Hindi publish refusal when no translator is ready, and stale legacy translation removal.
- Default/custom/intentional-blank settings behavior; successful Admin settings save; blocked settings writes leave the old file and in-memory values intact, surface an Admin error, mark readiness unsafe, and refuse a full manual backup.
- Atomic private snapshots and recovery; unrecoverable malformed news file protection.
- Private-GitHub eligibility/path checks and `private: true` verification. Concurrent verification requests coalesce only for the same repository; another repository gets a separate check.
- Telegram private-chat/allowlist/sender restrictions, explicit `/publish` behavior, idempotency under duplicate/concurrent delivery, disabled webhook behavior, and private draft persistence across gateway restart.
- Media default-off behavior, isolated quota measurement/cleanup, and video prerequisite gates.

## Not verified / still gated

- No production or staging deployment, live settings edit, live article edit, GitHub write, manual live backup/restore, Telegram webhook registration, or real Telegram publish/video.
- No actual private GitHub repository/API verification in this final test run. GitHub backup remains OFF by default and requires explicit environment flags, a token stored in host secrets, and API confirmation that the target repository is private.
- Translation provider is still a nonfunctional example template. Non-Hindi stories remain blocked until a real reviewed adapter is configured and tested.
- Telegram credentials, numeric private-chat allowlist, webhook secret, and network reachability remain unconfigured/unverified.
- Hosting persistent disk plan/mount/capacity were not verified. Media and on-demand video must remain disabled until the operator verifies storage. FFmpeg, ffprobe, and a Devanagari font were not verified; no MP4 was rendered.
- Ad scripts were inspected in rendered HTML only; no ad script was fetched or executed. Ad serving, account approval, revenue, and network-policy compliance are not verified.

## Rollout caution

This ZIP is a separate code build, not a data backup or deployment instruction. Review `README-ADMIN-WORKFLOW-HI.md` and `DEPLOY.md`, configure secrets in the host secret store, create a protected staging branch/service, and plan a private data backup/rollback before any production rollout. Do not upload runtime data, `.env`, credentials, private snapshots, media, or user news to a public repository or this ZIP.
