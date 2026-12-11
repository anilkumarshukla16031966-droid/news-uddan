# 🌐 News Uddan — Deploy Guide

Website ko **permanent public link** pe live karne ke 3 tareeke. Sab free hai!

---

## Option 1: Render.com (Sabse Aasan — 5 minute) ⭐ RECOMMENDED

1. **GitHub pe code daalo:**
   ```bash
   cd news-uddan
   git init
   git add .
   git commit -m "News Uddan v1"
   ```
   GitHub pe naya repository banao, phir:
   ```bash
   git remote add origin https://github.com/TUMHARA-USERNAME/news-uddan.git
   git push -u origin main
   ```

2. **Render.com pe jao** → [render.com](https://render.com) → GitHub se signup

3. **"New +" → "Web Service"** click karo

4. Repository select karo → Settings:
   - **Name**: `news-uddan`
   - **Runtime**: `Node`
   - **Build Command**: (khaali chhodo)
   - **Start Command**: `node server.js`
   - **Instance Type**: `Free`

5. **"Create Web Service"** click karo — 2 minute mein live!

6. Tumhara URL: `https://news-uddan-XXXX.onrender.com`

> ⚠️ **Free tier note**: Render free service 15 min inactivity ke baad sleep mode mein jaati hai. Pehli request pe 30-60 second lagta hai. Always-on chahiye to Render ka $7/month plan ya Railway lo.

---

## Option 2: Railway.app (Always-On Free Tier)

1. [railway.app](https://railway.app) → GitHub se login
2. **"New Project" → "Deploy from GitHub repo"**
3. Repo select karo — auto-detect karega Node.js
4. **Settings → Networking → "Generate Domain"** click karo
5. URL mil gaya: `https://news-uddan-production-XXXX.up.railway.app`

Railway $5 free credit/month deta hai — chhoti site ke liye kaafi hai.

---

## Option 3: Apna VPS / Hostinger / DigitalOcean

Agar tumhare paas VPS hai (₹300/month se start):

```bash
# SSH se server pe jao
ssh root@tumhara-ip

# Node.js install
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs

# Code upload (scp ya git se)
git clone https://github.com/TUMHARA-USERNAME/news-uddan.git
cd news-uddan

# PM2 se hamesha chalne wala process banao
sudo npm install -g pm2
pm2 start server.js --name news-uddan
pm2 startup          # server reboot pe auto-start
pm2 save

# Nginx reverse proxy (port 80 pe)
sudo apt install -y nginx
sudo nano /etc/nginx/sites-available/newsuddan
```

Nginx config:
```nginx
server {
    listen 80;
    server_name tumhara-domain.com;

    location / {
        proxy_pass http://localhost:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/newsuddan /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx

# Free SSL (HTTPS)
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d tumhara-domain.com
```

Done! `https://tumhara-domain.com` pe live.

---

## 📦 Local test

```bash
cd news-uddan
node server.js
# Browser: http://localhost:3000
```

---

## 🔧 Deploy ke baad zaroori settings

| Setting | Kahan | Value |
|---|---|---|
| PORT | Platform env var | Server already `process.env.PORT` use karta hai — kuch nahi karna |
| Refresh time | `server.js` line ~13 | `REFRESH_MS = 3 * 60 * 1000` |
| Data persist | Render free | Restart pe data reset hoga. Persistent chahiye to Railway/VPS use karo |

---

## 💡 Free tier comparison

| Platform | Free? | Sleep? | Best for |
|---|---|---|---|
| **Render** | ✅ | 15 min inactivity | Testing, hobby |
| **Railway** | $5 credit | ❌ | Small production |
| **Fly.io** | ✅ limited | ❌ | Production |
| **Vercel** | ✅ | ❌ | ❌ Not ideal (serverless — RSS cron alag chahiye) |
| VPS | ❌ ₹300/mo | ❌ | Full control |

**Vercel kaam nahi karega** is app ke liye kyunki ye long-running server hai (RSS fetch interval chahiye). Render/Railway/VPS use karo.

---

Made with ❤️ in Lucknow
