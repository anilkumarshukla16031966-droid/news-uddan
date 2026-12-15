# Deployment status — News Uddan Admin Workflow v3

This is a separate working copy. No deployment, live settings change, GitHub write, Cloudflare bucket creation, credential entry, or live news edit was performed. The V3 ZIP is separate; the original ZIP and earlier ad-fix candidate remain untouched.

Before a production rollout:

1. Preserve the existing repository/data and use a separate branch or staging service. Do not upload this source over the live project or replace the ad-serving files.
2. Read `README-ADMIN-WORKFLOW-HI.md` and `QA-REPORT-ADMIN-V3.md`.
3. Configure a strong `ADMIN_PASS` in the hosting secret store.
4. Back up and verify the current news/settings/analytics persistence and rollback plan. Render Free local files are ephemeral.
5. Temporary local thumbnail file uploads are opted in for this V3 build at `./data/media`, with a 256 MiB total cap and 10 MiB per image. Photos can disappear after restart/redeploy. For durable thumbnails, configure R2 separately; its bucket-scoped secrets belong only in the hosting Environment. R2 remains OFF until `R2_MEDIA_ENABLED=1` and all credentials are valid, and usage beyond its free allowance may be billable.
6. The requested 8-slot publisher is ON in V3 (`AUTO_NEWS_FORCE_ON=1`); it overrides a saved `autoNews=0` in memory without writing the settings/ad file. It publishes prewritten evergreen/template articles, not verified current headlines. Render Free may sleep and has ephemeral local files, so exact schedule and long-term news retention are not guaranteed. Validate in staging before production.
7. Keep video generation/upload, translation and Telegram disabled until their own prerequisites are verified. Temporary thumbnail mode does not enable video storage.
8. Never put bot tokens, passwords, API keys, OTPs, private backups, or user news data in chat or a public repository.

`render.yaml` creates `news-uddan-v3-staging` with `autoDeploy: false`; it is not a production rollout instruction. A ZIP does not change an already-configured Render service's Environment. This workspace has no authorized Render/GitHub/Cloudflare account access. Deployment requires the account owner to configure the host/repository and verify staging before production.
