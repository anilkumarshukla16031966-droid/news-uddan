# News Uddan Admin Workflow v3 — सुरक्षित setup guide

## पहले यह जान लें

यह **अलग working copy और upload bundle** है। इसे live News Uddan site पर deploy नहीं किया गया और live data/settings में कोई बदलाव नहीं हुआ। पुराने source folder को पैकेजिंग के दौरान नहीं बदला गया। इस copy में `server.js`, `index.html` और `admin-enhancements.js` ad-serving files source working copy से byte-for-byte unchanged रखी गई हैं। इस ZIP में tested RSS update शामिल है; production पर ले जाने से पहले अलग staging में जाँचें। Render पर raw ZIP direct deploy नहीं होता—Git repository वाला upload guide नीचे देखें।

## क्या बदला है

- Admin form: headline और पूरी खबर अभी भी आवश्यक हैं; category और state वैकल्पिक हैं। दोनों खाली होने पर वे खाली ही सेव होते हैं—कोई default category/state assign नहीं होता।
- Admin form में headline, optional category/state (blank पर blank ही), पूरी खबर, thumbnail file upload और manual image URL entry है। Kapil preset user द्वारा दिया headline, पूरी कहानी, चुनी हुई श्रेणी मनोरंजन, राज्य उत्तर प्रदेश, और `/images/kapil-panipuri-thumbnail.webp` स्वतः भरता है; publish से पहले details जाँचें। यह fixed default नहीं है—preset ही ये स्पष्ट चयन लागू करता है। इसे deploy होने के बाद URL से attach किया जा सकता है।
- Public RSS wire में 17 configured feeds हैं; पुराने तीन failing Times of India endpoints की जगह BusinessLine, Sportstar और The Hindu entertainment हैं। Hindi और Lucknow/UP coverage retained है। Feed parser CDATA/namespaces और alternate XML tags संभालता है। Wire केवल publisher-backed headline/snippet/source link दिखाती है; fixed-template filler नहीं बनता। तीन-मिनट refresh feed check cadence है, हर check पर नई खबर की guarantee नहीं। यह general RSS wire saved `ownNews` autopublishing से अलग है। RSS thumbnail उपलब्ध हो तो wire story में वह दिखती है; image न मिले/लोड न हो तो branded News Uddan graphic fallback आता है (यह वास्तविक news photo नहीं है)। Original feed image की source/reference link article पर दिखाई जाती है।
- पुरानी खबरों के लिए search, selected story का Edit link और उसी story की thumbnail replace/remove. Supplied Kapil photo compressed WebP static asset (1376×768, लगभग 121 KB) के रूप में bundle में है। Thumbnail file upload temporary local storage पर ON है (256 MiB total, 10 MiB/image); Render restart/redeploy पर photos मिट सकती हैं। Durable private R2 adapter अलग है और `R2_MEDIA_ENABLED=0` रहता है। Hosted image URL/static asset से attach करने के लिए R2 आवश्यक नहीं। Video storage अलग persistent-disk gate के पीछे OFF है.
- Delete control चुनी हुई story को reversible तरीके से archive/hide करता है; रिकॉर्ड को `own-news.json` से नहीं मिटाता। Restore control से वापस दिखाया जा सकता है। नई खबरें existing `own-news.json` list में append/prepend होती हैं; edit उसी ID पर होता है। Restore/cloud restore ID से merge करता है और existing story को backup वाली पुरानी copy से overwrite नहीं करता।
- Byline नया हो तो fixed/default **News Uddan Team** है; हर पोस्ट पर byline नहीं पूछा जाता।
- Source text `title`/`desc` में सुरक्षित रहता है। Hindi source पर translation नहीं बनती; non-Hindi source के लिए केवल Hindi reader translation माँगी जाती है। पुराने English/Awadhi reader translations Admin से content edit करने पर stale हों तो carry-forward नहीं होते।
- Private atomic snapshots/recovery `DATA_DIR/.private-backups` में owner-only mode के साथ होते हैं। Default में `ALLOW_OVERWRITE_UNRECOVERABLE_NEWS=0` है, इसलिए unreadable `own-news.json` और recovery copy न होने पर save fail-closed होगा। केवल operator की स्पष्ट opt-in (`ALLOW_OVERWRITE_UNRECOVERABLE_NEWS=1`) पर raw file को private backup में copy करके writes जारी हो सकती हैं; इससे corrupted/unknown story contents recover नहीं होते, इसलिए इसे user-news preservation का विकल्प न मानें। `settings.json` (जिसमें ad settings हैं) और analytics पर यह fallback लागू नहीं होता; उनके writes fail-closed रहते हैं। `DATA_DIR` writable न हो तो news save अब भी fail होगा।
- Missing ad/contact values के लिए user-requested defaults हैं; saved custom values और जानबूझकर blank overrides कायम रहते हैं.

