# Auto-video scaffold QA report — historical snapshot

> This report predates the current combined suite. See `QA-REPORT-ADMIN-V2.md` for the latest verification status. It does not authorize deployment or enable video.

## Passed in isolated workspace
- `node --check` passed for `server.js`, `media-store.js`, `auto-video.js`, and `voice-provider.example.js`.
- With default settings, `runOnce()` skipped because `AUTO_VIDEO_ENABLED` and `AUTO_VIDEO_AUTO_PUBLISH` are off.
- `storeGeneratedVideo()` quota test used a tiny MP4-header fixture (not a playable video): it removed only the oldest video file, preserved the thumbnail, and left a separate own-news JSON file byte-for-byte unchanged.
- Feature files are intended to be packaged at the ZIP root; no data backups, `.env`, API key, or voice recording are included.

## Not tested / not enabled
- No real voice-cloning provider or user voice sample was supplied; the provider file is a disabled template.
- No real MP4 was rendered; FFmpeg/ffprobe were not configured for this QA run.
- No actual Render persistent disk plan, mount path, capacity or 500 GB quota was verified.
- No video was generated, posted to the live website, or uploaded to social media. No live Render deploy or data write was made.
- Location/source host allowlists are blank by default, so production source selection is intentionally blocked until reviewed.

## Safety behavior
- Auto publishing requires both `AUTO_VIDEO_ENABLED=1` and `AUTO_VIDEO_AUTO_PUBLISH=1`, plus media storage, provider/sample, FFmpeg, source and image allowlists.
- Daily cap is clamped to 3; default slots are 10:00, 14:00 and 18:00 IST. It can publish fewer or zero if no eligible story exists.
- Quota cleanup targets old video files only. News rows and thumbnails are not removed. Old news articles may retain a video URL whose underlying video was pruned.
- `ADMIN_PASS` is now required; if it is absent, admin login fails closed. Set a strong value in Render Environment before deploying this code.
