'use strict';

function renderStoryForm({ article = null, categories = {}, states = [], esc = (x) => String(x) } = {}) {
  const editing = !!article;
  const selectedCategory = String(article && article.category || '');
  const selectedState = String(article && article.state || '');
  const title = esc(article && article.title || '');
  const desc = esc(article && article.desc || '');
  const image = esc(article && article.image || '');
  const id = esc(article && article.id || '');
  const categoryRows = Object.entries(categories)
    .filter(([key]) => key !== 'trending' || (editing && selectedCategory === 'trending'));
  const categoryOptions = [`<option value="">कैटेगरी चुनें</option>`, ...categoryRows
    .map(([key, value]) => `<option value="${esc(key)}"${key === selectedCategory ? ' selected' : ''}>${esc(value.label)}</option>`)]
    .join('');
  const stateOptions = [`<option value="">राज्य चुनें</option>`, ...states.map(([key, hi, en]) =>
    `<option value="${esc(key)}"${key === selectedState ? ' selected' : ''}>${esc(hi)} / ${esc(en)}</option>`
  )].join('');
  const previewIsLocal = image.startsWith('/media/') || image === '/images/kapil-panipuri-thumbnail.webp';
  const preview = image
    ? `<img src="${esc(previewIsLocal ? image : `/imgproxy?u=${encodeURIComponent(image)}`)}" alt="मौजूदा thumbnail" style="max-width:220px;max-height:130px;border-radius:8px;object-fit:cover">`
    : '<span style="color:#6b7280">अभी thumbnail नहीं लगी</span>';

  return `
  <div class="card" id="storyForm">
    <h2><span class="b"></span>${editing ? 'खबर संपादित करें' : 'नई खबर डालें'}</h2>
    <form method="POST" action="${editing ? '/admin/edit' : '/admin/add'}" id="storyEditorForm">
      ${editing ? `<input type="hidden" name="id" value="${id}">` : ''}
      <div class="f"><label>हेडलाइन (शीर्षक) *</label>
        <input id="storyTitleInput" name="title" required value="${title}" maxlength="200" placeholder="खबर का शीर्षक"></div>
      <div class="grid">
        <div class="f"><label>कैटेगरी (वैकल्पिक)</label>
          <select id="storyCategoryInput" name="category">${categoryOptions}</select></div>
        <div class="f"><label>राज्य (वैकल्पिक)</label>
          <select id="storyStateInput" name="state">${stateOptions}</select></div>
      </div>
      <div class="hint">कैटेगरी या राज्य चुनना ज़रूरी नहीं है। खाली छोड़ने पर खबर बिना किसी डिफ़ॉल्ट श्रेणी/राज्य के सेव होगी।</div>
      <input type="hidden" name="source" value="News Uddan">
      <input type="hidden" name="byline" value="News Uddan Team">
      <div class="f"><label>खबर का विवरण *</label>
        <textarea id="storyDescriptionInput" name="desc" required rows="14" maxlength="12000" style="min-height:280px;font-size:14.5px;line-height:1.7" placeholder="पूरी खबर अपने शब्दों में लिखें; पैराग्राफ के बीच एक खाली लाइन रखें।">${desc}</textarea>
        <div class="hint">मूल खबर जस की तस सुरक्षित रहेगी। भाषा अपने-आप पहचानी जाएगी; हिंदी पाठक-अनुवाद तभी बनेगा जब सुरक्षित translation provider configure हो। Romanized Hindi को provider के बिना सही पहचानना संभव नहीं हो सकता।</div></div>
      <div class="f">
        <label>खबर की thumbnail — अपने device से फोटो चुनें</label>
        <input id="storyThumbFile" type="file" accept="image/jpeg,image/png,image/webp">
        <label for="articleImage" style="margin-top:8px">Thumbnail URL (फोटो upload पर अपने-आप भरेगा)</label>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
          <input id="articleImage" name="image" type="text" value="${image}" maxlength="2048" placeholder="/images/kapil-panipuri-thumbnail.webp या https://..." style="flex:1;min-width:240px">
          <button id="copyThumbUrl" class="mini" type="button">URL कॉपी करें</button>
          <a id="openThumbUrl" class="mini" href="${image}" target="_blank" rel="noopener noreferrer" style="${image ? '' : 'display:none'}">खोलें ↗</a>
        </div>
        <button id="useKapilStoryPreset" class="mini" type="button" style="margin-top:8px">Kapil की पूरी खबर + thumbnail भरें</button>
        <div class="hint">दिए गए विवरण के अनुसार हेडलाइन, खबर, मनोरंजन, उत्तर प्रदेश और thumbnail भरेंगे; publish से पहले जाँचें।</div>
        <div id="mediaStatus" class="media-status" role="status">Storage status जाँचा जा रहा है…</div>
        <div id="thumbPreview" style="margin-top:8px">${preview}</div>
        <button id="removeThumbButton" class="mini" type="button" style="margin-top:8px;${image ? '' : 'display:none'}">इस खबर से thumbnail हटाएँ</button>
        <div class="hint">PNG/JPEG/WebP; अधिकतम 10 MB। R2 config चालू हो तो फोटो private Cloudflare R2 bucket में जाएगी और इसी खबर से जुड़ेगी। Kapil photo का compressed local URL भी इस अलग build में शामिल है। R2 का free monthly usage सीमित है; सीमा से ज़्यादा उपयोग billable हो सकता है। R2 secrets केवल hosting Environment में रखें, chat/GitHub में नहीं।</div>
      </div>
      <div class="hint" style="background:#fff8e6;border:1px solid #ffe0a3;color:#8a5a00;padding:9px 12px;border-radius:8px;margin-bottom:14px">
        बायलाइन अपने-आप <b>News Uddan Team</b> रहेगी। कृषि/सरकारी योजना के लिए अलग URL, video URL, संदर्भ link या अलग thumbnail panel इस form में नहीं है।
      </div>
      <button id="storySubmitButton" class="btn p" type="submit">${editing ? '✓ बदलाव सुरक्षित करें' : '✓ खबर पब्लिश करें'}</button>
      ${editing ? '<a class="mini" href="/admin" style="margin-left:8px">रद्द करें</a>' : ''}
    </form>
  </div>`;
}

module.exports = { renderStoryForm };
