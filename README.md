# News Uddan — 17-feed RSS wire bundle

This is a **new, isolated project copy** prepared for review and upload. The original working folder was not modified during packaging. This ZIP contains the tested RSS changes and the existing app; the ad-serving files were copied unchanged from the source working copy.

## RSS wire scope

- 17 configured public RSS feeds, retaining Hindi and Lucknow/Uttar Pradesh coverage.
- BusinessLine, Sportstar, and The Hindu entertainment replace the three previously failing Times of India endpoints.
- RSS XML parsing handles CDATA, namespaces, case-insensitive tags, and alternate title/description tags.
- The public news wire shows publisher-backed headlines, RSS snippets, and source links. It is separate from saved `ownNews` articles.
- A three-minute refresh interval means **check feeds every three minutes**, not that a new story is promised each cycle. Duplicate or unchanged publisher items do not become fresh stories; there is no fixed-template filler.
- Automatic stories retain the seven-day expiry policy. Manual/Admin and manually edited stories are not automatically expired.

## Verification recorded for this bundle

- `npm test`: **79 passed, 0 failed**.
- `node --check`: **40 root JavaScript files passed**.
- Isolated app smoke test: **17/17 configured feeds** returned and parsed at the time of testing.

Publisher availability and feed contents can change; these are local QA results, not a production deployment or a guarantee that every publisher will always respond.

## Run and test

Requires Node.js 18 or newer; the package has no external npm dependencies.

```sh
npm test
npm start
```

Set any required credentials only in the hosting provider's private environment settings. `.env.example` is a template, not a credentials file. Runtime `data/`, live settings/news, credentials, and private backups are not included in this ZIP.

## Upload/deploy notes

See [`UPLOAD-TO-RENDER-HI.md`](UPLOAD-TO-RENDER-HI.md) for the Hindi Render/Git upload guide. Render's documented Web Service flow does not deploy a raw ZIP directly: extract it into a Git repository and deploy from the connected repository. The Render Blueprint was deliberately omitted so this package cannot accidentally create a staging service with unverified storage/environment settings.

No production code or feed configuration has been deployed. A separately created Render service would be a separate site; it would not update the existing public site or its ads. Preserve the current production environment, persistent data mount, and ad configuration when planning any existing-service rollout.
