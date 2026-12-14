NEWS UDDAN — FULL AVAILABLE WORKSPACE BACKUP

This ZIP preserves the files that were available in the shared workspace plus the public GitHub repository snapshot pinned to commit 63c201438753e6d1ad46b49761f12330551ca91a. It also includes the already-prepared feature patch and an Excel view.

IMPORTANT LIMITATION
This is NOT a download of the authenticated live Render service. No Render Admin backup was obtained, and no production data/settings were changed. The current live service may have data that is not represented here. For a true live backup, sign in to https://news-uddan.onrender.com/admin and use its Backup Download control. Keep that downloaded file private; it may contain settings/secrets. Do not upload it to public GitHub or send credentials in chat.

WHAT IS INCLUDED
- Workspace-Files/: all files found under /home/user/uploads at capture time (server/scripts, data, queues and older backup files).
- GitHub-Public-Commit-63c2014/: full public repository snapshot pinned to the checked commit.
- Related-Release-Files/: the feature patch ZIP and a safe AdSense-only restore JSON.
- Desktop-Readable-View/: spreadsheet for browsing records on a computer.

DATA COUNTS IN WORKSPACE SNAPSHOT
- Current own-news file: 58 items.
- backup-restore.json: 35 items; own-news only, no settings.
- news-uddan-200-backup.json: 200 items; own-news only, no settings.
- IDs shared between current own-news and 35-item backup: 35.
- IDs shared between current own-news and 200-item backup: 0.
- Pending queue: 151 items.
- RSS cache: 600 items.
- Feed status entries: 17.
- Analytics, settings and Duniya counters are also included.
- Pinned GitHub commit has 2 own-news items in its data/own-news.json.

SNAPSHOTS ARE NOT MERGED
The current file, 35-item backup, 200-item backup and GitHub snapshot are kept separately and unchanged. Do not replace one with another blindly: the historical sets differ. The 35-item backup overlaps the current file; the 200-item backup has different IDs. The Excel workbook places these in separate tabs for viewing.

PRIVACY AND SAFETY
The archive contains news content, pending drafts and settings. Keep it private; do not upload this whole ZIP to a public repository. No .env file or common hard-coded token pattern was detected during this check, but that is not a guarantee that every item is non-sensitive. The spreadsheet redacts token/phone fields if populated; the raw source files are retained as found.

RESTORE NOTE
This is a preservation bundle, not an automatic restore file. The old 35/200 JSON files do not include settings. The Admin restore function can restore only the fields it supports; do not paste an arbitrary ZIP or merge these snapshots. Restore the exact live Admin backup only after confirming the target state and a rollback copy.
