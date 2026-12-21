const DATA_URL = './data.json';
const REFRESH_MS = 5 * 60 * 1000;
const FETCH_TIMEOUT_MS = 12000;

const elDate = document.getElementById('elDate');
const elCommitteeDate = document.getElementById('elCommitteeDate');
const elVoteTime = document.getElementById('elVoteTime');
const elLive = document.getElementById('live');
const elCommittees = document.getElementById('committees-list');
const elPlenum = document.getElementById('plenum');
const elPlenumEntry = document.getElementById('plenum-entry-content');
const elVotes = document.getElementById('votes-list');
const elNotice = document.getElementById('notice');
const btnRefresh = document.querySelector('.btn-refresh');

const elLiveStream = document.getElementById('live-stream');
const elPlayer = document.getElementById('knesset-player');
const elPlayBtn = document.getElementById('live-play');
const elLiveError = document.getElementById('live-error');
const elNowPlaying = document.getElementById('elNowPlaying');
const elSoundBtn = document.getElementById('btn-sound');
const elPipBtn = document.getElementById('btn-pip');
const elIframe = document.getElementById('live-iframe');

const HLS_SRC = 'https://kneset.gostreaming.tv/p2-kneset/_definst_/myStream/playlist.m3u8';
const HLS_CDN = 'https://cdn.jsdelivr.net/npm/hls.js@1';
const EMBED_SRC = 'https://watch.knesset.tv/?src=' + encodeURIComponent(HLS_SRC) + '&live=true&mute=true';
const STALE_HOURS = 3;

let hls = null;
let hlsPromise = null;
const expanded = new Map();

let streamOK = false;
let streamTimer = null;
let previewStarted = false;
let audioUnmuted = false;
let previewActive = false;
const TAP_ONLY = matchMedia('(prefers-reduced-motion: reduce)').matches || (!!navigator.connection && navigator.connection.saveData);

let data = null;
let liveLoaded = false;
let navReady = false;
let plenumOpenId = null;
let plStreamStarted = false;

// Plenum carousel state
let plContainer = null;
let plPanels = [];        // scroll order: newest -> oldest (rightward swipe reveals newer/future)
let plCurrentIndex = 0;
let plOpenKey = null;     // 'sessionId-agenda' | 'sessionId-votes', only one open at a time
let plPrevBtn = null;
let plNextBtn = null;
let plDots = null;

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;  // RAW text — never esc() here
  return e;
}
function isoHM(iso) { return String(iso == null ? '' : iso).slice(11, 16); }
function parse(iso) { return new Date(String(iso)); }
function toILKey(d) {
  const off = 2 - d.getTimezoneOffset() / 60;
  return new Date(d.getTime() + off * 3600 * 1000).toISOString().slice(0, 10);
}
function ilDate(isoDate) {
  if (!isoDate) isoDate = new Date().toISOString().slice(0, 10);
  const p = String(isoDate).split('-');
  if (p.length === 3) {
    const d = new Date(Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2])));
    try {
      return d.toLocaleDateString('he-IL', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }).replace(/, /, ' · ');
    } catch { return p[2] + ' בדצמבר ' + p[0]; }
  }
  return String(isoDate);
}
function ilDayMonth(isoDate) {
  const p = String(isoDate).split('-');
  if (p.length === 3) {
    const d = new Date(Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2])));
    try {
      return d.toLocaleDateString('he-IL', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' }).replace(/, /, ' · ');
    } catch { return p[2] + ' בדצמבר ' + p[0]; }
  }
  return String(isoDate);
}
function statusOf(s, now) {
  const start = parse(s.start);
  const finish = s.finish ? parse(s.finish) : null;
  const today = toILKey(now);
  const started = start <= now;
  const staleLimit = new Date(now - STALE_HOURS * 60 * 60 * 1000);
  if (finish) {
    if (started && now < finish) return 'live';
    if (now >= finish) return 'past';
    return 'upcoming';
  }
  if (started && toILKey(start) === today && start > staleLimit && s.status === 'פעילה') return 'live';
  if (started && start <= staleLimit) return 'stale';
  if (toILKey(start) < today) return 'past';
  return 'upcoming';
}

function plenumOngoing(p, now) {
  const start = parse(p.start);
  const finish = p.finish ? parse(p.finish) : null;
  return start <= now && (!finish || now < finish);
}
function streamKey(s) { return String(s.start || '') + '|' + String(s.committee || ''); }
function isExpanded(s) { return expanded.get(streamKey(s)) === true; }
function toggleExpand(s) {
  const k = streamKey(s);
  expanded.set(k, !isExpanded(s));
  renderAll();
}

// Plenum: live if start<=now and (finish null and age<12h, or now<future finish).
// Future if start>now. Past otherwise. Handles missing id/votes gracefully.
function plenumStatus(p, now) {
  const start = parse(p.start);
  if (!start || isNaN(start.getTime())) return 'past';
  const finish = p.finish ? parse(p.finish) : null;
  if (start > now) return 'upcoming';
  if (finish) return now < finish ? 'live' : 'past';
  return now - start < 12 * 60 * 60 * 1000 ? 'live' : 'past';
}
function plenumItems() {
  return ((data && data.plenum) || []).map((p, i) => ({ id: p.id || 'pl-' + i, ...p }));
}
function findPlenum(id) { return plenumItems().find(p => String(p.id) === String(id)); }
function findVote(title, at) {
  return (data && data.votes || []).find(v => String(v.title) === String(title) && String(v.at) === String(at));
}

function renderNowPlaying() {
  if (!elNowPlaying || !data) return;
  const now = new Date();
  const sessions = (data.committee_sessions || []);
  const live = sessions.find(s => statusOf(s, now) === 'live');
  if (live) { elNowPlaying.textContent = 'כנראה משודר: משודר כעת: ' + live.committee; return; }
  if (((data.plenum || [])).some(p => plenumOngoing(p, now))) { elNowPlaying.textContent = 'כנראה משודר: משודר כעת: מליאת הכנסת'; return; }
  elNowPlaying.textContent = 'ערוץ הכנסת · שידורים חיים מהמשכן';
}

