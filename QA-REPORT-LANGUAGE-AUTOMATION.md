# Language / publishing build QA — historical snapshot

> This report predates the current combined suite. See `QA-REPORT-ADMIN-V2.md` for the latest verification status. Translation remains disabled until a real provider is configured.

## Passed locally
- `node --check` passed for `server.js`, `media-store.js`, `auto-video.js`, `voice-provider.example.js`, `language-automation.js`, and `translation-provider.example.js`.
- `npm test`: 6/6 tests passed.
- Tests cover Hindi-first UP/Lucknow/Amethi behavior, English as a translation attached to the same story, local-language source plus Hindi/English reader versions, Awadhi opt-in, ambiguous state-language rejection, and multi-category filtering/reader language entries.
- The new build has no `data/own-news.json`, `.env`, or backup JSON.

## Not tested / not active
- No real translation provider or API key is configured; the example provider is deliberately nonfunctional.
- The `/api/automation/news` endpoint is protected and default-off. No external chat-to-site connector is available or configured.
- No live News Uddan post, image upload, homepage pin, GitHub commit, or Render deployment occurred.
- The translation UI was verified by code inspection and helper tests, not by a browser end-to-end run.
- State-language defaults are configurable starting values; ambiguous states require an explicit language and provider support must be reviewed.
- Auto-video remains disabled and still needs the user's voice sample/provider and verified persistent storage/FFmpeg on Render.

## Safety
- The original source folder was not modified; all edits are in `/home/user/news-uddan-direct-github-build/`.
- Auto publish, auto translation, auto video, media storage, and voice generation remain off by default.
