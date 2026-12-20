const grid = document.getElementById('grid');
const search = document.getElementById('search');
const tagsNav = document.getElementById('tags');
let apps = [], activeTag = '';

function esc(s) { const d = document.createElement('div'); d.textContent = s ?? ''; return d.innerHTML; }

function render() {
  const q = search.value.trim().toLowerCase();
  const list = apps.filter(a =>
    (!activeTag || (a.tags || []).includes(activeTag)) &&
    (!q || `${a.title} ${a.description} ${(a.tags || []).join(' ')}`.toLowerCase().includes(q)));
  if (!apps.length) {
    grid.innerHTML = `<div class="empty"><div class="big">✨</div>
      <h2>עדיין אין אפליקציות</h2>
      <p>פתחו Issue בריפו, תארו אפליקציה, והגיבו <code>/oc</code> — היא תופיע כאן.</p></div>`;
    return;
  }
  grid.innerHTML = list.length ? list.map(a => `
    <a class="card" href="./apps/${esc(a.slug)}/">
      ${a.thumbnail ? `<img src="${esc(a.thumbnail)}" alt="" loading="lazy" onerror="this.remove()">` : ''}
      <div class="body">
        <h2>${esc(a.icon || '📱')} ${esc(a.title || a.slug)}</h2>
        <p>${esc(a.description || '')}</p>
        <div class="badges">
          ${a.stack ? `<span class="badge stack">${esc(a.stack)}</span>` : ''}
          ${(a.apis || []).map(x => `<span class="badge api">${esc(x)}</span>`).join('')}
          ${(a.tags || []).map(x => `<span class="badge">${esc(x)}</span>`).join('')}
        </div>
      </div>
    </a>`).join('')
    : '<p class="empty">לא נמצאו אפליקציות מתאימות.</p>';
}

try {
  const res = await fetch('./apps/registry.json');
  apps = res.ok ? await res.json() : [];
} catch { apps = []; }
const allTags = [...new Set(apps.flatMap(a => a.tags || []))];
tagsNav.innerHTML = ['', ...allTags].map(t =>
  `<button type="button" data-tag="${esc(t)}" class="${t === '' ? 'on' : ''}">${esc(t || 'הכול')}</button>`).join('');
tagsNav.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  activeTag = b.dataset.tag;
  tagsNav.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
  render();
});
search.addEventListener('input', render);
render();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