function clearStreamTimer() { if (streamTimer) { clearTimeout(streamTimer); streamTimer = null; } }

function hideSound() { if (elSoundBtn) elSoundBtn.classList.add('hidden'); }
function showSound() { if (TAP_ONLY) return; if (elSoundBtn) elSoundBtn.classList.remove('hidden'); }

function markStreamOk() {
  if (streamOK) return;
  streamOK = true;
  clearStreamTimer();
  if (elPlayBtn) elPlayBtn.classList.add('hidden');
  if (elIframe) elIframe.classList.add('hidden');
  hideSound();
  try { if (elPlayer) elPlayer.muted = !audioUnmuted; } catch {}
}

const onStreamOk = function () { markStreamOk(); };

function onStreamFail() {
  if (streamOK) return;
  streamOK = true;
  clearStreamTimer();
  showIframeFallback();
}

function showIframeFallback() {
  if (elPlayer) {
    try { elPlayer.pause(); } catch {}
    try { elPlayer.classList.add('hidden'); elPlayer.removeAttribute('src'); elPlayer.load(); } catch {}
  }
  if (hls) { try { hls.destroy(); } catch {} hls = null; }
  if (elPlayBtn) elPlayBtn.classList.add('hidden');
  hideSound();
  if (!elIframe) return;
  elIframe.classList.remove('hidden');
  elIframe.src = EMBED_SRC;
  elIframe.onload = () => { streamOK = true; };
  elIframe.onerror = () => {
    if (streamOK) return;
    streamOK = true;
    if (elLiveError) elLiveError.classList.add('show');
    if (elPlayBtn) elPlayBtn.classList.remove('hidden');
  };
}

async function loadHls() {
  if (hls) return;
  if (!hlsPromise) {
    hlsPromise = new Promise((resolve, reject) => {
      const sc = document.createElement('script');
      sc.src = HLS_CDN;
      sc.onload = resolve;
      sc.onerror = reject;
      document.head.appendChild(sc);
    });
  }
  await hlsPromise;
}

async function startStream(forceMuted) {
  if (!elPlayer) return;
  if (elLiveError) elLiveError.classList.remove('show');
  if (forceMuted !== undefined) audioUnmuted = !forceMuted;
  elPlayer.muted = !audioUnmuted;
  if (elSoundBtn && audioUnmuted) hideSound();
  streamOK = false;
  clearStreamTimer();
  streamTimer = setTimeout(onStreamFail, 8000);
  function trySeal() {
    elPlayer.removeEventListener('loadeddata', onStreamOk);
    elPlayer.removeEventListener('playing', onStreamOk);
    elPlayer.removeEventListener('error', onStreamFail);
    if (hls) { try { hls.off(Hls.Events.ERROR, onStreamFail); } catch {} }
    markStreamOk();
  }
  elPlayer.addEventListener('loadeddata', onStreamOk, { once: true });
  elPlayer.addEventListener('playing', onStreamOk, { once: true });
  elPlayer.addEventListener('error', onStreamFail, { once: true });
  try {
    if (nativeHlsSupported()) {
      elPlayer.src = HLS_SRC;
      elPlayer.load();
    } else {
      await loadHls();
      if (hls) { try { hls.destroy(); } catch {} hls = null; }
      hls = new Hls();
      hls.on(Hls.Events.ERROR, onStreamFail);
      hls.attachMedia(elPlayer);
      hls.loadSource(HLS_SRC);
    }
    await elPlayer.play();
    trySeal();
  } catch (e) {
    // play() rejection alone is not fatal; loadeddata/playing events or the 8s guard decide
  }
}

// Plenum panel live stream reuses the same player logic (muted preview, unmute, PiP, embed fallback).
function hideSoundPl() { const b = document.getElementById('plenum-sound'); if (b) b.classList.add('hidden'); }
function showSoundPl() { if (TAP_ONLY) return; const b = document.getElementById('plenum-sound'); if (b) b.classList.remove('hidden'); }

function markPlenumOk() {
  if (streamOK) return;
  streamOK = true;
  clearStreamTimer();
  const plPlay = document.getElementById('plenum-play');
  const plIframe = document.getElementById('plenum-iframe');
  const plSound = document.getElementById('plenum-sound');
  if (plPlay) plPlay.classList.add('hidden');
  if (plIframe) plIframe.classList.add('hidden');
  if (plSound) plSound.classList.add('hidden');
  try { const v = document.getElementById('plenum-player'); if (v) v.muted = !audioUnmuted; } catch {}
}

function onPlenumStreamOk() { markPlenumOk(); }

function onPlenumStreamFail() {
  if (streamOK) return;
  streamOK = true;
  clearStreamTimer();
  showPlenumIframeFallback();
}

function showPlenumIframeFallback() {
  const plPlayer = document.getElementById('plenum-player');
  const plPlay = document.getElementById('plenum-play');
  const plError = document.getElementById('plenum-error');
  const plIframe = document.getElementById('plenum-iframe');
  if (plPlayer) {
    try { plPlayer.pause(); } catch {}
    try { plPlayer.classList.add('hidden'); plPlayer.removeAttribute('src'); plPlayer.load(); } catch {}
  }
  if (hls) { try { hls.destroy(); } catch {} hls = null; }
  if (plPlay) plPlay.classList.add('hidden');
  if (!plIframe) return;
  plIframe.classList.remove('hidden');
  plIframe.src = EMBED_SRC;
  plIframe.onload = () => { streamOK = true; };
  plIframe.onerror = () => {
    if (streamOK) return;
    streamOK = true;
    if (plError) plError.classList.add('show');
    if (plPlay) plPlay.classList.remove('hidden');
  };
}

