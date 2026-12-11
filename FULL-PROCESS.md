# 📖 News Uddan — Full Process (Bilkul Shuru se Aakhir tak)

Bhai, ye guide **ekdum zero se** shuru hoti hai. Koi coding knowledge nahi chahiye. Bas 10-15 minute lagenge.

---

# 🎯 Kya karna hai? (3 Steps)

```
STEP 1: Code ko GitHub pe daalo (5 min)
STEP 2: Render.com pe deploy karo (3 min)
STEP 3: Apna permanent link paao! (1 min)
```

Chalo shuru karte hain 👇

---

# STEP 1: GitHub Account + Code Upload

## 1.1 — GitHub account banao (agar nahi hai)

1. Jao: **https://github.com/signup**
2. Email daalo → Password → Username (jaise `rahul-lucknow`) → Verify
3. Free account kaafi hai ✅

## 1.2 — Naya Repository banao

1. Login ke baad, upar right corner mein **"+"** icon → **"New repository"**
2. Bharo:
   - **Repository name**: `news-uddan`
   - **Description**: `Automatic Hindi news website` (optional)
   - **Public** select karo (ya Private — dono chalega)
   - ❌ "Add a README file" pe tick **mat** karo
   - ❌ "Add .gitignore" pe tick **mat** karo
3. **"Create repository"** click karo

Ab tumhare paas ek khaali repo hai. Us page pe kuch commands dikhengi — unhe ignore karo, hum dusra tareeka use karenge.

## 1.3 — Code upload karo (Do tareeke)

### 🔵 Tareeka A: Website se drag-drop (SABSE AASAN — koi command nahi)

1. **Pehle ZIP download karo**: chat mein `news-uddan-deploy.zip` file hai — usko download karo
2. ZIP ko apne computer pe **extract** karo (right-click → Extract)
3. GitHub repo page pe jao
4. **"uploading an existing file"** link click karo (ya **"Add file"** → **"Upload files"**)
5. Extract kiye hue folder ke **andar ki saari files** drag karo:
   ```
   server.js
   package.json
   public/ (folder — iske andar index.html)
   README.md
   .gitignore
   ```
   ⚠️ **Zaroori**: `public` folder bhi upload karna hai — uske andar `index.html` hai
6. Neeche **"Commit changes"** button click karo
7. Ho gaya! ✅ Code GitHub pe hai

### 🟢 Tareeka B: Git commands se (agar computer pe git hai)

```bash
# ZIP extract karke folder mein jao
cd news-uddan

# Git start karo
git init
git add .
git commit -m "News Uddan — automatic Hindi news website"

# Apna GitHub username daalo (apna daalna!)
git remote add origin https://github.com/TUMHARA-USERNAME/news-uddan.git

git branch -M main
git push -u origin main
```

Username/password maangega:
- **Username**: tumhara GitHub username
- **Password**: GitHub **Personal Access Token** (normal password nahi chalega!)
  - Banao: GitHub → Settings → Developer settings → Personal access tokens → Tokens (classic) → Generate new token → `repo` scope tick → Generate → token copy karo (ek baar hi dikhta hai!)

---

# STEP 2: Render.com pe Deploy karo

## 2.1 — Render account banao

1. Jao: **https://render.com**
2. **"Get Started"** → **"GitHub"** button se sign up karo
3. GitHub ko authorize karo (Render ko repo padhne ki permission do)

## 2.2 — Web Service banao

1. Render dashboard pe **"New +"** button (upar right) → **"Web Service"**
2. **"Build and deploy from a Git repository"** → **Next**
3. Apna `news-uddan` repo dikhega → **"Connect"** click karo
   - Nahi dikhe? **"Configure account"** → repo access do

## 2.3 — Settings bharo (IMPORTANT!)

Ye settings bilkul aise bharo:

| Setting | Kya daalna hai |
|---|---|
| **Name** | `news-uddan` (ya jo chaho) |
| **Region** | `Singapore` (India ke paas, fastest) |
| **Branch** | `main` |
| **Runtime** | `Node` |
| **Build Command** | *(khaali chhodo — kuch nahi)* |
| **Start Command** | `node server.js` |
| **Instance Type** | `Free` |