## Admin और local run

1. Node.js **18+** रखें। कोई npm dependency install आवश्यक नहीं है।
2. `.env.example` देखें और host/local process Environment में `ADMIN_PASS` जैसा strong password दें। Secret को GitHub या chat में न डालें। `.env` को commit न करें (`.gitignore` में ignored है)।
3. Local run:

   ```sh
   ADMIN_PASS='set-a-local-strong-password' node server.js
   ```

   फिर local browser में `/admin` खोलें। Production host पर HTTPS, मजबूत password और access restrictions रखें।
4. `DATA_DIR` खाली छोड़ने पर app `./data` इस्तेमाल करता है। Hosting provider की disk persistent है, यह **assume न करें**। Dashboard में वास्तविक mount path/plan verify करें और तभी `DATA_DIR` उस mount के नीचे set करें।
5. ZIP में `data/`, `settings.json`, `own-news.json`, `.private-backups/` या media files नहीं होने चाहिए। Private backup डाउनलोड हो तो केवल निजी device/verified private storage पर रखें; public GitHub या chat में न भेजें।

## भाषा / auto-translation

`translation-provider.example.js` सिर्फ template है (`ready: false`); यह कोई API call नहीं करता। Translation चलाने के लिए provider चुनकर ऐसा adapter बनाना/जाँचना होगा जिसमें:

```js
module.exports = {
  ready: true,
  async detectLanguage({ text }) { /* provider language code, e.g. 'mr' */ },
  async translate({ text, sourceLanguage, targetLanguage, context }) { /* translated string */ },
};
```

फिर hosting Environment में `AUTO_TRANSLATION_ENABLED=1` और `TRANSLATION_PROVIDER_MODULE` सेट करें। Provider credentials केवल host Environment/secret store में रखें। Adapter ready नहीं हो या Hindi translation न बने तो non-Hindi खबर publish नहीं होती—मूल खबर चुपचाप untranslated नहीं छोड़ी जाती। Hindi source original ही रहता है। Romanized Hindi/मिश्रित भाषा को सही पहचानने के लिए provider का `detectLanguage` जोड़ें; built-in script check अनुमान लगाने के बजाय Latin text को English मान सकता है।

इस Admin form में English reader-translation विकल्प नहीं है। Original language के साथ Hindi ही target है।

## Thumbnail/media upload

इस V3 build में file से thumbnail upload **temporary local storage पर ON** है (`MEDIA_EPHEMERAL_THUMBNAILS=1`, default कुल सीमा 256 MiB, प्रति image 10 MiB)। Render Free restart/redeploy पर ये files मिट सकती हैं; यह persistent storage या backup नहीं है। यह user-approved thumbnail-only mode है; इससे video upload चालू नहीं होता। `MEDIA_ENABLED=0` और `MEDIA_PERSISTENT_STORAGE_VERIFIED=0` ही रहते हैं। R2 adapter अलग है, default OFF और अभी किसी live account से जुड़ा नहीं। R2 configure हो तो server private bucket से image लाकर `/media/r2/...` पर serve करता है; bucket public या `r2.dev` जरूरी नहीं।

Cloudflare Dashboard में dedicated R2 bucket बनाकर S3 API token को उसी bucket तक सीमित करें और **Object Read & Write** permissions दें। Cloudflare की current setup guide R2 को activate/purchase करने की मांग करती है; free allowance को “unlimited” या guaranteed zero-cost न मानें. फिर Render service के Environment में ये variables set करें:

```env
R2_MEDIA_ENABLED=1
R2_ACCOUNT_ID=<32-character Cloudflare account ID>
R2_BUCKET=<dedicated bucket name>
R2_ACCESS_KEY_ID=<bucket-scoped S3 access key ID>
R2_SECRET_ACCESS_KEY=<bucket-scoped S3 secret access key>
R2_KEY_PREFIX=news-uddan/thumbnails
R2_MAX_IMAGE_BYTES=10485760
```

