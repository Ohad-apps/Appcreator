const DATA_URL = './data.json';
const REFRESH_MS = 5 * 60 * 1000;
const FETCH_TIMEOUT_MS = 12000;

const elDate = document.getElementById('elDate');
const elUpdated = document.getElementById('elUpdated');
const elLive = document.getElementById('live');
const elCommittees = document.getElementById('committees');
const elPlenum = document.getElementById('plenum');
const elVotes = document.getElementById('votes');
const elNotice = document.getElementById('notice');
const btnRefresh = document.querySelector('.btn-refresh');

let data = null;
let liveLoaded = false;

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function el(tag, cls, html) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  return e;
}
function empty(msg) { return el('div', 'empty', esc(msg)); }
function isoHM(iso) { return String(iso == null ? '' : iso).slice(11, 16); }
function parse(iso) { return new Date(String(iso)); }
function toILKey(d) {
  const off = 2 - d.getTimezoneOffset() / 60;
  return new Date(d.getTime() + off * 3600 * 1000).toISOString().slice(0, 10);
}
function heDate(d) {
  try {
    return d.toLocaleDateString('he-IL-u-ca-hebrew', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  } catch {
    return d.toLocaleDateString('he-IL', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  }
}
function statusOf(s, now) {
  const start = parse(s.start);
  const finish = s.finish ? parse(s.finish) : null;
  const today = toILKey(now);
  const started = start <= now;
  if (finish) {
    if (started && now < finish) return 'live';
    if (now >= finish) return 'past';
    return 'upcoming';
  }
  if (started && toILKey(start) === today && s.status === 'פעילה') return 'live';
  if (toILKey(start) < today) return 'past';
  return 'upcoming';
}

function sampleData() {
  const now = new Date();
  const ymd = toILKey(now);
  const pad = n => String(n).padStart(2, '0');
  const t = (h, m) => `${ymd}T${pad(h)}:${pad(m)}:00+02:00`;
  return {
    updated_at: now.toISOString(),
    date: ymd,
    committee_sessions: [
      { committee: 'הוועדה המסדרת', start: t(9, 30), finish: null, location: 'אולם ועדת הכנסת (קומה 3, אגף הוועדות)', status: 'פעילה' },
      { committee: 'הוועדה הזמנית לכספים', start: t(16, 0), finish: t(17, 30), location: 'אולם ועדת הכספים (קומה 3, אגף הוועדות)', status: 'פעילה' }
    ],
    plenum: [],
    votes: [{
      title: 'הצעת חוק לדוגמה (קריאה שנייה)',
      at: t(12, 15),
      counts: { בעד: 42, נגד: 31, נמנע: 3 },
      voters: [
        { name: 'כמיל אבו רוקן', result: 'בעד' }, { name: 'אמיר אוחנה', result: 'נגד' },
        { name: 'מנסור עבאס', result: 'בעד' }, { name: 'יבגני סובה', result: 'בעד' },
        { name: 'עפר כסיף', result: 'נגד' }, { name: 'גלית דיסטל אטבריאן', result: 'בעד' }
      ]
    }]
  };
}

function fetchWithTimeout(url, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    fetch(url).then(r => { clearTimeout(t); resolve(r); }, e => { clearTimeout(t); reject(e); });
  });
}

async function loadData() {
  try {
    const res = await fetchWithTimeout(DATA_URL, FETCH_TIMEOUT_MS);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const json = await res.json();
    if (!json || typeof json !== 'object') throw new Error('bad payload');
    data = json;
    liveLoaded = true;
    elNotice.classList.remove('show');
  } catch (e) {
    if (!liveLoaded) {
      data = sampleData();
      elNotice.classList.add('show');
    }
  }
  renderAll();
}

function renderAll() {
  renderHeader();
  renderLive();
  renderCommittees();
  renderPlenum();
  renderVotes();
}

function renderHeader() {
  const d = data && data.date ? parse(data.date + 'T00:00:00+02:00') : new Date();
  elDate.textContent = heDate(d);
  const u = data ? data.updated_at : null;
  elUpdated.textContent = u ? `עודכן ${isoHM(u)}` : 'עודכן --:--';
}

function renderLive() {
  const now = new Date();
  const todayKey = toILKey(now);
  const sessions = (data && data.committee_sessions) || [];
  const liveNow = sessions.filter(s => statusOf(s, now) === 'live');
  const upcomingToday = sessions
    .filter(s => statusOf(s, now) === 'upcoming' && toILKey(parse(s.start)) === todayKey)
    .sort((a, b) => parse(a.start) - parse(b.start));
  elLive.innerHTML = '';
  if (liveNow.length) {
    liveNow.forEach(s => {
      const item = el('div', 'live-item');
      item.innerHTML = `<div class="live-dot" aria-hidden="true"></div>
        <div class="live-body"><div class="live-name">${esc(s.committee)}</div>
        <div class="live-sub">${s.location ? esc(s.location) : ''}${s.finish ? ' · עד ' + isoHM(s.finish) : ''}</div></div>`;
      elLive.appendChild(item);
    });
  } else if (upcomingToday.length) {
    const s = upcomingToday[0];
    elLive.appendChild(el('div', 'live-upcoming', `הבא: ועדת <b>${esc(s.committee)}</b> ב-${isoHM(s.start)}${s.location ? ' ב' + esc(s.location) : ''}`));
  } else {
    elLive.appendChild(empty('אין דיונים פעילים כרגע'));
  }
}