⚠️ **Build Command khaali** chhodna hai — kyunki hamare project mein koi dependencies nahi hain, `npm install` ki zaroorat nahi.

## 2.4 — Deploy!

1. Neeche **"Create Web Service"** button click karo
2. Ab logs dikhenge — **1-2 minute wait karo**
3. Jab logs mein ye dikhe:
   ```
   ⚡ NEWS UDDAN live → http://0.0.0.0:10000
   [refresh] done in 5.2s — 17/17 feeds OK, +850 new
   ```
   **Matlab deploy ho gaya!** 🎉

---

# STEP 3: Apna Permanent Link paao

## 3.1 — Link dhundo

Render dashboard pe tumhare service ka page kholo. Upar ek URL dikhega:

```
https://news-uddan-abc123.onrender.com
```

**Ye tumhara permanent link hai!** 🎉

## 3.2 — Test karo

1. Link click karo (ya copy karke browser mein paste)
2. Pehli baar **30-60 second** lag sakta hai (free tier "wake up" hota hai)
3. Website khul jayegi — Hindi news ke saath!

## 3.3 — Share karo!

Ab ye link **kisi ko bhi** bhej sakte ho:
- WhatsApp pe doston ko
- Instagram bio mein
- Family group mein
- Apne naam se 😎

---

# ❓ Common Problems & Solutions

## Problem 1: Deploy fail hua — "Build failed"

**Reason**: Build Command mein kuch galat hai
**Solution**: Settings → Build Command ko **khaali** karo. Start Command: `node server.js` hona chahiye.

## Problem 2: Site khulti hai par "खबरें लोड नहीं हो पाईं" dikhta hai

**Reason**: Pehla fetch chal raha hai (feeds aane mein 10-15 sec lagte hain)
**Solution**: 30 second wait karo, page refresh karo. Render logs mein `[refresh] done — 17/17 feeds OK` dikhna chahiye.

## Problem 3: Free tier pe site slow hai / sleep ho jati hai

**Reason**: Render free tier 15 min inactivity ke baad sleep karta hai
**Solution**:
- Pehli load pe 30-60 sec lagta hai — normal hai
- Always-on chahiye to **Railway.app** try karo ($5 free credit/month)
- Ya **UptimeRobot** (free) se har 5 min ping karvao taaki sleep na ho

## Problem 4: Purani khabren gayab ho jaati hain restart pe

**Reason**: Free tier pe disk persistent nahi hota
**Solution**: Normal hai — restart pe feeds se dobara load ho jaati hain (2 min mein).

## Problem 5: GitHub push mein "password authentication failed"

**Reason**: GitHub ab normal password accept nahi karta
**Solution**: **Personal Access Token** use karo (Step 1.3 Tareeka B mein bataya hai)

---

# 📊 Kya-kya milega deploy ke baad?

| Feature | Detail |
|---|---|
| **Public link** | `https://news-uddan-XXXX.onrender.com` |
| **HTTPS** | ✅ Free, automatic |
| **Auto-refresh** | ✅ Har 3 minute, nayi khabren khud aati hain |
| **Cost** | ✅ ₹0 (free tier) |
| **Sections** | 9 — होम, टॉप न्यूज़, लखनऊ-यूपी, देश, दुनिया, बिज़नेस, खेल, मनोरंजन, टेक |
| **Sources** | 17 RSS feeds, 30+ publishers |
| **Mobile** | ✅ Responsive |

---

# 🔄 Deploy ke baad update kaise kare?

Agar code mein kuch badalna ho (jaise refresh time, nayi feed add karna):

1. GitHub pe repo kholo
2. File click karo (jaise `server.js`)
3. **Pencil ✏️ icon** click karo
4. Change karo → **"Commit changes"**
5. **Render khud-ba-khud redeploy karega** (1-2 min)

Koi command nahi chahiye — sab automatic hai! ✨

---

# 🆘 Help chahiye?

Agar kahin atak jao, batao — main yahin hoon. Screenshot bhejo ya error message copy karo, main solve kar dunga.

---

**Shabash! Ab tumhare paas apni news website hai — apne naam se, poore internet pe.** 🚀