async function startPlenumStream(forceMuted) {
  const plPlayer = document.getElementById('plenum-player');
  if (!plPlayer) return;
  const plError = document.getElementById('plenum-error');
  if (plError) plError.classList.remove('show');
  if (forceMuted !== undefined) audioUnmuted = !forceMuted;
  plPlayer.muted = !audioUnmuted;
  const plSound = document.getElementById('plenum-sound');
  if (plSound && audioUnmuted) hideSoundPl();
  else if (plSound && !TAP_ONLY) showSoundPl();
  streamOK = false;
  clearStreamTimer();
  streamTimer = setTimeout(onPlenumStreamFail, 8000);
  function seal() {
    plPlayer.removeEventListener('loadeddata', onPlenumStreamOk);
    plPlayer.removeEventListener('playing', onPlenumStreamOk);
    plPlayer.removeEventListener('error', onPlenumStreamFail);
    if (hls) { try { hls.off(Hls.Events.ERROR, onPlenumStreamFail); } catch {} }
    markPlenumOk();
  }
  plPlayer.addEventListener('loadeddata', onPlenumStreamOk, { once: true });
  plPlayer.addEventListener('playing', onPlenumStreamOk, { once: true });
  plPlayer.addEventListener('error', onPlenumStreamFail, { once: true });
  try {
    if (nativeHlsSupported()) {
      plPlayer.src = HLS_SRC;
      plPlayer.load();
    } else {
      await loadHls();
      if (hls) { try { hls.destroy(); } catch {} hls = null; }
      hls = new Hls();
      hls.on(Hls.Events.ERROR, onPlenumStreamFail);
      hls.attachMedia(plPlayer);
      hls.loadSource(HLS_SRC);
    }
    await plPlayer.play();
    seal();
  } catch (e) { }
}

function pausePlenumPlayer() {
  const v = document.getElementById('plenum-player');
  if (v) { try { v.pause(); v.removeAttribute('src'); v.load(); } catch {} }
  const ifr = document.getElementById('plenum-iframe');
  if (ifr) { ifr.classList.add('hidden'); ifr.src = ''; }
}

function nativeHlsSupported() {
  return !!(elPlayer && elPlayer.canPlayType && elPlayer.canPlayType('application/vnd.apple.mpegurl'));
}

function buildDetails(s) {
  const panel = el('div', 'c-expand');
  const lab = el('div', 'c-expand-label'); lab.textContent = 'סדר היום';
  panel.appendChild(lab);
  const items = (s.items || []);
  if (items.length) {
    items.forEach(it => {
      const row = el('div', 'c-expand-item'); row.textContent = it.name;
      panel.appendChild(row);
    });
  } else {
    const empty = el('div', 'c-expand-empty'); empty.textContent = 'סדר היום לא פורסם';
    panel.appendChild(empty);
  }
  if (s.location) {
    const line = el('div', 'c-expand-line'); line.textContent = 'מיקום · ' + s.location;
    panel.appendChild(line);
  }
  const st = statusOf(s, new Date());
  const line = el('div', 'c-expand-line');
  line.textContent = 'סטטוס · ' + (st === 'live' ? 'מתקיים עכשיו' : st === 'upcoming' ? 'בהמשך היום' : 'הסתיים');
  panel.appendChild(line);
  if (s.broadcast_url) {
    const a = el('a', 'c-watch-link');
    a.href = s.broadcast_url; a.target = '_blank'; a.rel = 'noopener';
    a.textContent = 'לצפייה בשידור הדיון';
    panel.appendChild(a);
  } else if (st === 'live') {
    const b = el('button', 'c-watch-btn'); b.textContent = 'לצפייה בערוץ הכנסת';
    b.addEventListener('click', ev => {
      ev.stopPropagation();
      startStream();
      const sec = document.getElementById('live-stream');
      if (sec) sec.scrollIntoView({ behavior: 'smooth' });
    });
    panel.appendChild(b);
  }
  return panel;
}

// ---------- Plenum: home entry row (under NOW) ----------

function renderPlenumEntry() {
  if (!elPlenumEntry || !data) return;
  const now = new Date();
  const items = plenumItems();
  const live = items.find(p => plenumStatus(p, now) === 'live');
  const upcoming = items
    .filter(p => plenumStatus(p, now) === 'upcoming')
    .sort((a, b) => parse(a.start) - parse(b.start))[0];
  const pastExists = items.some(p => plenumStatus(p, now) === 'past');
  if (!live && !upcoming && !pastExists) { elPlenumEntry.innerHTML = ''; return; }

  const p = live || upcoming;
  const row = el('div', 'pe-row');
  const body = el('div', 'pe-body');
  if (live) {
    const head = el('div', 'pe-head');
    head.appendChild(el('span', 'pe-dot'));
    head.appendChild(el('div', 'pe-title', 'מליאה מתקיימת'));
    body.appendChild(head);
    body.appendChild(el('div', 'pe-time', 'החלה ב־' + isoHM(p.start)));
    if ((p.items || []).length) body.appendChild(el('div', 'pe-teaser', p.items[0].name || ''));
  } else if (upcoming) {
    body.appendChild(el('div', 'pe-title', 'המליאה הבאה'));
    body.appendChild(el('div', 'pe-time', ilDate(String(p.start).slice(0, 10)) + ' · ' + isoHM(p.start)));
  } else {
    body.appendChild(el('div', 'pe-plain', 'אין מליאה מתוזמנת כרגע'));
  }
  row.appendChild(body);
  if (live || upcoming) {
    row.addEventListener('click', function (ev) { ev.stopPropagation(); location.hash = '#plenum/' + p.id; });
  } else if (pastExists) {
    row.addEventListener('click', function (ev) {
      ev.stopPropagation();
      const t = document.getElementById('plenum');
      if (t) t.scrollIntoView({ behavior: 'smooth' });
    });
  }
  elPlenumEntry.appendChild(row);
}

