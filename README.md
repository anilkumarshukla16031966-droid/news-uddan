# 📰 News Uddan — खबरों की उड़ान

Ek **automatic Hindi news website** — news khud-ba-khud aati rehti hai, tumhe kuch karne ki zaroorat nahi. Zero dependencies, sirf Node.js chahiye.

---

## ⚡ Kaise chalayein

```bash
cd news-uddan
node server.js
```

Browser mein kholo: **http://localhost:3000**

Koi `npm install` nahi chahiye — sab built-in Node modules se bana hai.

---

## 🤖 Automatic posting kaise hoti hai

- Server start hone par **17 RSS feeds** se turant news fetch karta hai
- Phir **har 3 minute** mein dobara fetch karta hai — nayi khabar aayi to khud add ho jaati hai
- Browser **har 90 second** mein check karta hai ki nayi khabar aayi kya — aayi to upar "⚡ नई खबरें आई हैं" badge dikhata hai
- Saara data `data/articles.json` mein save hota hai — server restart pe bhi khabren bachi rehti hain

## 📚 News sources (17 feeds)

| Section | Sources |
|---|---|
| देश / टॉप | Google News Hindi, NDTV India, BBC Hindi, Aaj Tak, Amar Ujala |
| दुनिया | Google News (World) |
| लखनऊ-यूपी | Google News (Lucknow + Uttar Pradesh) |
| बिज़नेस | Google News (Business), Times of India |
| खेल | Google News (Sports), Times of India, BBC Hindi Sport |
| मनोरंजन | Google News (Entertainment), Times of India |
| टेक्नोलॉजी | Google News (Technology) |

## 🎨 Features

- **Breaking news hero** + side stories + card grid
- **9 sections**: होम, टॉप न्यूज़, लखनऊ-यूपी, देश, दुनिया, बिज़नेस, खेल, मनोरंजन, टेक्नोलॉजी
- **Live search** — Hindi mein type karo, turant results
- **Article reader modal** — "पूरी खबर पढ़ें" se original source pe jaao
- **Share button** (Web Share API / clipboard fallback)
- **Source diversity** — ek hi source ka spam nahi, round-robin mix
- **Spam filter** — scammy/promo sources block
- **Image proxy** — hotlink-blocked images server-side fetch `(/imgproxy)`
- **Gradient placeholder tiles** — image na ho to bhi sundar card
- **Fully responsive** — mobile pe bhi mast chalta hai
- **LIVE ticker** — top strip mein scrolling headlines

## 🔌 API endpoints

| Endpoint | Kaam |
|---|---|
| `GET /api/news?category=lucknow&page=1&perPage=24&q=क्रिकेट` | News list (filter + search + pagination) |
| `GET /api/meta` | Sources, categories, feed status |
| `GET /api/latest-id` | Top 5 article IDs (naya post detect karne ke liye) |
| `GET /api/refresh` | Manual refresh trigger |
| `GET /imgproxy?u=<encoded-url>` | Image proxy (hotlink bypass) |

## ⚙️ Customization

**Refresh time badalna** — `server.js` line ~13:
```js
const REFRESH_MS = 3 * 60 * 1000;   // 3 minute
```

**Naya feed add karna** — `server.js` ke `FEEDS` array mein:
```js
{ url: 'https://example.com/rss', category: 'desh', source: 'Example News' },
```

**Port badalna**:
```bash
PORT=8080 node server.js
```

**Deploy kaise karein** — Render, Railway, Fly.io, ya kisi bhi VPS pe `node server.js` chala do. Free tier pe Render.com sabse aasan hai.

---

Made with ❤️ in Lucknow
