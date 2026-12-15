# News Uddan Admin Workflow v2 — QA report

**Verification date:** 2026-12-12  
**Workspace:** isolated candidate at `/home/user/news-uddan-admin-workflow-v2/`  
**Deployment/live data:** no deployment or live-settings edit was made. This report includes read-only public-page inspection and isolated local tests only.

## Ad-display diagnosis

A read-only GET of `https://news-uddan.onrender.com/` returned HTTP 200 and server-rendered five ad placements. The live HTML contained five `iframe srcdoc` + `sandbox="allow-scripts"` wrappers around provider code: one 728×90 unit and the same 320×50 unit repeated in four placements. The page also contained the AdSense loader/Publisher ID but **zero manual `data-ad-slot` units**. AdSense Auto ads could still be configured separately; that account setting was not verified. The ad CSS does not hide `.adbox`, and no client-side code was found that removes or replaces these containers. This shows the slots reach the HTML; it does not prove that a provider script loads or returns an ad.

The renderer's custom sandboxed `srcdoc` changes the context in which banner snippets run. Adsterra's own banner guide says to copy the generated code unchanged and place it in the page body; its Blogspot guide says each banner code is unique to one placement on one page. The repeated 320×50 key is therefore not a valid way to populate four separate slots. The loader alone does not create a manual AdSense placement without a unit containing `data-ad-slot`; Auto ads are a separate account configuration and remain unverified. The current public `bauval.org/22/<key>` host has not been verified as an authorized provider domain, so the candidate does not claim that the existing generated-looking snippet is valid.

Sources: [Adsterra banner placement guide](https://adsterra.com/blog/how-banner-ads-make-money/) · [Adsterra code/placement guidance](https://adsterra.com/blog/how-to-monetize-blogspot-websites/)

## Candidate changes

- Removed synthesized Adsterra key/URL snippets from default settings. Placement defaults are blank; paste the provider's complete, exact generated code instead of building a URL from a key.
- Complete AdSense units and structurally valid `atOptions` banner snippets with an HTTPS script URL containing the same key render directly in their page-body slot. This is structural detection only; it does not authenticate the host, account, approval, or fill. Other arbitrary scripts remain sandboxed.
- A recognized `atOptions.key` or AdSense `data-ad-slot` is rendered at most once per page. Repeated fields use the house-ad fallback rather than sending the same unit multiple times.
- Middle/sidebar selection stays within the 320px fit limit; an oversized 728×90 code is not forced into the narrow sidebar. Admin instructions now distinguish the AdSense loader from a unit and require unique provider code for separate placements.

## Local verification

- `node --check` passed for all **20 root JavaScript files**.
- `npm test`: **38 passed, 0 failed**.
- New server-workflow coverage confirms direct page-body markup for a complete banner snippet, one use of a repeated unit key per page, AdSense unit handling, and safe sandboxing for unrelated scripts. Tests inspect HTML only; they do not fetch or execute external ad scripts.

## Not verified / remaining

- No local browser/headless browser was available, so browser console/network behavior and visual ad fill were not tested.
- No live deployment/settings edit occurred. The public site is unchanged by this candidate.
- Ad account/site approval, authorization of the `bauval.org` script host, actual impressions/fill, AdSense `data-ad-slot` code, seller-record ownership, revenue, and network-policy compliance remain unverified.
- To display separate creatives in multiple slots, obtain a separate exact provider-generated unit code for each placement. With the available two unit codes, only two distinct units can be rendered per page without reuse.
- Workspace archive inventory found a 34-entry `/home/user/News-Uddan-Admin-v2.zip` (SHA-256 `271608430e50a043b65a61fe2c7f0b041bd38a073e9bc147194904ec3075ee79`); no earlier 32-file ZIP was present. The existing archive was left untouched. The updated code is packaged separately as `/home/user/News-Uddan-Admin-v2-Ads-Fix-Candidate.zip`.