// ---------- Plenum: carousel (replaces plenum list + page dump) ----------

function plPanelW() { return plContainer ? plContainer.clientWidth : 0; }

function renderPlenumHints() {
  const n = plPanels.length;
  if (plDots) {
    plDots.innerHTML = '';
    const frag = document.createDocumentFragment();
    for (let i = 0; i < n; i++) {
      const b = el('button', 'pl-dot' + (i === plCurrentIndex ? ' active' : ''));
      b.type = 'button';
      b.addEventListener('click', function () { plMoveTo(i); });
      frag.appendChild(b);
    }
    plDots.appendChild(frag);
  }
  if (plPrevBtn) plPrevBtn.hidden = plCurrentIndex >= n - 1;
  if (plNextBtn) plNextBtn.hidden = plCurrentIndex <= 0;
}

function plMoveTo(i) {
  plCurrentIndex = i;
  if (plContainer) plContainer.scrollTo({ left: i * plPanelW(), behavior: 'smooth' });
  renderPlenumHints();
}
function plMove(delta) {
  const n = plPanels.length;
  let i = plCurrentIndex + delta;
  if (i < 0) i = 0;
  if (i >= n) i = n - 1;
  plMoveTo(i);
}
function onPlenumScroll() {
  if (!plContainer || plPanels.length === 0) return;
  const w = plContainer.clientWidth || 1;
  let i = Math.round(plContainer.scrollLeft / w);
  if (i < 0) i = 0;
  if (i > plPanels.length - 1) i = plPanels.length - 1;
  if (i !== plCurrentIndex) { plCurrentIndex = i; renderPlenumHints(); }
}
function scrollToPlenumId(id) {
  const i = plPanels.indexOf(findPlenum(id));
  if (i >= 0) plMoveTo(i);
}

function plToggleKey(key) {
  plOpenKey = (plOpenKey === key) ? null : key;
  renderAll();
}

function plExpGroup(label, key, bodyBuilder) {
  const open = plOpenKey === key;
  const row = el('div', 'pl-exp-head');
  row.setAttribute('role', 'button');
  row.setAttribute('aria-expanded', open ? 'true' : 'false');
  row.setAttribute('tabindex', '0');
  row.appendChild(el('span', 'pl-exp-t', open ? '−' : '+'));
  const t = el('span', 'pl-exp-l'); t.textContent = label; row.appendChild(t);
  row.addEventListener('click', function (ev) { ev.stopPropagation(); plToggleKey(key); });
  row.addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); plToggleKey(key); }
  });
  const group = el('div', 'pl-exp-group');
  group.appendChild(row);
  if (open) group.appendChild(bodyBuilder());
  return group;
}

function plAgendaBody(p) {
  const box = el('div', 'pl-exp-body');
  const items = p.items || [];
  if (!items.length) { box.appendChild(el('div', 'pl-exp-empty', 'סדר היום לא פורסם')); return box; }
  const frag = document.createDocumentFragment();
  items.forEach(function (it, i) {
    const row = el('div', 'pl-exp-item');
    const line = el('div', 'pl-exp-line');
    line.appendChild(el('span', 'pl-num', (i + 1) + '.'));
    line.appendChild(el('span', 'pl-txt', it.name || ''));
    row.appendChild(line);
    if (it.type) row.appendChild(el('span', 'pl-type', it.type));
    frag.appendChild(row);
  });
  box.appendChild(frag);
  return box;
}

function plVotesBody(p, st) {
  const box = el('div', 'pl-exp-body');
  const votes = p.votes || [];
  if (!votes.length) {
    box.appendChild(el('div', 'pl-exp-empty', st === 'past' ? 'לא נערכו הצבעות' : 'טרם נערכו הצבעות'));
    return box;
  }
  const frag = document.createDocumentFragment();
  votes.forEach(function (v) {
    const row = el('div', 'pl-vote');
    row.appendChild(el('div', 'pl-vote-title', v.title || ''));
    const timeDiv = el('div', 'pl-vote-time');
    const t = el('span'); t.textContent = isoHM(v.at);
    timeDiv.appendChild(t);
    row.appendChild(timeDiv);
    const top = findVote(v.title, v.at);
    const c = top && top.counts ? top.counts : {};
    const yes = Number(c.בעד || 0), no = Number(c.נגד || 0), abs = Number(c.נמנע || 0);
    const total = yes + no + abs;
    if (total) {
      const r = n => Math.round(n / total * 100);
      const bar = el('div', 'pl-vote-bar');
      const segYes = el('div', 'pl-vote-seg pl-vote-seg--yes'); segYes.style.width = r(yes) + '%';
      const segNo = el('div', 'pl-vote-seg pl-vote-seg--no'); segNo.style.width = r(no) + '%';
      const segAbs = el('div', 'pl-vote-seg pl-vote-seg--abs'); segAbs.style.width = r(abs) + '%';
      bar.appendChild(segYes); bar.appendChild(segNo); bar.appendChild(segAbs);
      row.appendChild(bar);
      const counts = el('div', 'pl-vote-counts');
      counts.textContent = 'בעד ' + yes + ' · נגד ' + no + (abs ? ' · נמנע ' + abs : '');
      row.appendChild(counts);
    }
    frag.appendChild(row);
  });
  box.appendChild(frag);
  return box;
}