Keys केवल hosting Environment/secret store में रखें—chat, ZIP या public repo में नहीं। `R2_MEDIA_ENABLED=1` पर भी missing/invalid values upload को fail-closed रखेंगी। Code extension और file signature जाँचता है; JPEG/PNG/WebP, अधिकतम 10 MB. Object private रहता है और article image server proxy से मिलती है.

Cloudflare R2 free allowance सीमित है: 10 GB-month storage, 1 million Class A और 10 million Class B operations/month; overage billable हो सकता है. R2 technical bucket capacity “unlimited” बताने का अर्थ unlimited free use नहीं है. Production bucket पर usage/billing alerts रखें; यह code provider-side spending cap नहीं बनाता. Official docs: [R2 pricing](https://developers.cloudflare.com/r2/pricing/) · [R2 API token setup](https://developers.cloudflare.com/r2/api/tokens/).

R2 केवल images के लिए है; news JSON, settings और analytics Render app के data store में ही रहते हैं। R2 credentials न होने पर ऊपर दिया temporary local thumbnail mode इस्तेमाल हो सकता है, पर restart/redeploy पर photos खो सकती हैं। R2 configure करने से भी news JSON/settings durable नहीं होते। Video upload अब भी verified persistent-disk gate के पीछे OFF है। Image reference हटाने से R2 object delete नहीं होता।

## Telegram command workflow

Telegram bot/app इस workspace से connected या live-configured नहीं है। Bot token/allowlisted ID/secret को chat में न भेजें। केवल hosting Environment/secret store में values रखें:

```env
TELEGRAM_ENABLED=1
TELEGRAM_BOT_TOKEN=<bot-token-from-BotFather>
TELEGRAM_WEBHOOK_SECRET=<32-plus-character-random-secret>
TELEGRAM_ALLOWED_CHAT_ID=<private-account-numeric-id>
```

Webhook URL `<your-HTTPS-site>/telegram/webhook` होगा। Telegram provider में उसी secret को webhook secret header के रूप में configure करें। Gateway webhook secret की constant-time तुलना करता है; private chat, `from.id == chat.id` और allowlisted numeric account अनिवार्य हैं। Group/channel/दूसरे account को ignore किया जाता है।

1. Bot को private chat में `/draft` भेजें।
2. Header दें: `शीर्षक:`, `राज्य:`, `श्रेणी:` और `अनुमति: हाँ`; `---` के बाद पूरा original script लिखें। Photo/thumbnail अलग message या script के साथ भेज सकते हैं।
3. Bot draft लेने/thumbnail जोड़ने की पुष्टि करेगा। इन messages से कोई post public नहीं होती।
4. Public news के लिए **अलग से `/publish`** भेजना आवश्यक है। Silent caption video के लिए `/video` अलग command है और अलग से gated है।

Drafts `DATA_DIR/telegram-drafts.json` में private mode-0600 storage तथा private recovery snapshots में रखे जाते हैं; वे public GitHub payload में शामिल नहीं हैं। Publish idempotency stable draft ID से सुरक्षित है। Photo download केवल `/publish`/`/video` handler पर, Telegram API से bounded 10 MB तक होती है; persistent media off हो तो photo वाला publication fail-closed रहेगा।

`TELEGRAM_ENABLED=0` default है। Bot token, webhook, allowlist और site reachability यहाँ verify नहीं किए गए हैं।

## विज्ञापन और contact defaults

Missing settings के लिए defaults:

- AdSense publisher ID: `ca-pub-6420078192014556`; loader अपने-आप manual display unit नहीं बनाता (Auto ads account में अलग से configure होते हैं)।
- Default AdSense `ads.txt`: `google.com, pub-6420078192014556, DIRECT, f08c47fec0942fa0` — इसे अपने account dashboard से match करें।
- कोई Adsterra banner snippet/key/URL default से synthesize नहीं होता। 728×90, 320×50 या अन्य unit के लिए publisher dashboard का **पूरा, exact Get Code snippet** लें; केवल key से script URL न बनाएं।
- Telegram contact username `UddanAad`, number `919628735293`.

AdSense placement code में `<ins class="adsbygoogle">`, `data-ad-client`, `data-ad-slot` और `adsbygoogle.push(...)` सहित पूरा unit snippet दें। `adsense.js` loader अकेला manual placement नहीं बनाता; Auto ads अलग account setting है। Complete AdSense units और structurally valid `atOptions` banner snippets HTTPS source सहित page-body slot में सीधे render होते हैं; बाकी arbitrary scripts sandboxed रहते हैं. `atOptions` की पहचान केवल snippet structure है—यह account approval, provider authenticity या actual fill की पुष्टि नहीं करती। केवल अपने approved dashboard से मिला trusted code paste करें; उसका external JavaScript public page पर execute होगा.

हर recognized `atOptions.key` / AdSense `data-ad-slot` को एक page पर **एक ही बार** render किया जाता है। एक unit code को bottom/middle/sidebar समेत कई fields में copy करने पर बाकी duplicate fields house-ad fallback दिखाते हैं; हर अलग placement के लिए provider से अलग generated code चाहिए। Sidebar के लिए dedicated fit-size unit बेहतर है; 320×50 middle fallback के रूप में चल सकता है, 728×90 को narrow sidebar में force नहीं किया जाता। Phone पर sidebar feed के नीचे stack होता है.

Live homepage में पहले से दिखे `https://bauval.org/22/<key>` script host की provider-authorization इस QA में verify नहीं हुई। इसे official/valid न मानें जब तक provider dashboard/support से पुष्टि न हो; snippet को खुद से न बनाएं। Saved custom settings फिर भी सुरक्षित रखी जाती हैं; defaults blank हैं। QA में किसी external ad script को fetch या execute नहीं किया गया। `ads.txt` seller record, approval, ad serving, revenue और network-policy compliance verify नहीं हुई है.

## Private GitHub backup

Default में OFF। Private backup केवल तभी attempt होगा जब `ENABLE_GITHUB_BACKUP=1`, `GITHUB_BACKUP_PRIVATE=1`, `PRIVATE_GITHUB_TOKEN` host Environment में, valid repo/path, और GitHub API response में `private: true` हो। हर cloud read/write से पहले repo privacy जाँची जाती है; केवल उसी repository की concurrent check साझा होती है, repo बदलने पर नया API check चलता है। Public repository—विशेषकर public `data/own-news.json`—पर read/write block है। Legacy Admin token field हटा दिया गया है; token Admin form या data export में नहीं जाता। Local private snapshots को cloud payload में शामिल नहीं किया जाता। Retention की वजह से नई cloud/Admin backup copies में automatic story bodies नहीं रखी जातीं; GitHub की पुरानी commit history को यह app rewrite/delete नहीं करती। इसलिए expired automatic body के “कहीं भी न रहने” की गारंटी अभी नहीं है; historical remote copies साफ़/verify करना अलग काम है।

## News automation / saved stories / video

- पुराना 8-slot prewritten template autopublisher बंद है। `/admin/autofill` no-op है और `/admin/auto` status अब पुराने template titles/slots नहीं दिखाता। इससे date-based IDs के साथ वही fixed material फिर publish होने से बचता है। नई खबर तभी बनेगी जब नया verified source item मिले; feed खत्म हो तो system wait करता है, मनगढ़ंत घटना नहीं लिखता।
- Manual/user-created stories `own-news.json` में ID के आधार पर सुरक्षित रहती हैं; automatic expiry उन पर लागू नहीं होती। RSS bot stories publish time से 7 दिन बाद public list और active own-news store से हटती हैं; parseable local private `own-news` snapshots भी scrub होते हैं। Admin की 🗑️ Delete क्रिया manual, reversible archive है और **Restore** से वापस ला सकती है—यह bot expiry से अलग है। Local snapshots उसी storage disk पर हैं; Render Free की ephemeral disk में ये restart/redeploy से नहीं बचतीं।
- आपने AI-written official health updates और awareness content को auto-publish करने को कहा है। `health-ai-provider.js` अब OpenAI-compatible `/chat/completions` provider के साथ new RSS candidate path में जुड़ा है, पर auto-publish **अभी active/ready नहीं** है: endpoint/model/key unset हैं, `.env.example` default OFF है, persistent disk verify नहीं है और कोई feed approved नहीं है। हर configured feed के exact URL/item hosts, reuse terms, content scope, reviewer और expiry को `DATA_DIR/health-source-approvals.json` में दर्ज करना होगा; `AUTO_RSS_SOURCE_MAP_APPROVED=1` अलग attestation है, permission का विकल्प नहीं। Schema/cautions `HEALTH-SOURCE-APPROVALS.md` में हैं; candidate leads `HEALTH-SOURCE-LEADS.md` में। Old `/admin/autofill` no-op है और fixed templates बंद हैं।
- Pipeline केवल new/deduplicated, date-verified health items और approved official item hosts के आधार पर लिखता है; seven-day source-age gate और अधिकतम 8 posts/day cap है। Public post पर AI-summary और “स्वतंत्र मानवीय fact-check नहीं” का label होगा। फिर भी code semantic accuracy की guarantee नहीं दे सकता; source terms, editorial oversight/monitoring और rollback readiness के बिना publishing enable न करें। Private GitHub backup अकेले retention के लिए पर्याप्त नहीं है: पुरानी commit history/remote copies purge या verify नहीं हुईं, इसलिए “7 दिन बाद कहीं archive न रहे” सिद्ध नहीं है। इस ZIP में Render Blueprint शामिल नहीं है; live Render setting यहाँ से नहीं बदली/deploy नहीं हुई।
- एक default PIB Hindi feed configured है; यह 36 territories के लिए अलग-अलग source coverage का प्रमाण नहीं। 28 राज्यों और 8 UTs के लिए 4–5 posts/territory/day का लक्ष्य (कुल 144–180 प्रतिदिन) source availability से पहले पूरा होने का दावा नहीं है। 36 territories के candidate leads और status tracker `SOURCE-MAP-DRAFT-36.md` तथा `SOURCE-MAP-TRACKER-36.csv` में हैं, पर वे validated feed map या user-approved source set नहीं हैं; approval और feed validation से पहले mass autopost/deployment नहीं होगा। अगर feed में नई खबर खत्म हो तो automation रुककर इंतज़ार करेगी; बिना source के breaking event, subsidy figure, disease/health claim नहीं गढ़ेगी। Health topic के लिए category/safety note हैं, लेकिन सामान्य web-search/AI research provider configured नहीं है।
- इस ZIP में `render.yaml` शामिल नहीं है, ताकि unverified staging/service/storage defaults accidental deploy न करें। Render की documented प्रक्रिया ZIP सीधे upload करने के बजाय Git repository से deploy करना है; विस्तृत checklist `UPLOAD-TO-RENDER-HI.md` में है। नया Render service अलग site होगा, production service/ads अपडेट नहीं होंगे।
- `AUTO_PUBLISH_ENABLED=0`, `AUTO_VIDEO_ENABLED=0` और `ON_DEMAND_VIDEO_ENABLED=0` default हैं।
- चुना हुआ initial video mode **silent/caption-only** है; किसी user voice का उपयोग/clone नहीं होता। On-demand MP4 15 सेकंड का still-thumbnail + captions builder है।
- Generation से पहले app persistent-storage attestation, measured capacity/reserve, daily cap, configured Devanagari font file, FFmpeg और ffprobe availability जाँचता है। `MEDIA_DAILY_VIDEO_LIMIT` अधिकतम 3 पर clamp है; 1, 2 या 3 सेट किया जा सकता है।
- Quota/reserve pressure पर eligible cleanup केवल verified media mount की पुरानी video assets पर है; news JSON/records और thumbnails delete नहीं होते। पुराने video article पर link unavailable हो सकता है। Prerequisites अभी verify नहीं हैं; video default OFF रखें।

## Test और verification

```sh
npm test
```

Tests temporary folders और isolated offline child servers इस्तेमाल करते हैं। Server integration suite में external RSS refresh/scheduled jobs बंद रहते हैं। Test page HTML में ad code string inspect हो सकता है, लेकिन ad scripts fetch या execute नहीं होते।

इस ZIP में runtime `data/`, secrets, `.env`, uploads या live news records शामिल नहीं हैं। Package verification: `npm test` में 79/79 tests पास, root के 40 JavaScript files के syntax checks पास, और isolated smoke में 17/17 configured feeds fetch/parse हुए। ये local QA results हैं; इस build को production पर deploy नहीं किया गया और publishers की भविष्य की availability guarantee नहीं है। Kapil वाली एक खबर के लिए पहले मिली अनुमति केवल उसी post तक सीमित है; उसकी live publishing/image delivery verify नहीं हुई है।
