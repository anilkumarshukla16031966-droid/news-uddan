/* OpenShelf — shared helpers: config, tracking, ads, browser analytics */
(function () {
  "use strict";

  var CFG = window.__SITE__ || {};

  /* ---------------- tiny DOM helpers ---------------- */
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function fmt(n) { return (n || 0).toLocaleString("en-IN"); }
  function coverHTML(b, big) {
    var h = (b.t.length + b.a.length) % 6, cls = "cover" + (big ? " big" : "");
    var img = b.c ? '<img src="' + esc(b.c) + '" alt="Cover of ' + esc(b.t) + '" ' + (big ? "" : 'loading="lazy" ') + 'referrerpolicy="no-referrer" onerror="this.remove()">' : "";
    return '<div class="' + cls + '" style="--h:' + h + '"><span class="cover-title">' + esc(b.t) + "</span>" + img + "</div>";
  }
  function cardHTML(b) {
    var tags = (b.g || []).slice(0, 2).map(function (g) { return '<span class="tag">' + esc(g) + "</span>"; }).join("");
    var dl = b.d ? '<span class="dlcount">' + fmt(b.d) + " downloads</span>" : "";
    return '<article class="card"><a class="card-link" href="/book.html?id=' + encodeURIComponent(b.i) + '">' + coverHTML(b, false) +
      '<div class="card-body"><h3>' + esc(b.t) + "</h3><p class=\"author\">" + esc(b.a) + '</p><div class="tags">' + tags + "</div>" + dl + "</div></a></article>";
  }
  function dataURL(file) {
    return (CFG.apiBase || "") + "/" + file;
  }

  /* Try the API first (published copy), then the local file. A dead API must
     never break the site, so every fetch falls back. */
  function fetchJSON(file, cb) {
    var urls = CFG.apiBase ? [dataURL(file), "/" + file] : ["/" + file];
    (function next(i) {
      if (i >= urls.length) { cb(null); return; }
      fetch(urls[i], { cache: "no-store" })
        .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
        .then(cb)
        .catch(function () { next(i + 1); });
    })(0);
  }

  function loadData(cb) {
    fetchJSON("books.json", function (d) {
      if (!d) { console.error("books.json could not load"); }
      cb(d);
    });
  }

  /* ---------------- analytics: fire-and-forget page view ---------------- */
  /* GoatCounter counts these server-side, so refreshing cannot inflate the
     number: it records unique visitors, not our own localStorage guesses. */
  function track(path) {
    if (!CFG.gc) return;
    try {
      var url = "https://" + CFG.gc + ".goatcounter.com/count?p=" +
        encodeURIComponent(path || location.pathname) + "&t=" + encodeURIComponent(document.title) +
        "&r=" + encodeURIComponent(document.referrer || "");
      (navigator.sendBeacon ? navigator.sendBeacon(url) : fetch(url, { mode: "no-cors" }));
    } catch (e) { /* ignore */ }
  }

  /* ---------------- ad rendering ---------------- */
  /* ---------------- affiliate / monetisation ---------------- */
  function amzOn() {
    if (CFG.affDefault && String(CFG.affDefault).trim()) return true;
    if (CFG.affLinks && Object.keys(CFG.affLinks).length) return true;
    if (CFG.amazonTag && String(CFG.amazonTag).trim()) return true;
    /* settings.json may still be in flight — fall back to what was saved before */
    try {
      var c = JSON.parse(localStorage.getItem("openshelf.cfgcache") || "{}");
      if (c.amazonTag && String(c.amazonTag).trim()) { CFG.amazonTag = c.amazonTag; return true; }
    } catch (e) { }
    return false;
  }
  /* priority: 1) per-book pasted link  2) default affiliate link  3) amazon tag */
  function bookAffLink(b) {
    var map = CFG.affLinks || {};
    var custom = b && b.i != null ? map[String(b.i)] : "";
    if (custom && String(custom).trim()) return String(custom).trim();
    if (CFG.affDefault && String(CFG.affDefault).trim()) {
      /* {q} is replaced with "title author" so a click-once link can sit on every book */
      return String(CFG.affDefault).replace(/\{q\}/g, encodeURIComponent(((b && b.t) || "") + " " + ((b && b.a) || "")));
    }
    if (CFG.amazonTag && String(CFG.amazonTag).trim()) {
      var q2 = encodeURIComponent(((b && b.t) || "") + " " + ((b && b.a) || ""));
      return "https://www.amazon.in/s?k=" + q2 + "&tag=" + encodeURIComponent(CFG.amazonTag);
    }
    return "";
  }
  function amzLink(b) { return bookAffLink(b); }
  function amzButton(b) {
    var href = bookAffLink(b);
    if (!href) return "";
    var label = CFG.affLabel && String(CFG.affLabel).trim() ? String(CFG.affLabel).trim() : "Buy on Amazon";
    return '<a class="btn" href="' + esc(href) + '" target="_blank" rel="nofollow sponsored noopener">' +
      esc(label) + ' ↗</a>';
  }
  function sponsorHTML() {
    if (!CFG.sponsor || !String(CFG.sponsor).trim()) return "";
    return '<div class="sponsorbox"><span class="muted small">Site sponsor</span><div>' + CFG.sponsor + "</div></div>";
  }

  function adSlot(name) {
    if (!CFG.adsEnabled) return "";

    /* ---- Adsterra (or any network that gives you raw HTML/JS) ---- */
    var raw = (CFG.adCodes || {})[name] || "";
    if (raw && raw.trim()) {
      return '<div class="ad" data-ad-name="' + esc(name) + '">' + raw + "</div>";
    }

    /* ---- Google AdSense ---- */
    if ((CFG.adsProvider || "") === "adsense") {
      var slot = (CFG.adsenseSlots || {})[name] || "";
      if (CFG.adsenseClient && slot) {
        return '<div class="ad"><ins class="adsbygoogle" style="display:block" data-ad-client="' + esc(CFG.adsenseClient) +
          '" data-ad-slot="' + esc(slot) + '" data-ad-format="auto" data-full-width-responsive="true"></ins></div>';
      }
    }

    return '<div class="ad ad-placeholder"><span>Ad space · ' + esc(name) + "</span>" +
      '<a href="/advertise.html">Advertise here →</a></div>';
  }
  function mountAds() {
    if (!CFG.adsEnabled) return;
    document.querySelectorAll("[data-ad]").forEach(function (el) {
      el.innerHTML = adSlot(el.getAttribute("data-ad"));
      /* reading pages: never leave an empty "Ad space" box between the links */
      if (el.getAttribute("data-ad-optional") === "1" && el.querySelector(".ad-placeholder")) {
        el.innerHTML = "";
        el.style.display = "none";
        if (el.parentNode && el.parentNode.classList) el.parentNode.style.display = "none";
      }
    });
    if (CFG.adsenseClient && !document.querySelector("script[data-adsense]")) {
      var s = document.createElement("script");
      s.async = true;
      s.setAttribute("data-adsense", "1");
      s.src = "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=" + encodeURIComponent(CFG.adsenseClient);
      s.crossOrigin = "anonymous";
      document.head.appendChild(s);
    }
    try { (window.adsbygoogle = window.adsbygoogle || []).push({}); } catch (e) { }

    /* re-execute any <script> that arrived via adCodes innerHTML */
    document.querySelectorAll(".ad script").forEach(function (old) {
      var s = document.createElement("script");
      for (var i = 0; i < old.attributes.length; i++) {
        s.setAttribute(old.attributes[i].name, old.attributes[i].value);
      }
      s.text = old.textContent;
      old.parentNode.replaceChild(s, old);
    });
  }

  /* ---------------- contact / telegram wiring ---------------- */
  function wireContact() {
    document.querySelectorAll("[data-tg]").forEach(function (el) {
      if (CFG.telegram) {
        el.textContent = "@" + CFG.telegram;
      } else {
        el.closest(".contact-row") && (el.closest(".contact-row").style.display = "none");
      }
    });
    document.querySelectorAll("a[data-tg-link]").forEach(function (a) {
      if (CFG.telegramUrl) { a.href = CFG.telegramUrl; } else { a.closest(".contact-row") && (a.closest(".contact-row").style.display = "none"); }
    });
    var waOK = !!(CFG.whatsapp && CFG.showWhatsapp !== false && String(CFG.whatsapp).trim());
    document.querySelectorAll("a[data-wa-link]").forEach(function (a) {
      if (waOK) {
        a.href = "https://wa.me/" + CFG.whatsapp;
      } else {
        var row = a.closest(".contact-row") || a.closest("p.contact-opt");
        if (row) { row.style.display = "none"; }
        a.style.display = "none";
      }
    });

    /* Telegram number (tap-to-call) — hidden unless a number is set */
    document.querySelectorAll("[data-tg-number]").forEach(function (el) {
      if (CFG.telegramNumber) {
        el.textContent = CFG.telegramNumber;
        var tel = document.querySelector("a[data-tg-tel]");
        if (tel) tel.href = "tel:" + String(CFG.telegramNumber).replace(/[^+0-9]/g, "");
      } else {
        var box = el.closest(".contact-opt");
        if (box) box.style.display = "none";
      }
    });
    document.querySelectorAll("[data-contact-email]").forEach(function (a) {
      if (CFG.contact) { a.href = "mailto:" + CFG.contact; a.textContent = CFG.contact; }
    });
  }

  function mountSponsor() {
    var el = document.getElementById("sponsorwrap");
    if (!el) return;
    var html = sponsorHTML();
    if (html) { el.innerHTML = html; } else { el.style.display = "none"; }
  }

  function boot() {
    mountAds();
    mountSponsor();
    wireContact();
    var p = location.pathname;
    if (p.indexOf("/admin") === 0) return;           // never track the admin
    track(location.pathname + location.search);
  }

  /* settings.json is published from the admin dashboard, so contact details,
     ad codes and the analytics id can change without rebuilding the site. */
  function start() {
    fetchJSON("settings.json", function (remote) {
      if (remote && typeof remote === "object") {
        for (var k in remote) {
          var v = remote[k];
          if (v === null || v === undefined) continue;
          if (v === "") continue;
          /* empty object/array must not wipe baked-in adCodes / slots */
          if (typeof v === "object" && Object.keys(v).length === 0) continue;
          CFG[k] = v;
        }
        if (CFG.telegram && !CFG.telegramUrl) CFG.telegramUrl = "https://t.me/" + CFG.telegram;
        try { localStorage.setItem("openshelf.cfgcache", JSON.stringify(CFG)); } catch (e) { }
      }
      boot();
      try { document.dispatchEvent(new CustomEvent("os:cfg")); } catch (e) { }
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }

  window.OS = {
    esc: esc, fmt: fmt, coverHTML: coverHTML, cardHTML: cardHTML,
    loadData: loadData, track: track, adSlot: adSlot, mountAds: mountAds, cfg: CFG,
    amzOn: amzOn, amzLink: amzLink, amzButton: amzButton, sponsorHTML: sponsorHTML
  };
})();