function buildPlenumPanel(p, st, now) {
  const panel = el('div', 'pl-panel');
  panel.dir = 'rtl';
  const wrap = el('div', 'pl-wrap');
  panel.appendChild(wrap);

  const labelRow = el('div', 'pl-label-row');
  if (st === 'live') labelRow.appendChild(el('span', 'pl-dot'));
  const label = el('span', 'pl-label');
  label.textContent = st === 'live' ? 'המליאה הנוכחית'
    : st === 'upcoming' ? 'המליאה הבאה' : 'מליאה קודמת';
  labelRow.appendChild(label);
  wrap.appendChild(labelRow);

  const when = el('div', 'pl-when');
  if (st === 'live') {
    when.textContent = ilDayMonth(p.start) + ' · החלה ב־' + isoHM(p.start);
  } else if (st === 'upcoming') {
    when.textContent = ilDayMonth(p.start) + ' · תחל ב־' + isoHM(p.start);
  } else {
    const r = el('span');
    r.dir = 'ltr';
    r.style.fontVariantNumeric = 'tabular-nums';
    r.textContent = isoHM(p.start) + (p.finish ? '-' + isoHM(p.finish) : '');
    when.appendChild(r);
  }
  wrap.appendChild(when);

  if (st === 'live') {
    const pw = el('div', 'player-wrap');
    pw.innerHTML =
      '<video id="plenum-player" controls playsinline muted preload="none"></video>' +
      '<button id="plenum-pip" class="pip-btn" type="button" aria-label="חלון צף" hidden>חלון צף</button>' +
      '<button id="plenum-sound" class="sound-btn hidden" type="button" aria-label="הפעלת קול">הפעלת קול</button>' +
      '<button id="plenum-play" class="live-play" type="button" aria-label="הפעלת שידור חי" direction="ltr">' +
      '<svg class="live-play-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.616v12.768L18.69 12z"/></svg>' +
      '<span class="live-play-text">הפעלת שידור חי</span>' +
      '</button>' +
      '<iframe id="plenum-iframe" class="live-iframe hidden" src="" allowfullscreen></iframe>' +
      '<p id="plenum-error" class="live-error">השידור אינו זמין כרגע</p>';
    wrap.appendChild(pw);

    const plPlay = document.getElementById('plenum-play');
    const plSound = document.getElementById('plenum-sound');
    const plPip = document.getElementById('plenum-pip');
    if (plPlay && !plPlay.dataset.wired) {
      plPlay.dataset.wired = '1';
      plPlay.addEventListener('click', function (ev) { ev.stopPropagation(); audioUnmuted = true; startPlenumStream(false); });
    }
    if (plSound && !plSound.dataset.wired) {
      plSound.dataset.wired = '1';
      plSound.addEventListener('click', function (ev) {
        ev.stopPropagation();
        const plPlayer = document.getElementById('plenum-player');
        if (plPlayer) { plPlayer.muted = false; }
        try { plPlayer.play().catch(function () { }); } catch {}
        hideSoundPl();
      });
    }
    if (plPip && !plPip.dataset.wired) {
      plPip.dataset.wired = '1';
      const plPlayer = document.getElementById('plenum-player');
      if (!document.pictureInPictureEnabled && (plPlayer && typeof plPlayer.webkitSetPresentationMode !== 'function')) {
        plPip.hidden = true;
      } else {
        plPip.addEventListener('click', async function (ev) {
          ev.stopPropagation();
          try {
            if (document.pictureInPictureElement) { await document.exitPictureInPicture(); }
            else if (document.pictureInPictureEnabled) { await plPlayer.requestPictureInPicture(); }
            else if (plPlayer && typeof plPlayer.webkitSetPresentationMode === 'function') { plPlayer.webkitSetPresentationMode('picture-in-picture'); }
          } catch {}
        });
      }
    }
  }

  const items = p.items || [];
  const completedTitles = new Set((data.votes || []).filter(function (v) { return parse(v.at) <= now; }).map(function (v) { return v.title; }));
  const currentItem = st === 'live' ? items.find(function (it) { return !completedTitles.has(it.name || ''); }) : items[0];

  const head = el('div', 'pl-head');
  head.textContent = st === 'live' ? (currentItem ? 'עכשיו על סדר היום' : 'הנושא הבא על סדר היום')
    : 'ראשון על סדר היום';
  wrap.appendChild(head);

  if (currentItem) {
    const it = el('div', 'pl-item'); it.textContent = currentItem.name || '';
    wrap.appendChild(it);
  } else {
    wrap.appendChild(el('div', 'pl-empty', 'סדר היום לא פורסם'));
  }

  const agendaKey = p.id + '-agenda';
  const votesKey = p.id + '-votes';
  wrap.appendChild(plExpGroup('סדר היום המלא (' + items.length + ')', agendaKey, function () { return plAgendaBody(p); }));
  wrap.appendChild(plExpGroup('הצבעות בישיבה (' + (p.votes || []).length + ')', votesKey, function () { return plVotesBody(p, st); }));
  if (st === 'past') {
    const a = el('a', 'pl-watch');
    a.href = 'https://www.knesset.tv/'; a.target = '_blank'; a.rel = 'noopener';
    a.textContent = 'להקלטות באתר ערוץ הכנסת';
    wrap.appendChild(a);
  }

  return panel;
}