function renderCommittees() {
  const now = new Date();
  const sessions = ((data && data.committee_sessions) || []).slice().sort((a, b) => parse(a.start) - parse(b.start));
  elCommittees.innerHTML = '';
  if (!sessions.length) { elCommittees.appendChild(empty('אין דיוני ועדות מתוכננים היום.')); return; }
  sessions.forEach(s => {
    const st = statusOf(s, now);
    const row = el('div', 'tl-row' + (st === 'past' ? ' dim' : ''));
    row.appendChild(el('time', 'tl-time', `${isoHM(s.start)}${s.finish ? '–' + isoHM(s.finish) : '–המשך'}`));
    const body = el('div', 'tl-body');
    body.appendChild(el('div', 'tl-name', esc(s.committee)));
    body.appendChild(el('div', 'tl-loc', esc(s.location || 'מיקום לא מעודכן')));
    const chip = el('span', 'chip chip-' + st, st === 'live' ? 'מתקיים עכשיו' : st === 'upcoming' ? 'בהמשך היום' : 'הסתיים');
    body.appendChild(chip);
    row.appendChild(body);
    elCommittees.appendChild(row);
  });
}

function renderPlenum() {
  const now = new Date();
  const items = ((data && data.plenum) || []).slice().sort((a, b) => parse(a.start) - parse(b.start));
  elPlenum.innerHTML = '';
  if (!items.length) { elPlenum.appendChild(empty('אין ישיבות מליאה מתוכננות.')); return; }
  items.forEach(p => {
    const st = statusOf(p, now);
    const row = el('div', 'pl-item' + (st === 'past' ? ' dim' : ''));
    row.appendChild(el('div', 'pl-time', `${isoHM(p.start)}${p.finish ? '–' + isoHM(p.finish) : ''}`));
    const body = el('div', 'pl-body');
    body.appendChild(el('div', 'pl-name', esc(p.name || 'ישיבת מליאה')));
    const list = el('ul', 'pl-items');
    (p.items || []).forEach(it => {
      const li = el('li');
      li.textContent = `${esc(it.name || '')} – ${esc(it.type || '')}`;
      list.appendChild(li);
    });
    body.appendChild(list);
    row.appendChild(body);
    elPlenum.appendChild(row);
  });
}

function renderVotes() {
  const votes = (data && data.votes) || [];
  const ordered = votes.slice().sort((a, b) => parse(b.at) - parse(a.at));
  elVotes.innerHTML = '';
  if (!ordered.length) { elVotes.appendChild(empty('אין הצבעות אחרונות.')); return; }
  ordered.forEach((v, i) => elVotes.appendChild(voteCard(v, i)));
}

function voteCard(v, i) {
  const c = v.counts || {};
  const yes = Number(c.בעד || 0), no = Number(c.נגד || 0), abs = Number(c.נמנע || 0);
  const total = yes + no + abs;
  const r = n => total ? Math.round(n / total * 100) : 0;
  const py = r(yes), pn = r(no), pa = 100 - py - pn;
  const card = el('div', 'vote-card');
  card.innerHTML = `
    <div class="vote-head">
      <div class="vote-title">${esc(v.title)}</div>
      <div class="vote-time">${isoHM(v.at)}</div>
    </div>
    <div class="vote-bar" aria-label="תוצאות: בעד ${yes}, נגד ${no}, נמנע ${abs}">
      <div class="seg seg-yes" style="width:${py}%"></div>
      <div class="seg seg-no" style="width:${pn}%"></div>
      <div class="seg seg-abs" style="width:${pa}%"></div>
    </div>
    <div class="vote-counts">
      <span class="cg"><span class="dot c-yes" aria-hidden="true"></span>בעד ${yes}</span>
      <span class="cg"><span class="dot c-no" aria-hidden="true"></span>נגד ${no}</span>
      ${abs ? `<span class="cg"><span class="dot c-abs" aria-hidden="true"></span>נמנע ${abs}</span>` : ''}
    </div>
    <button class="vote-expand" type="button" aria-expanded="false" aria-controls="voters-${i}">הצגת מצביעים</button>
    <div class="vote-voters" id="voters-${i}"></div>
  `;
  const btn = card.querySelector('.vote-expand');
  const panel = card.querySelector('.vote-voters');
  function openPanel() {
    if (panel.classList.contains('open')) return;
    const groups = { בעד: [], נגד: [], נמנע: [] };
    (v.voters || []).forEach(vt => { (groups[vt.result] || groups.נמנע).push(esc(vt.name)); });
    panel.innerHTML = Object.entries(groups)
      .filter(([, names]) => names.length)
      .map(([label, names]) => {
        const kind = label === 'בעד' ? 'vg-yes' : label === 'נגד' ? 'vg-no' : 'vg-abs';
        return `<div class="vg"><div class="vgl ${kind}">${label}</div><div class="vgn">${names.join('، ')}</div></div>`;
      }).join('');
    panel.classList.add('open');
    btn.setAttribute('aria-expanded', 'true');
    btn.textContent = 'הסתר מצביעים';
  }
  function closePanel() {
    panel.classList.remove('open');
    btn.setAttribute('aria-expanded', 'false');
    btn.textContent = 'הצגת מצביעים';
  }
  btn.addEventListener('click', ev => { ev.stopPropagation(); panel.classList.contains('open') ? closePanel() : openPanel(); });
  card.addEventListener('click', ev => {
    if (ev.target.closest('.vote-expand, .vote-voters, button')) return;
    panel.classList.contains('open') ? closePanel() : openPanel();
  });
  return card;
}

btnRefresh.addEventListener('click', async () => {
  btnRefresh.disabled = true;
  const old = btnRefresh.textContent;
  btnRefresh.textContent = 'מרענן…';
  await loadData();
  btnRefresh.textContent = old;
  btnRefresh.disabled = false;
});

loadData();
setInterval(loadData, REFRESH_MS);
