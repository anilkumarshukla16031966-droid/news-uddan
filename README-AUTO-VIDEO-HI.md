# News Uddan — Auto Video (safe, disabled-by-default patch; legacy notes)

> Historical feature notes retained for context. For this separate, non-deployed build use `README-ADMIN-WORKFLOW-HI.md` and `DEPLOY.md`; those files supersede setup/deployment guidance below. No deployment is authorized by this ZIP.

## Pehle zaroori baat

Yeh patch auto-video pipeline ka **code scaffold** deta hai, lekin abhi tumhari asli awaaz clone karke live videos post nahi karega. Is session mein koi voice sample attach nahi hua aur provider choose nahi hua. `voice-provider.example.js` sirf adapter template hai; woh jaan-boojhkar audio generate nahi karta. Built-in speech tool user ki awaaz clone nahi kar sakta.

Main microphone se tumhari awaaz record nahi kar sakta. Apni awaaz ki 30–60 second ki saaf recording (WAV/MP3, shaant jagah, bina music/noise) khud record karke chat mein audio file attach karo. Sirf apni awaaz ya jiske liye tumhare paas spasht permission ho. Sample ko public GitHub/repo mein **mat** daalna; provider chunne ke baad usse private Render persistent disk par rakhna. API key sirf Render Environment mein—chat ya source file mein kabhi nahi.

## Is scaffold ka workflow

- Existing RSS/source article ya verified Admin article se title, description aur source link lega. Thumbnail ke liye usi article ka original image, ya article mein laga hua uploaded `/media/<id>` location thumbnail use karega; random stock photo nahi.
- Location metadata, fresh source link, approved source/image host, required language translations aur thumbnail na mile to job skip hoga; local Amethi/area report mein sahi locality/district/state metadata dena zaroori hai.
- MP4 ko 16:9 still-image + narration video ke roop mein render karega. Yeh AI motion footage generator nahi hai.
- `AUTO_VIDEO_DAILY_LIMIT` 1–3 ke beech clamp hota hai. Default schedule `10:00,14:00,18:00` IST hai. Eligible verified articles na milne par 1–3 post ki guarantee nahi; job skip hota hai.
- Publish sirf tab hoga jab `AUTO_VIDEO_ENABLED=1` aur `AUTO_VIDEO_AUTO_PUBLISH=1` dono set hon.
- Har video ke saath `News Uddan Team` attribution, original source URL aur existing category/location metadata rakhega. Trending category apne aap assign nahi hoti.
- Storage full hone par purani **video files hi** prune ho sakti hain. Article/news rows aur thumbnails delete nahi honge; purane article ka video link band ho sakta hai.

## Abhi production par kyun enable nahi karna

1. Voice provider chuna nahi gaya; adapter abhi template hai.
2. Voice sample nahi diya gaya.
3. Render ka actual persistent Disk, mount path aur size confirm nahi hua. ZIP mein 500 GB assume nahi hai. `MEDIA_MAX_BYTES=0` aur `MEDIA_ENABLED=0` default hain.
4. Repo mein `render.yaml` Free plan dikhata hai; Free service par persistent disk nahi hoti. Apne Render Dashboard ka actual service/Disk page verify karo.
5. `ffmpeg` aur `ffprobe` Render service mein available/install hone chahiye.
6. Source aur image host allowlists blank hain; jab tak verified domains configure nahi hote, koi source pick nahi hoga.

Actual Disk size dekhne ke baad hi `MEDIA_DIR` ko mount ke andar set karo. `MEDIA_MAX_BYTES` ko actual persistent disk se kam rakho aur free-space reserve chhodo. 500 GB ko bina Dashboard proof set mat karo. Storage warning Render logs mein aayegi; optional HTTPS webhook ke liye `AUTO_VIDEO_ALERT_WEBHOOK` Render Environment mein set kar sakte ho.

## Voice provider adapter contract

`VOICE_PROVIDER_MODULE` ek provider-specific JS module ko point karega jo yeh export kare:

```js
async function synthesize({ text, language, voiceId, samplePath, outputPath, apiKey }) {
  // Provider API ko call karo; audio outputPath par likho.
}
module.exports = { ready: true, synthesize };
```

Provider-specific API abhi implement nahi ki gayi kyunki provider choose nahi hua. Provider ke consent/voice-cloning rules aur supported Hindi/Awadhi languages check karna. Key ko `VOICE_API_KEY` ke roop mein Render Environment mein hi rakhna. `voice-provider.example.js` mein `ready: false` hai, isliye woh jaan-boojhkar worker start nahi hone deta.

## Flat ZIP ko kaise use karna hai

- ZIP ke andar files **root level par** hain; extract karne par extra enclosing folder nahi banta.
- Is ZIP mein sirf code/docs/example config hain—news, backup JSON, `.env`, API key ya voice recording nahi.
- Existing GitHub repo ke root mein **nayi branch** par files upload/replace karo; ZIP ko as-is repository mein daalne se Render code use nahi karega.
- Public repo mein private backup/sample kabhi upload mat karo. Pichhla full backup alag private file hai.
- Is patch ka `server.js` `ADMIN_PASS` ke bina admin login disable karta hai. Deploy se pehle Render Environment mein strong unique `ADMIN_PASS` set/verify karo—password chat mein mat bhejo.
- Render Blueprint mein `autoDeploy: true` hai; `main` par commit deploy trigger kar sakta hai. Pehle backup lo, branch/preview check karo; live deploy abhi approved nahi hai.

## Environment variables (examples only)

`.env.example` mein sab video/storage gates disabled/blank hain. Actual values provider, sample, allowlist aur Render Disk verify hone ke baad hi set karne hain. Example file ko real `.env` mat samjho.

## QA / scope

- JS syntax aur disabled-by-default/storage guard tests pass hone chahiye.
- Is patch se koi live Render deploy, voice cloning, audio/video generation, Admin write, ya production data change nahi hota.
- Current pipeline provider-neutral hai; provider adapter, voice sample, actual Disk quota/path aur FFmpeg availability confirm hone ke baad hi end-to-end generation test hoga.