function renderPlenum() {
  if (!elPlenum || !data) return;
  const now = new Date();
  plPanels = plenumItems().slice().sort(function (a, b) { return parse(b.start) - parse(a.start); });

  elPlenum.innerHTML = '';
  if (!plPanels.length) {
    elPlenum.appendChild(el('div', 'pl-empty', 'אין ישיבות מליאה מתוכננות'));
    renderPlenumHints();
    return;
  }

  const carousel = el('div', 'pl-carousel');
  const track = el('div', 'pl-track');
  plPanels.forEach(function (p) {
    const st = plenumStatus(p, now);
    track.appendChild(buildPlenumPanel(p, st, now));
  });
  carousel.appendChild(track);
  elPlenum.appendChild(carousel);

  const firstRender = !plContainer;
  plContainer = carousel;
  plPrevBtn = document.getElementById('pl-prev');
  plNextBtn = document.getElementById('pl-next');
  plDots = document.getElementById('pl-dots');

  if (firstRender) {
    const target = plPanels.find(p => plenumStatus(p, now) === 'live')
      || plPanels.find(p => plenumStatus(p, now) === 'upcoming')
      || plPanels.slice().reverse().find(p => plenumStatus(p, now) === 'past');
    plCurrentIndex = target ? plPanels.indexOf(target) : 0;
  } else if (plCurrentIndex >= plPanels.length) {
    plCurrentIndex = plPanels.length - 1;
  }

  plContainer.scrollTo({ left: plCurrentIndex * plPanelW(), behavior: 'auto' });
  renderPlenumHints();

  plContainer.addEventListener('scroll', onPlenumScroll, { passive: true });
  if (!plContainer.dataset.plwired) {
    plContainer.dataset.plwired = '1';
    let sx = 0, sy = 0, t0 = 0;
    plContainer.addEventListener('touchstart', function (e) {
      const t = e.touches[0]; sx = t.clientX; sy = t.clientY; t0 = Date.now();
    }, { passive: true });
    plContainer.addEventListener('touchend', function (e) {
      const t = e.changedTouches[0];
      const dx = t.clientX - sx;
      const dy = Math.abs(t.clientY - sy);
      if (Date.now() - t0 > 300) return;
      if (Math.abs(dx) > 30 && Math.abs(dx) > Math.abs(dy)) {
        dx > 0 ? plMove(-1) : plMove(1);  // rightward swipe = next (future)
      }
    }, { passive: true });
    if (plPrevBtn) plPrevBtn.addEventListener('click', function () { plMove(1); });   // מליאה קודמת = older
    if (plNextBtn) plNextBtn.addEventListener('click', function () { plMove(-1); });  // מליאה הבאה = future
  }

  const live = plPanels.find(p => plenumStatus(p, now) === 'live');
  if (live && !plStreamStarted && !streamOK && !TAP_ONLY) {
    plStreamStarted = true;
    startPlenumStream(true);
  }
}

// ---------- Plenum page ----------

function renderPlenumPage() {
  // Removed: the plenum experience is now the carousel on the home page.
  // Hash #plenum/<id> scrolls the carousel to that panel (see hashchange handler).
}

// ---------- View routing ----------

function updateView() {
  // No separate plenum page view anymore; the carousel lives on the home page.
}

function renderAll() {
  renderHeader();
  renderLive();
  renderNowPlaying();
  renderCommittees();
  renderPlenumEntry();
  renderPlenum();
  renderVotes();
  updateView();
  if (!navReady) { setupNav(); navReady = true; }
  if (plenumOpenId) { scrollToPlenumId(plenumOpenId); plenumOpenId = null; }
}

function renderHeader() {
  const u = data ? data.updated_at : null;
  const hm = u ? isoHM(u) : '--:--';
  elDate.innerHTML = ilDate(data ? data.date : null) + ' · עודכן <span dir="ltr" style="font-variant-numeric:tabular-nums">' + hm + '</span>';
  if (data && data.date) {
    const p = data.date.split('-');
    elCommitteeDate.textContent = p[2] + '.' + p[1];
  }
  if (data && data.votes && data.votes.length) {
    const latest = data.votes.slice().sort((a, b) => parse(b.at) - parse(a.at))[0];
    const p = latest.at.split('T')[0].split('-');
    elVoteTime.innerHTML = '<span dir="ltr" style="font-variant-numeric:tabular-nums">' + p[2] + '.' + p[1] + ' · ' + isoHM(latest.at) + '</span>';
  }
}

function renderLive() {
  const now = new Date();
  const sessions = (data && data.committee_sessions) || [];
  const liveNow = sessions.filter(s => statusOf(s, now) === 'live');
  const upcomingToday = sessions
    .filter(s => statusOf(s, now) === 'upcoming' && toILKey(parse(s.start)) === toILKey(now))
    .sort((a, b) => parse(a.start) - parse(b.start));
  elLive.innerHTML = '';
  const label = el('div', 'now-label');
  label.innerHTML = '<span class="now-dot" aria-hidden="true"></span><span class="now-text">עכשיו</span>';
  elLive.appendChild(label);
  if (liveNow.length) {
    liveNow.forEach(s => {
      const name = el('div', 'now-name now-tappable', s.committee);
      name.addEventListener('click', ev => { ev.stopPropagation(); toggleExpand(s); });
      elLive.appendChild(name);
      if (s.location) elLive.appendChild(el('div', 'now-loc', s.location));
      if (isExpanded(s)) elLive.appendChild(buildDetails(s));
    });
  } else {
    elLive.appendChild(el('div', 'now-none', 'אין דיונים פעילים כרגע'));
    if (upcomingToday.length) {
      const s = upcomingToday[0];
      elLive.appendChild(el('div', 'now-upcoming', 'הבא: <span dir="ltr" style="font-variant-numeric:tabular-nums">' + isoHM(s.start) + '</span> · ' + s.committee + (s.location ? ' · ' + s.location : '')));
    }
  }
}

function renderCommittees() {
  const now = new Date();
  const sessions = ((data && data.committee_sessions) || []).slice().sort((a, b) => parse(a.start) - parse(b.start));
  elCommittees.innerHTML = '';
  if (!sessions.length) { elCommittees.appendChild(el('div', 'pl-empty', 'אין דיוני ועדות מתוכננים היום.')); return; }
  const frag = document.createDocumentFragment();
  sessions.forEach(s => {
    const st = statusOf(s, now);
    const row = el('div', 'c-row' + (st === 'past' || st === 'stale' ? ' c-past' : ''));
    const body = el('div', 'c-body');
    body.appendChild(el('div', 'c-name', s.committee));
    if (s.location) body.appendChild(el('div', 'c-loc', s.location));
    const statusText = st === 'live' ? 'מתקיים עכשיו'
      : st === 'upcoming' ? 'בהמשך היום'
      : st === 'stale' ? 'החל ב־' + isoHM(parse(s.start)) + ' · שעת סיום לא פורסמה'
      : 'הסתיים';
    body.appendChild(el('div', 'c-status' + (st === 'live' ? ' c-status--live' : st === 'stale' ? ' c-stale' : ''), statusText));
    row.appendChild(body);
    const time = el('time', 'c-time');
    time.dir = 'ltr';
    time.style.fontVariantNumeric = 'tabular-nums';
    time.textContent = isoHM(s.start) + (s.finish ? '–' + isoHM(s.finish) : '');
    row.appendChild(time);
    const chev = el('span', 'c-chevron', isExpanded(s) ? '−' : '+');
    row.appendChild(chev);
    row.addEventListener('click', ev => { ev.stopPropagation(); toggleExpand(s); });
    frag.appendChild(row);
    if (isExpanded(s)) frag.appendChild(buildDetails(s));
  });
  elCommittees.appendChild(frag);
}

