# News Uddan — नया, अलग build

यह फ़ोल्डर पुराने source की **अलग working copy** है। पुराने source/समाचार/backup को overwrite नहीं किया गया। ZIP के अंदर `server.js` और `package.json` सीधे root पर हैं; `data/` backups शामिल नहीं हैं।

## भाषा नीति

- लखनऊ/अमेठी और उत्तर प्रदेश की अपनी खबरों का मूल लेख हिंदी रहेगा।
- अन्य राज्य की खबर मूल राज्य-भाषा में रखी जा सकती है; उसी लेख में हिंदी और English पढ़ने के अनुवाद जोड़े जाते हैं। English अलग समाचार नहीं बनता।
- हिंदी मूल लेख के लिए English reader translation लक्ष्य है।
- अवधी केवल तभी बनाई जाती है जब खबर के लिए स्पष्ट रूप से अनुरोध मिले।
- पाठक के भाषा-विकल्प में केवल वही संस्करण दिखते हैं जो सचमुच उपलब्ध हों।
- एक खबर `categories: ["amethi", "manoranjan"]` से दोनों वर्गों में दिख सकती है और `pin: true` से मुख्य पृष्ठ पर स्थिर करने का अनुरोध किया जा सकता है।

राज्य-भाषा defaults `language-automation.js` में हैं। कई भाषाओं वाले/अस्पष्ट राज्यों में `sourceLanguage` स्पष्ट देना आवश्यक है। इन्हें संपादकीय रूप से जाँचें और translation provider की भाषा-समर्थन सूची से मिलाएँ।

## Automatic news endpoint

ऐप में `/api/automation/news` endpoint जोड़ा गया है। यह default में बंद है और अलग `NEWS_INGEST_TOKEN` के बिना खबर स्वीकार नहीं करता। इसे केवल किसी सुरक्षित बाहरी integration से call किया जा सकता है। JSON में `title`, `desc`, `state`, `category` या `categories`, और ज़रूरत पर `sourceLanguage`/`translations` दिए जाते हैं। `pin` और `awadhiRequested` default में false हैं।

यह endpoint **Arena chat से जुड़ा नहीं है**। यहाँ भेजी गई अगली खबर अपने-आप इस endpoint तक नहीं पहुँचेगी; उसके लिए अलग supported chat-to-site connector/bridge चाहिए। फोटो के लिए पहले साइट का media upload कर के `/media/<id>` या स्वीकृत HTTPS URL देना होगा।

## अनुवाद सेवा अभी चालू नहीं

`translation-provider.example.js` जानबूझकर non-functional template है। वास्तविक अनुवाद के लिए provider चुनकर adapter बनाना, उसके supported locales/लागत की समीक्षा करना और `AUTO_TRANSLATION_ENABLED=1` के साथ provider को configure करना होगा। API credentials केवल Render Environment में रखें—चैट, `.env`, source code या GitHub में नहीं।

जब तक provider configured नहीं है, स्वचालित प्रकाशन बिना माँगे गए reader translations के आगे नहीं बढ़ेगा। Existing admin form से Hindi-only लेख publish हो सकता है; भाषा-विकल्प सिर्फ उपलब्ध अनुवादों के लिए दिखेंगे।

## Render में लगाने से पहले

1. इसे पहले **नई GitHub branch** पर रखें; सीधे `main`/production को replace न करें।
2. `ADMIN_PASS` Render Environment में strong, unique value के साथ set करें; न होने पर Admin login बंद रहेगा।
3. `AUTO_PUBLISH_ENABLED=0`, `AUTO_TRANSLATION_ENABLED=0`, `AUTO_VIDEO_ENABLED=0` और `AUTO_VIDEO_AUTO_PUBLISH=0` defaults ही रहने दें जब तक endpoint/provider/storage परख न लें।
4. `NEWS_INGEST_TOKEN` जैसे secrets केवल Render Environment में बनाएँ; उन्हें मुझे या GitHub/chat में न भेजें।
5. मौजूदा Render persistent disk, mount path, capacity और FFmpeg/ffprobe सत्यापित किए बिना video generation/storage चालू न करें।

## जाँच

```bash
npm test
node --check server.js
```

Tests भाषा-नीति पर हैं; वे किसी real translation API, chat integration, live News Uddan posting, Render deployment, voice provider या video rendering को प्रमाणित नहीं करते।
