# News Uddan — Amethi / State / Krishi / Video update (legacy notes)

> Historical notes retained for feature context. For this separate, non-deployed build use `README-ADMIN-WORKFLOW-HI.md` and `DEPLOY.md`; those files supersede setup/deployment guidance below. No deployment is authorized by this ZIP.

यह **patch ZIP** है, पूरी website/data backup नहीं। `server.js` और नया `media-store.js` दोनों एक ही folder में होने चाहिए—जहाँ मौजूदा `server.js` रखा है।

## इस update में क्या है

- नया **अमेठी** section; article में क्षेत्र/सड़क/ब्लॉक दर्ज हो सकता है। अमेठी article के लिए Hindi, English और Awadhi तीनों भरना ज़रूरी है। State और district metadata `Uttar Pradesh / Amethi` पर सेट होते हैं।
- नया **राज्य / States** section; भारत के सभी 28 राज्य और 8 केंद्रशासित प्रदेश का filter। State article में Hindi और English दोनों भरने होंगे।
- नया **कृषि** section; Hindi + English और official-source URL के साथ “मैंने source check किया” confirmation के बिना publish नहीं होगा। इसीलिए subsidy, राशि, deadline या नए यंत्र की अपुष्ट खबर publish नहीं होगी।
- Byline विकल्प: **News Uddan Team** या **Siddhivinayak Reporting**। यह सिर्फ़ reporter credit है—तथ्य के लिए ज़रूरी व्यक्ति/संस्था के नाम article body से अपने-आप नहीं हटाए जाते।
- Article पर Hindi / English / Awadhi switch और optional video player.
- Admin page पर MP4/WebM video और JPEG/PNG/WebP thumbnail upload controls। Upload feature default में **बंद** है और ready-made video file ही लेता है।
- Storage quota पूरा होने या disk reserve तक पहुँचने पर पुरानी **video files** पहले हटेंगी। News JSON, article records और thumbnail files delete नहीं होते। हटाई गई पुरानी video का link उस पुराने article पर काम नहीं करेगा, पर article नहीं मिटेगा।
- पूरा article copy-paste करके “अपनी खबर” बनाने वाला पुराना admin route बंद किया गया है।

## पहले data सुरक्षित करें — deployment अभी न करें

1. Live Admin (`/admin`) में **Backup डाउनलोड करें** और file अपने पास सुरक्षित रखें। Backup में settings/secrets भी हो सकते हैं—इसे chat या public repo में upload न करें।
2. GitHub repo में नई branch बनाएं (जैसे `feature/amethi-state-krishi`). मौजूदा files की copy/commit सुरक्षित रखें।
3. ZIP में `data/`, `own-news.json`, `settings.json`, `pending.json`, GitHub token, AdSense settings या news backup शामिल नहीं हैं। फिर भी Render पर local filesystem ephemeral हो सकता है; redeploy से पहले यह verify करें कि news और settings का backup/restore तैयार है।
4. **अभी live site पर upload/merge न करें** जब तक backup restore और Render disk status confirm न हो जाए। पुरानी deploy को rollback करने का रास्ता भी पहले देख लें।

## GitHub → Render पर code कैसे डालें

Render सामान्यतः connected GitHub repository से deploy करता है; ZIP को सीधे public website या Render URL पर upload नहीं करना है।

1. ZIP unzip करें।
2. अपने GitHub repository की **नई branch** में, मौजूदा `server.js` के उसी folder में इस ZIP का नया `server.js` रखें और `media-store.js` जोड़ें। दोनों files एक ही commit में हों।
3. `data/`, `pending.json`, `own-news.json`, `settings.json`, existing scheduled scripts या secrets को इस patch से replace न करें।
4. पहले branch/preview deploy करें। Home, `/admin`, `/api/meta`, `/sitemap.xml`, `/ads.txt` जाँचें; फिर ही production branch में merge करें।
5. अगर page या deploy में दिक्कत आए, Render Deploys से पिछली successful deploy पर rollback करें और सुरक्षित backup से data restore करें।

## Video storage: Render पर चालू करने से पहले

Render के default filesystem पर uploads restart/redeploy में खो सकते हैं। Long-term local files के लिए persistent disk की जरूरत है; Render docs के अनुसार persistent disk paid web service पर attach होता है, और केवल mount path के नीचे लिखा data persist होता है. Free web service persistent disk attach नहीं कर सकता। इसलिए **अगर disk नहीं है तो upload बंद ही रखें**।

Render Dashboard में अपने `news-uddan` service → **Disk** page पर वास्तविक mount path और size देखें। ZIP में 500 GB assume नहीं किया गया है। वास्तविक disk देखकर ही ये environment variables set करें:

