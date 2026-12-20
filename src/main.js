// Атлас карт: переключение карт из maps/manifest.json,
// вставка SVG в страницу (для кликабельности знаков),
// информационная панель по data-symbol → data/symbols.json.

const canvas = document.getElementById('canvas');
const menu = document.querySelector('.map-menu');
const missingBox = document.getElementById('map-missing');
const hint = document.getElementById('map-hint');
const panel = document.getElementById('info-panel');
const panelBody = document.getElementById('panel-body');

let manifest = [];
let symbolsDB = {};
let currentMap = null;
let zoom = 1;
let loadSeq = 0; // защита от гонки: устаревшая загрузка не перезапишет новую

init().catch(err => {
  menu.innerHTML = `<p class="menu-loading">Не удалось загрузить список карт: ${err.message}</p>`;
});

async function init() {
  [manifest, symbolsDB] = await Promise.all([
    fetchJSON('./maps/manifest.json'),
    fetchJSON('./data/symbols.json').catch(() => ({})),
  ]);
  renderMenu(manifest);
  await selectMap(location.hash.slice(1) || manifest[0]?.id);
  bindZoom();
  bindPanel();
  window.addEventListener('hashchange', () => selectMap(location.hash.slice(1)));
}

async function fetchJSON(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}

/* ---------- меню ---------- */
function renderMenu(maps) {
  menu.textContent = '';
  for (const m of maps) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'menu-item';
    btn.dataset.id = m.id;
    btn.innerHTML =
      `<span class="mi-title">${escapeHTML(m.title)}</span>` +
      (m.subtitle ? `<span class="mi-sub">${escapeHTML(m.subtitle)}</span>` : '') +
      (m.demo ? `<span class="mi-badge">демо</span>` : '');
    btn.addEventListener('click', () => {
      if (location.hash.slice(1) === m.id) selectMap(m.id);
      else location.hash = m.id; // hashchange вызовет selectMap
    });
    menu.appendChild(btn);
  }
}

/* ---------- выбор карты ---------- */
async function selectMap(id) {
  const m = manifest.find(x => x.id === id) || manifest[0];
  if (!m) return;
  currentMap = m;
  closePanel();
  setZoom(1);

  menu.querySelectorAll('.menu-item').forEach(b =>
    b.classList.toggle('active', b.dataset.id === m.id));

  canvas.textContent = '';
  if (!m.file) {
    missingBox.hidden = false;
    hint.hidden = true;
    return;
  }
  missingBox.hidden = true;
  const seq = ++loadSeq;
  try {
    const text = await fetchWithProgress(`./maps/${encodeURIComponent(m.file)}`, (frac) => {
      if (seq === loadSeq) showProgress(frac);
    });
    if (seq !== loadSeq) return; // пользователь уже переключил карту
    showProgress(null, 'Обработка карты…');
    await nextPaint();
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
    if (seq !== loadSeq) return;
    if (doc.querySelector('parsererror')) throw new Error('битый SVG');
    canvas.textContent = '';
    canvas.appendChild(document.importNode(doc.documentElement, true));
    hideProgress();
    bindSymbols();
    hint.hidden = !canvas.querySelector('[data-symbol]');
  } catch {
    if (seq !== loadSeq) return;
    canvas.textContent = '';
    hideProgress();
    missingBox.hidden = false;
    hint.hidden = true;
  }
}

/* ---------- загрузка с прогрессом ---------- */
async function fetchWithProgress(url, onProgress) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(String(r.status));
  const total = Number(r.headers.get('Content-Length')) || 0;
  if (!r.body || !r.body.getReader) { onProgress(-1); return r.text(); }
  const reader = r.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
    received += value.length;
    onProgress(total ? received / total : -1);
  }
  text += decoder.decode();
  return text;
}

function showProgress(frac, label) {
  const box = document.getElementById('map-progress');
  const fill = document.getElementById('mp-fill');
  const pct = document.getElementById('mp-percent');
  const lbl = document.getElementById('mp-label');
  box.hidden = false;
  if (typeof frac === 'number' && frac >= 0) {
    box.classList.remove('indeterminate');
    const p = Math.min(100, Math.round(frac * 100));
    fill.style.width = p + '%';
    pct.textContent = p + '%';
    lbl.textContent = label || 'Загрузка карты…';
  } else {
    box.classList.add('indeterminate');
    pct.textContent = '';
    lbl.textContent = label || 'Загрузка карты…';
  }
}

function hideProgress() {
  document.getElementById('map-progress').hidden = true;
  document.getElementById('map-progress').classList.remove('indeterminate');
}

function nextPaint() {
  return new Promise(res => requestAnimationFrame(() => requestAnimationFrame(res)));
}

/* ---------- кликабельные знаки ---------- */
function bindSymbols() {
  canvas.querySelectorAll('[data-symbol]').forEach(el => {
    el.addEventListener('click', ev => {
      ev.stopPropagation();
      openPanel(el.dataset.symbol);
    });
  });
}

function openPanel(symbolId) {
  const info = symbolsDB[`${currentMap.id}/${symbolId}`];
  if (!info) {
    panelBody.innerHTML =
      `<span class="pb-kind">${escapeHTML(symbolId)}</span>` +
      `<h2>Объект</h2><p class="panel-empty">Для этого знака пока нет описания — добавьте запись в data/symbols.json.</p>`;
  } else {
    const photos = (info.photos || [])
      .map(p => `<img src="./photos/${encodeURIComponent(p)}" alt="" loading="lazy">`)
      .join('');
    panelBody.innerHTML =
      (info.kind ? `<span class="pb-kind">${escapeHTML(info.kind)}</span>` : '') +
      `<h2>${escapeHTML(info.title || symbolId)}</h2>` +
      (info.text ? `<p>${escapeHTML(info.text)}</p>` : '') +
      (photos ? `<div class="panel-photos">${photos}</div>` : '');
  }
  panel.classList.add('open');
}

function closePanel() { panel.classList.remove('open'); }

function bindPanel() {
  document.getElementById('panel-close').addEventListener('click', closePanel);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closePanel(); });
}

/* ---------- масштаб ---------- */
function setZoom(z) {
  zoom = Math.min(6, Math.max(0.25, z));
  canvas.style.transform = zoom === 1 ? '' : `scale(${zoom})`;
}
function bindZoom() {
  document.getElementById('zoom-in').addEventListener('click', () => setZoom(zoom * 1.25));
  document.getElementById('zoom-out').addEventListener('click', () => setZoom(zoom / 1.25));
  document.getElementById('zoom-reset').addEventListener('click', () => setZoom(1));
}

/* ---------- утилиты ---------- */
function escapeHTML(s) {
  return String(s).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
