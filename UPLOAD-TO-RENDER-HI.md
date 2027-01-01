# News Uddan RSS restore bundle — Render upload guide (Hindi)

यह **अलग copy** है; original `/home/user/news-uddan-admin-workflow-v3` folder को छुआ नहीं गया। इस bundle में मौजूदा News Uddan app और उसका ad-rendering/admin code शामिल है; इस RSS काम में ad slots/snippets की code lines नहीं बदली गईं। कोई production `settings.json`, user-news data, `.env`, token या private backup ZIP में नहीं है।

## इसमें क्या ठीक है

- 17 general RSS feeds; Lucknow/UP के Hindi Google News queries सहित।
- 403 देने वाले पुराने Times of India business/sports/entertainment endpoints की जगह BusinessLine, Sportstar और The Hindu entertainment RSS।
- RSS CDATA title/description parsing fix; समान headline dedup; public wire पर publisher, छोटा RSS snippet और original source link।
- कोई fixed-template filler नहीं। 3-minute check में नया source item न हो तो नया RSS item नहीं बनाया जाता।
- Local QA: 79/79 tests पास; isolated smoke test में 17/17 configured feed requests/parse सफल। ये results production deploy की गारंटी नहीं हैं; publisher/network availability बदल सकती है।

## Render पर ZIP को सीधे upload क्यों नहीं करना

Render Web Service के documented source options linked Git-provider repository, public Git repository URL, या prebuilt Docker image हैं; raw ZIP को existing Node service पर सीधे deploy करने का तरीका documented source flow में नहीं है. ZIP extract करके files GitHub/GitLab repo में डालें/push करें, फिर Render service उसी repo/branch से deploy करे. आधिकारिक docs: [Web Services](https://render.com/docs/web-services) और [Deploys](https://render.com/docs/deploys).

## Ads aur existing data सुरक्षित रखते हुए deploy

1. ZIP extract करें। पहले existing Render service का linked repository/branch confirm करें। बेहतर है एक **separate staging branch/service** पर smoke-test करें।
2. ZIP की files को Git repository में upload/commit करें; `.env.example` सिर्फ template है—इसे `.env` बनाकर secrets न भरें और secrets chat/GitHub में न डालें।
3. Existing production service update करते समय नया Render service/Blueprint न बनाएं। इस bundle से `render.yaml` जानबूझकर हटाया गया है: original manifest staging/free-plan config था और production data/disk config की पुष्टि नहीं हुई है।
4. Ads बचाने के लिए current production service के environment variables, custom domain, persistent disk, `DATA_DIR` mount और existing settings/data **ज्यों-के-त्यों रखें**। `settings.json`, `own-news.json`, `articles.json`, ad snippets या credentials को overwrite/delete न करें। पहले backup लें।
5. Render service को सही repository/branch पर point करके **Manual Deploy → Deploy latest commit** करें। Node app `npm start` से चलता है और Render का `PORT` पढ़ता है; server `0.0.0.0` पर bind करता है।
6. Deploy के बाद `/api/meta` में 17 feed entries, replacement source names और `refreshMinutes: 3` verify करें। `/api/news?category=business&perPage=5`, `...category=khel...`, `...category=manoranjan...` में RSS wire items/source links check करें। Site पर ad rendering और existing Admin settings भी verify करें।

## Guarantee ki सीमा

यह code हर 3 मिनट **feed check** करता है; हर 3 मिनट या हर channel से नया headline आने की guarantee नहीं हो सकती। नया publisher item आए तो unique headline wire पर दिखाई देगी; पुराने/duplicate item से नई post नहीं बनेगी। RSS wire short title/snippet है, पूरा publisher article नहीं। यह सामान्य RSS wire display है; इससे `ownNews` में full manually-owned article auto-save नहीं होता।
