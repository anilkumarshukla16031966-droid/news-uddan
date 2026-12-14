NEWS UDDAN — COMBINED FEATURES + FULL AVAILABLE BACKUP

This package contains both the new feature patch and all backup files available in the shared workspace. It is divided deliberately:

1) 01-GITHUB-UPLOAD-ONLY/ — five feature files from the checked public commit 63c2014. If you update GitHub, unzip first and upload ONLY these files into the existing repository root on a new branch. Do not replace the data folder. The ZIP itself is not a Render deployment artifact.

2) 02-PRIVATE-FULL-BACKUP-DO-NOT-UPLOAD-TO-PUBLIC-GITHUB/ — the full available workspace and historical data copies, pinned GitHub snapshot, readable Excel workbook and prior feature patch. Keep this folder private on your computer. It contains news, pending drafts and settings; do NOT upload it to the public repository.

Important limitations:
- This is a backup of files available in the shared workspace plus the checked GitHub commit. It is not a live Render Admin backup.
- Uploading source code alone will NOT restore production news/settings. A complete live backup must be downloaded from Admin after login (Admin → Backup Download). Keep that file private because it may contain credentials/settings.
- Data sets are kept separate and unchanged; nothing was merged, deleted, restored, or deployed. The 35-item and 200-item historic backups do not have settings.
- Do not deploy/merge to main until the live Admin backup is safe and Render storage/persistence is verified. The new media uploads remain disabled by default.
