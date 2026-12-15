# Deployment status — News Uddan Admin Workflow v3

This is a separate working copy. No deployment, live settings change, GitHub write, Cloudflare bucket creation, credential entry, or live news edit was performed. The v3 ZIP is separate; the original ZIP and earlier ad-fix candidate remain untouched.

Before a production rollout:

1. Preserve the existing repository/data and use a separate branch or staging service. Do not upload this source over the live project.
2. Read `README-ADMIN-WORKFLOW-HI.md` and `QA-REPORT-ADMIN-V3.md`.
3. Configure a strong `ADMIN_PASS` in the hosting secret store.
4. Back up and verify the current news/settings/analytics persistence and rollback plan. R2 stores thumbnails only; it does not make the app's local JSON data durable.
5. To use thumbnails on Render Free, create/configure the separate Cloudflare R2 bucket and put the bucket-scoped secrets from `.env.example` into Render Environment. The adapter stays OFF until `R2_MEDIA_ENABLED=1` and all credentials are valid. R2 usage is limited by its free allowance; usage beyond it may be billable.
6. The user requested re-enabling the existing 8-slot publisher. This V3 staging Blueprint opts into prewritten evergreen/template articles, not verified current headlines. Render Free may sleep and has ephemeral local files, so exact schedule and long-term news retention are not guaranteed. Validate in staging before deciding on production.
7. Keep translation, Telegram and video generation disabled until their own prerequisites are configured.
8. Never put bot tokens, passwords, API keys, OTPs, private backups, or user news data in chat or a public repository.

`render.yaml` creates `news-uddan-v3-staging` with `autoDeploy: false`; it is not a production rollout instruction. This workspace has no authorized Render/GitHub/Cloudflare account access. A deployment, external bucket connection, or live upload requires the account owner to configure the host/repository and then verify staging before production.