```env
MEDIA_ENABLED=1
MEDIA_DIR=/var/data/news-uddan-media
MEDIA_MAX_BYTES=<actual persistent disk capacity se kam, reserve chhodkar bytes>
MEDIA_MAX_VIDEO_BYTES=157286400
MEDIA_MAX_IMAGE_BYTES=10485760
MEDIA_DAILY_VIDEO_LIMIT=3
# MEDIA_RESERVE_BYTES ko blank/0 chhod sakte hain; default reserve disk ka 10% (कम-से-कम 512 MiB) hai.
```

`MEDIA_DIR` को अपने Disk page के mount path के नीचे रखें। उदाहरण: mount path `/var/data` हो तो `/var/data/news-uddan-media` ठीक है। `MEDIA_MAX_BYTES=0` या `MEDIA_ENABLED=0` होने पर uploads बंद रहेंगे। नई file का format पहले जाँचा जाता है; फिर quota/free-space के लिए पुरानी videos हट सकती हैं। Quota limit के साथ disk में एक नई upload के लिए headroom भी होना चाहिए—यदि नहीं है, upload reject होगा और पुरानी media नहीं हटेगी। Storage के पास आते ही केवल पुरानी videos हटेंगी; फिर भी older articles में उनका video link बंद हो सकता है।

Render संदर्भ: [Persistent Disks](https://render.com/docs/disks) · [Deploy for Free](https://render.com/docs/free)

**पहले disk status भेजें:** Render Dashboard → service → **Disk** page का screenshot या text: Plan, mount path, total GB. अगर “Disk”/persistent disk नहीं है या service Free है, तो Render पर video upload enable न करें।

## Auto-video scaffold और voice-clone सीमा

नए `auto-video.js` में रोज़ अधिकतम 3 slots (10:00, 14:00, 18:00 IST) का **disabled-by-default** pipeline scaffold है: verified article + usi source ka location/thumbnail + narration adapter + ffmpeg/ffprobe + persistent disk पास हों तो 16:9 still-image narration MP4 बनाकर website article पर post हो सकता है। पात्र source/image न मिले तो post skip होगा; 1–3 की guarantee नहीं है।

यह अभी पूरा voice-cloning setup नहीं है। `voice-provider.example.js` सिर्फ template है, चुने हुए provider का adapter नहीं। अपनी साफ़ voice sample और provider चुनना/जोड़ना बाकी है। Arena का built-in speech generation user की आवाज़ clone नहीं करता और मैं chat से तुम्हारी आवाज़ record नहीं कर सकता—अपनी recording audio attachment में भेजो। API key chat या GitHub में न डालो; केवल Render Environment में रखो।

`AUTO_VIDEO_ENABLED` और `AUTO_VIDEO_AUTO_PUBLISH` default `0` हैं। Actual Render Disk path/size जाँचे बिना 500 GB assume न करें या video storage enable न करें। पुरानी video files ही cleanup-eligible हैं; news rows और thumbnails नहीं हटते।

## News accuracy / existing poster

नई Amethi, Rajya और Krishi categories में कोई काल्पनिक खबर auto-create नहीं की गई। इन sections में वास्तविक report डालने से पहले तथ्य और source जाँचें; local reporting के लिए अपनी field notes/permission वाली फोटो इस्तेमाल करें।

इस V3 working copy में पुराना fixed-template/daily publisher बंद है; `/admin/autofill` अब कोई template story publish नहीं करता। Opt-in RSS automation केवल validated official `.gov.in`/`.nic.in` feeds से fresh items लेती है और deduplicate करती है। RSS bot posts 7 दिन बाद public/active news और parseable local private snapshots से expire होती हैं; manual और Admin-edited stories auto-expire नहीं होतीं। Autopost के लिए `DATA_DIR_PERSISTENT=1` operator-attested persistent `DATA_DIR` जरूरी है—यह स्वतंत्र verification नहीं। Historical GitHub commits/अन्य remote copies purge या verify नहीं हुईं, इसलिए “7 दिन बाद कहीं भी archive न रहे” की guarantee अभी सिद्ध नहीं है। Feed में नई item न हो तो wait करती है—इस branch में open-ended web/AI research fallback configured नहीं है। यह media-focused guide research-based posts या all-state coverage का दावा नहीं करती।

## Quick QA checklist

- Home categories: अमेठी, राज्य / States, कृषि.
- State section → dropdown → article उसी state का.
- Amethi article पर Hindi / English / अवधी buttons.
- `/admin` में translations/source fields और media storage status.
- Storage disabled होने पर upload buttons disabled; unauthenticated status/upload rejected.
- अगर media enabled हो: small test upload, video Range playback, quota eviction; उसके बाद verify करें कि news JSON count नहीं बदला.
- AdSense settings/data backup restore के बाद home `<head>`, `/ads.txt`, sitemap फिर जाँचें.