function voteCountsText(c) {
  const parts = [];
  if (c.בעד != null) parts.push('בעד ' + c.בעד);
  if (c.נגד != null) parts.push('נגד ' + c.נגד);
  if (c.נמנע != null) parts.push('נמנע ' + c.נמנע);
  return parts.join(' · ');
}

function countItem(label, labelCls, num, numCls) {
  const c = el('div', 'count');
  c.appendChild(el('span', 'count-label ' + labelCls, label));
  c.appendChild(el('span', 'count-num ' + numCls, num));
  return c;
}

function voteCard(v, i, big) {
  const c = v.counts || {};
  const yes = Number(c.בעד || 0), no = Number(c.נגד || 0), abs = Number(c.נמנע || 0);
  const total = yes + no + abs;
  const r = n => total ? Math.round(n / total * 100) : 0;
  const py = r(yes), pn = r(no), pa = 100 - py - pn;

  const card = el('div', big ? 'vote-main' : 'vote-row');

  if (big) {
    card.appendChild(el('h1', 'vote-title', v.title || ''));
    const bar = el('div', 'vote-bar');
    bar.setAttribute('aria-label', 'תוצאות: בעד ' + yes + ', נגד ' + no + ', נמנע ' + abs);
    const segYes = el('div', 'seg seg-yes'); segYes.style.width = py + '%';
    const segNo = el('div', 'seg seg-no'); segNo.style.width = pn + '%';
    const segAbs = el('div', 'seg seg-abs'); segAbs.style.width = pa + '%';
    bar.appendChild(segYes); bar.appendChild(segNo); bar.appendChild(segAbs);
    card.appendChild(bar);
    const counts = el('div', 'vote-counts');
    counts.appendChild(countItem('בעד', 'count-label--yes', yes, 'count-num--yes'));
    counts.appendChild(countItem('נגד', 'count-label--no', no, 'count-num--no'));
    card.appendChild(counts);
  } else {
    const body = el('div', 'vote-row-body');
    body.appendChild(el('div', 'vote-row-title', v.title || ''));
    const countsDiv = el('div', 'vote-row-counts'); countsDiv.textContent = voteCountsText(c);
    body.appendChild(countsDiv);
    card.appendChild(body);
    const t = el('time', 'vote-row-time'); t.dir = 'ltr'; t.style.fontVariantNumeric = 'tabular-nums'; t.textContent = isoHM(v.at);
    card.appendChild(t);
  }

  const foot = el('div', 'vote-foot');
  const btn = el('button', 'vote-expand', 'הצגת מצביעים');
  const panel = el('div', 'vote-voters');
  foot.appendChild(btn);
  foot.appendChild(panel);
  card.appendChild(foot);

  function openPanel() {
    if (panel.classList.contains('open')) return;
    const groups = { בעד: [], נגד: [], נמנע: [] };
    (v.voters || []).forEach(vt => { (groups[vt.result] || groups.נמנע).push(vt.name); });
    panel.innerHTML = Object.entries(groups)
      .filter(([, names]) => names.length)
      .map(function (pair) {
        const label = pair[0], names = pair[1];
        const kind = label === 'בעד' ? 'vg-yes' : label === 'נגד' ? 'vg-no' : 'vg-abs';
        return '<div class="vg"><div class="vgl ' + kind + '">' + label + '</div><div class="vgn">' + names.join(', ') + '</div></div>';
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

function renderVotes() {
  const votes = (data && data.votes) || [];
  const ordered = votes.slice().sort((a, b) => parse(b.at) - parse(a.at));
  elVotes.innerHTML = '';
  if (!ordered.length) { elVotes.appendChild(el('div', 'pl-empty', 'אין הצבעות אחרונות.')); return; }
  elVotes.appendChild(voteCard(ordered[0], 0, true));
  ordered.slice(1).forEach((v, i) => elVotes.appendChild(voteCard(v, i + 1, false)));
}

function setNavActive(hash) {
  document.querySelectorAll('.nav-item').forEach(a => {
    a.classList.toggle('active', a.hash === hash);
  });
}
function updateNav() {
  if (plenumOpenId) return;
  const y = window.scrollY || 0;
  const com = document.getElementById('committees');
  const pln = document.getElementById('plenum');
  const votes = document.getElementById('votes');
  let hash = '#top';
  if (votes && y + 120 >= votes.offsetTop) hash = '#votes';
  else if (com && y + 120 >= com.offsetTop) hash = '#committees';
  else if (pln && y + 120 >= pln.offsetTop) hash = '#plenum';
  setNavActive(hash);
}
function setupNav() {
  updateNav();
  window.addEventListener('scroll', updateNav, { passive: true });
  document.querySelectorAll('.nav-item').forEach(a => {
    a.addEventListener('click', ev => {
      ev.preventDefault();
      const id = a.hash.slice(1);
      if (plenumOpenId) {
        if (id === 'plenum') return;
        plenumOpenId = null;
        renderAll();
      }
      if (!id) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
      const target = document.getElementById(id);
      if (target) target.scrollIntoView({ behavior: 'smooth' });
      else window.scrollTo({ top: 0, behavior: 'smooth' });
      setNavActive(a.hash);
    });
  });
}

window.addEventListener('hashchange', function () {
  const hash = location.hash || '#top';
  const m = hash.match(/^#plenum\/(.+)$/);
  if (m && data) {
    const id = m[1];
    if (findPlenum(id)) {
      plenumOpenId = id;
      setNavActive('#plenum');
      if (document.getElementById('pl-track')) { scrollToPlenumId(id); return; }
      renderAll();
      return;
    }
  }
  plenumOpenId = null;
  pausePlenumPlayer();
  renderAll();
});

btnRefresh.addEventListener('click', async () => {
  btnRefresh.disabled = true;
  const old = btnRefresh.textContent;
  btnRefresh.textContent = 'מרענן…';
  await loadData();
  btnRefresh.textContent = old;
  btnRefresh.disabled = false;
});

function sampleData() {
  const now = new Date();
  const ymd = toILKey(now);
  const pad = n => String(n).padStart(2, '0');
  const t = (h, m) => `${ymd}T${pad(h)}:${pad(m)}:00+02:00`;
  const y = new Date(now); y.setDate(y.getDate() - 1);
  const ymd2 = toILKey(y);
  const t2 = (h, m) => `${ymd2}T${pad(h)}:${pad(m)}:00+02:00`;
  return {
    updated_at: now.toISOString(),
    date: ymd,
    committee_sessions: [
      { committee: 'הוועדה המסדרת', start: t(9, 30), finish: null, location: 'אולם ועדת הכנסת (קומה 3, אגף הוועדות)', status: 'פעילה' },
      { committee: 'הוועדה הזמנית לכספים', start: t(16, 0), finish: t(17, 30), location: 'אולם ועדת הכספים (קומה 3, אגף הוועדות)', status: 'פעילה' }
    ],
    plenum: [{
      id: 'pl-sample',
      name: 'ישיבת מליאה שבועית',
      start: t(12, 0),
      finish: null,
      items: [
        { name: 'הצעת חוק לדוגמה (קריאה שנייה)', type: 'הצעת חוק' },
        { name: 'נאומים בני דקה מסיעות הבית', type: 'פריטי מליאה' }
      ],
      votes: [{ title: 'הצעת חוק לדוגמה (קריאה שנייה)', at: t(10, 30) }]
    }, {
      id: 'pl-sample-past',
      name: 'ישיבת מליאה קודמת',
      start: t2(16, 0),
      finish: t2(19, 0),
      items: [
        { name: 'נאומים בני דקה', type: 'פריטי מליאה' },
        { name: 'הצהרת אמונים של חברת הכנסת למליאה', type: 'פריטי מליאה' }
      ],
      votes: [{ title: 'הצעה לדוגמה למליאה', at: t2(18, 30) }]
    }],
    votes: [{
      title: 'הצעת חוק לדוגמה (קריאה שנייה)',
      at: t(10, 30),
      counts: { בעד: 42, נגד: 31, נמנע: 3 },
      voters: [
        { name: 'כמיל אבו רוקן', result: 'בעד' }, { name: 'אמיר אוחנה', result: 'נגד' },
        { name: 'מנסור עבאס', result: 'בעד' }, { name: 'יבגני סובה', result: 'בעד' },
        { name: 'עפר כסיף', result: 'נגד' }, { name: 'גלית דיסטל אטבריאן', result: 'בעד' }
      ]
    }, {
      title: 'הצעה לדוגמה למליאה',
      at: t2(18, 30),
      counts: { בעד: 30, נגד: 25, נמנע: 2 },
      voters: [
        { name: 'כמיל אבו רוקן', result: 'בעד' }, { name: 'אמיר אוחנה', result: 'נגד' },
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
  plenumOpenId = null;
  const hash = location.hash || '#top';
  if (hash.startsWith('#plenum/')) {
    const id = hash.slice(8);
    if (findPlenum(id)) plenumOpenId = id;
    else location.hash = '#top';
  }
  renderAll();
}

function setPreview(active) {
  if (TAP_ONLY) return;
  if (active === previewActive) return;
  previewActive = active;
  if (active) { previewStarted = true; startStream(true); showSound(); }
  else if (!audioUnmuted) { try { elPlayer.pause(); } catch {} }
}

function setupPreview() {
  if (TAP_ONLY) return;
  const io = new IntersectionObserver((entries) => {
    const any = entries.some(e => e.isIntersecting);
    if (any) { if (!previewActive) setPreview(true); }
    else if (!audioUnmuted) setPreview(false);
  }, { rootMargin: '-150px', threshold: 0 });
  if (elLiveStream) io.observe(elLiveStream);
  if (elLive) io.observe(elLive);
}
setupPreview();

if (elPipBtn) {
  if (!document.pictureInPictureEnabled && (elPlayer && typeof elPlayer.webkitSetPresentationMode !== 'function')) {
    elPipBtn.hidden = true;
  } else {
    elPipBtn.addEventListener('click', async ev => {
      ev.stopPropagation();
      try {
        if (document.pictureInPictureElement) { await document.exitPictureInPicture(); }
        else if (document.pictureInPictureEnabled) { await elPlayer.requestPictureInPicture(); }
        else if (elPlayer && typeof elPlayer.webkitSetPresentationMode === 'function') { elPlayer.webkitSetPresentationMode('picture-in-picture'); }
      } catch {}
    });
  }
}

if (elPlayBtn) elPlayBtn.addEventListener('click', ev => { ev.stopPropagation(); audioUnmuted = true; startStream(false); });

if (elSoundBtn) elSoundBtn.addEventListener('click', ev => {
  ev.stopPropagation();
  if (elIframe && !elIframe.classList.contains('hidden')) return;
  audioUnmuted = true;
  elPlayer.muted = false;
  hideSound();
  try { elPlayer.play().catch(() => {}); } catch {}
});

loadData();
setInterval(loadData, REFRESH_MS);
