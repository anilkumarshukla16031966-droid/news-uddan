# News Uddan — Admin Workflow v3

This is a separate, non-deployed working copy for the simplified Admin, story search/edit, manual thumbnail URL/file controls, the bundled Kapil thumbnail preset, optional category/state fields (no defaults), optional private Cloudflare R2 thumbnail backend (OFF until credentials are configured), original-plus-Hindi localization, private data safeguards, and explicitly commanded Telegram workflow.

## Start here

- Hindi setup and safety guide: [`README-ADMIN-WORKFLOW-HI.md`](README-ADMIN-WORKFLOW-HI.md)
- Environment template: [`.env.example`](.env.example)
- Test report: [`QA-REPORT-ADMIN-V3.md`](QA-REPORT-ADMIN-V3.md)

Older feature notes and QA reports are historical snapshots; this README, `README-ADMIN-WORKFLOW-HI.md`, `DEPLOY.md`, and `QA-REPORT-ADMIN-V3.md` are authoritative for this build.

## Important status

- No live News Uddan data was edited and this project has not been deployed.
- The requested 8-slot prewritten-template publisher is opted in for V3 staging (`AUTO_NEWS_ENABLED=1`); it is not a current-headline feed and Render Free may sleep. R2 thumbnails remain OFF until bucket-scoped credentials are configured; Telegram, translation and video remain fail-closed.
- The included translation-provider file is a nonfunctional adapter template. Non-Hindi stories are not published without a working Hindi translation.
- Telegram messages only publish after an allowlisted private account sends an explicit `/publish` (or `/video` for the separately gated silent-caption mode).
- Persistent media cleanup is disabled until an operator verifies the actual mount/capacity and sets the explicit verification flag.
- The ZIP is intended to contain project files at its root; it does not contain runtime `data/`, settings, private backups, media, credentials, or the user’s live news.

This project has no external dependencies; Node.js 18 or newer is required.
