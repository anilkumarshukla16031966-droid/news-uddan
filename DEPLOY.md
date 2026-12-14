# Deployment status — News Uddan Admin Workflow v2

This is a separate build. No deployment, live settings change, GitHub write, Telegram webhook registration, or live news edit was performed.

Before a production rollout:

1. Preserve the existing repository/data and create a separate branch or staging service. Do not upload this ZIP over the live project.
2. Read `README-ADMIN-WORKFLOW-HI.md` and `QA-REPORT-ADMIN-V2.md`.
3. Configure a strong `ADMIN_PASS` in the hosting secret store.
4. Verify host persistence, `DATA_DIR`, migration/restore plan, and private backups before production use.
5. Keep translation, Telegram, media, scheduled publishing, and video disabled until each separate prerequisite has been configured and tested.
6. Never put bot tokens, passwords, API keys, OTPs, private backups, or user news data in chat or a public repository.

`render.yaml` is inherited service metadata; its presence is not authorization to deploy. The project is not known to have a verified persistent disk or translation provider. Telegram and video are not live.
