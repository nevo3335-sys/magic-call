(() => {
'use strict';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const store = {
  get(k, d) { try { const v = localStorage.getItem('mc.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('mc.' + k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem('mc.' + k); } catch {} }
};
const DEF = { platform: 'auto', caller: 'מספר פרטי', alarm: '07:00', showAlarm: true, voice: '', rate: 0.95, pitch: 1,
  ring: true, vol: 0.7, vibrate: true, ringDelay: 2, speakDelay: 1, autoEnd: 0, pin: '', relay: 'https://ntfy.sh' };
let cfg = { ...DEF, ...store.get('cfg', {}) };
const saveCfg = () => store.set('cfg', cfg);
let role = store.get('role', null);
let room = store.get('room', null);
let setupDone = store.get('setup', false);

const UA = navigator.userAgent || '';
const isIOS = /iPhone|iPad|iPod/.test(UA) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches || navigator.standalone === true;
const style = () => cfg.platform === 'auto' ? (isIOS ? 'ios' : 'android') : cfg.platform;
function applyStyle() { document.body.classList.remove('ios', 'android'); document.body.classList.add(style()); }

/* ---------------- כלים ---------------- */
let toastT;
function toast(t, ms = 2400) { const el = $('#toast'); el.textContent = t; el.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => el.hidden = true, ms); }
const pad = n => String(n).padStart(2, '0');
const ALPH = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function genRoom() { const a = new Uint32Array(10); crypto.getRandomValues(a); return [...a].map(x => ALPH[x % ALPH.length]).join(''); }
function normRoom(s) {
  s = String(s || ''); const m = s.match(/h=([A-Za-z0-9]+)/); if (m) s = m[1];
  s = s.toUpperCase().replace(/[^A-Z0-9]/g, ''); return s.length === 10 ? s : null;
}
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const linkUrl = () => location.origin + location.pathname + '#h=' + room;

/* ---------------- מסכים ---------------- */
function show(id) { $$('.screen').forEach(s => s.classList.toggle('active', s.id === id)); }

/* ---------------- תקשורת ---------------- */
const Link = {
  bc: null, es: null, seen: new Set(), lastPeer: 0, onMsg: null, relayOk: false, pingT: null, key: '',
  open(onMsg) {
    this.close(); this.onMsg = onMsg; if (!room) return;
    const topic = 'mgc-' + room.toLowerCase(); this.key = topic;
    try { this.bc = new BroadcastChannel(topic); this.bc.onmessage = e => this.recv(e.data); } catch {}
    try {
      this.es = new EventSource(cfg.relay.replace(/\/$/, '') + '/' + topic + '/sse');
      this.es.onopen = () => { this.relayOk = true; };
      this.es.onerror = () => { this.relayOk = false; };
      this.es.onmessage = e => {
        try { const d = JSON.parse(e.data); if (d.event && d.event !== 'message') return; this.recv(JSON.parse(d.message), d.time); } catch {}
      };
    } catch {}
    this.send({ type: 'ping' });
    this.pingT = setInterval(() => this.send({ type: 'ping' }), 6000);
  },
  close() { clearInterval(this.pingT); try { this.bc && this.bc.close(); } catch {} try { this.es && this.es.close(); } catch {} this.bc = this.es = null; },
  recv(m, serverTime) {
    if (!m || m.from === role || this.seen.has(m.id)) return;
    if (serverTime && Math.abs(Date.now() / 1000 - serverTime) > 90 && m.type !== 'ping') return;
    this.seen.add(m.id); if (this.seen.size > 200) this.seen = new Set([...this.seen].slice(-80));
    this.lastPeer = Date.now();
    if (m.type !== 'ping') this.onMsg && this.onMsg(m);
  },
  send(m) {
    m.id = uid(); m.from = role; m.ts = Date.now();
    try { this.bc && this.bc.postMessage(m); } catch {}
    try { fetch(cfg.relay.replace(/\/$/, '') + '/' + this.key, { method: 'POST', body: JSON.stringify(m), keepalive: true }).catch(() => {}); } catch {}
  },
  alive() { return Date.now() - this.lastPeer < 17000; }
};

/* ---------------- שמע: צלצול וקול ---------------- */
let actx = null, ringT = null, vibT = null, voices = [];
function unlockAudio() {
  try {
    if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state !== 'running') actx.resume();
  } catch {}
  try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } catch {}
}
function loadVoices() { try { voices = speechSynthesis.getVoices() || []; } catch { voices = []; } }
try { loadVoices(); speechSynthesis.addEventListener('voiceschanged', () => { loadVoices(); fillVoices(); }); } catch {}
function pickVoice() {
  if (cfg.voice) { const v = voices.find(v => v.voiceURI === cfg.voice); if (v) return v; }
  return voices.find(v => /^he/i.test(v.lang) || /^iw/i.test(v.lang)) || null;
}
function note(t, f, d, g = 0.2) {
  const o = actx.createOscillator(), o2 = actx.createOscillator(), gn = actx.createGain();
  o.type = 'sine'; o2.type = 'triangle'; o.frequency.value = f; o2.frequency.value = f * 2;
  gn.gain.setValueAtTime(0.0001, t0 + t); gn.gain.exponentialRampToValueAtTime(g * cfg.vol, t0 + t + 0.01);
  gn.gain.exponentialRampToValueAtTime(0.0001, t0 + t + d);
  o.connect(gn); o2.connect(gn); gn.connect(actx.destination); o.start(t0 + t); o2.start(t0 + t); o.stop(t0 + t + d + .05); o2.stop(t0 + t + d + .05);
}
let t0 = 0, t = 0;
function ringBurst() {
  if (!actx || actx.state !== 'running') return;
  t0 = actx.currentTime; 
  const seq = style() === 'ios'
    ? [[784, 0], [988, .16], [1175, .32], [988, .48], [784, .64], [988, .8], [1175, .96], [1319, 1.12]]
    : [[659, 0], [784, .18], [988, .36], [784, .54], [659, .9], [784, 1.08], [988, 1.26], [784, 1.44]];
  seq.forEach(([f, s]) => { t = s; note(t, f, .32, .22); });
}
function startRing() {
  stopRing();
  if (cfg.ring) { ringBurst(); ringT = setInterval(ringBurst, 2600); }
  if (cfg.vibrate && navigator.vibrate) { const v = () => navigator.vibrate([700, 350, 700, 350]); v(); vibT = setInterval(v, 2100); }
}
function stopRing() { clearInterval(ringT); clearInterval(vibT); ringT = vibT = null; try { navigator.vibrate && navigator.vibrate(0); } catch {} }
let speakDone = null;
function speak(text, done) {
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text); const v = pickVoice();
    u.lang = v ? v.lang : 'he-IL'; if (v) u.voice = v; u.rate = +cfg.rate; u.pitch = +cfg.pitch; u.volume = 1;
    u.onend = u.onerror = () => { if (done) { const d = done; done = null; d(); } };
    speechSynthesis.speak(u);
    if (speechSynthesis.paused) speechSynthesis.resume();
  } catch { done && done(); }
}

/* ---------------- שמירת מסך דלוק ---------------- */
let wake = null;
async function keepAwake() { try { if (navigator.wakeLock && !wake) { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => wake = null); } } catch {} }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && role === 'performer') keepAwake(); });

/* ---------------- הקוסם: שעון ושיחה ---------------- */
function tick() {
  const d = new Date();
  $('#time').textContent = pad(d.getHours()) + ':' + pad(d.getMinutes());
  $('#date').textContent = d.toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'long' });
  $('#alarm').style.display = cfg.showAlarm ? '' : 'none';
  $('#alarmTxt').textContent = cfg.alarm;
}
setInterval(() => { if (role === 'performer') tick(); }, 5000);

let call = null, ringDelayT = null, missT = null, timerT = null, endT = null;
function incomingFrom(m) {
  if (call) return;
  call = { name: (m.name || '').trim() || cfg.caller, text: m.text || '', state: 'pending', t0: 0 };
  ringDelayT = setTimeout(showIncoming, Math.max(0, +cfg.ringDelay) * 1000);
}
function avatarLetter(n) { return (n.replace(/[^\p{L}\p{N}]/gu, '')[0] || '#'); }
function showIncoming() {
  if (!call) return;
  call.state = 'ringing';
  $('#incName').textContent = call.name; $('#incAv').textContent = avatarLetter(call.name);
  $('#incLabel').textContent = style() === 'ios' ? 'שיחה נכנסת' : 'שיחה נכנסת…';
  show('incoming'); startRing(); Link.send({ type: 'status', s: 'ringing' });
  missT = setTimeout(() => finish('missed'), 45000);
}
function answer() {
  if (!call || call.state !== 'ringing') return;
  unlockAudio(); stopRing(); clearTimeout(missT);
  call.state = 'active'; call.t0 = Date.now();
  $('#icName').textContent = call.name; $('#icAv').textContent = avatarLetter(call.name);
  $('#icCap').textContent = ''; $('#icTimer').textContent = '00:01';
  show('incall');
  timerT = setInterval(() => { const s = Math.floor((Date.now() - call.t0) / 1000) + 1; $('#icTimer').textContent = pad(Math.floor(s / 60)) + ':' + pad(s % 60); }, 500);
  Link.send({ type: 'status', s: 'answered' });
  const text = call.text;
  setTimeout(() => {
    if (!call) return;
    $('#icCap').textContent = text;
    speak(text, () => { if (call && +cfg.autoEnd > 0) endT = setTimeout(() => finish('ended'), cfg.autoEnd * 1000); });
  }, Math.max(0, +cfg.speakDelay) * 1000);
}
function finish(status, quiet) {
  const had = call; stopRing(); clearTimeout(ringDelayT); clearTimeout(missT); clearTimeout(endT); clearInterval(timerT);
  try { speechSynthesis.cancel(); } catch {}
  call = null;
  if (role === 'performer') show(setupDone ? 'performer' : 'setupP');
  if (had && !quiet) Link.send({ type: 'status', s: status });
}
$('#btnAnswer').addEventListener('click', answer);
$('#btnDecline').addEventListener('click', () => finish('declined'));
$('#btnEnd').addEventListener('click', () => finish('ended'));

function onPerformerMsg(m) {
  if (m.type === 'call') incomingFrom(m);
  else if (m.type === 'cancel') finish('ended', true);
}
function selfTest() {
  closeSettings(); if (role !== 'performer') { toast('בדיקה זמינה רק במצב קוסם'); return; }
  unlockAudio(); show('performer'); tick();
  incomingFrom({ name: cfg.caller, text: 'הקלף שבחרת הוא מלכה תלתן' });
}

/* ---------------- העוזר: לוח הבקרה ---------------- */
const RANKS = ['אס', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'נסיך', 'מלכה', 'מלך'];
const SUITS = [['לב', '♥', 1], ['יהלום', '♦', 1], ['תלתן', '♣', 0], ['עלה', '♠', 0]];
const COLORS = ['אדום', 'כחול', 'ירוק', 'צהוב', 'כתום', 'סגול', 'ורוד', 'שחור', 'לבן'];
const sel = { mode: 'card', rank: null, suit: null, num: '', color: null };
let dirty = false;

function buildHelper() {
  const rk = $('#ranks'); rk.innerHTML = '';
  RANKS.forEach(r => { const b = document.createElement('button'); b.className = 'opt'; b.textContent = r; b.dataset.v = r; rk.appendChild(b); });
  const su = $('#suits'); su.innerHTML = '';
  SUITS.forEach(([n, g, red]) => { const b = document.createElement('button'); b.className = 'opt' + (red ? ' red' : ''); b.dataset.v = n; b.textContent = g + ' ' + n; su.appendChild(b); });
  const np = $('#numpad'); np.innerHTML = '';
  ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫'].forEach(k => { const b = document.createElement('button'); b.className = 'opt'; b.textContent = k; b.dataset.k = k; np.appendChild(b); });
  const cl = $('#colors'); cl.innerHTML = '';
  COLORS.forEach(c => { const b = document.createElement('button'); b.className = 'opt'; b.textContent = c; b.dataset.v = c; cl.appendChild(b); });
}
function shortSel() {
  switch (sel.mode) {
    case 'card': return sel.rank && sel.suit ? sel.rank + ' ' + sel.suit : '';
    case 'number': return sel.num;
    case 'word': return $('#wordIn').value.trim();
    case 'color': return sel.color || '';
  }
}
function compose() {
  const s = shortSel(); if (!s) return '';
  return { card: 'הקלף שבחרת הוא ', number: 'המספר שבחרת הוא ', word: 'המילה שבחרת היא ', color: 'הצבע שבחרת הוא ' }[sel.mode] + s;
}
function refreshHelper() {
  $$('#ranks .opt').forEach(b => b.classList.toggle('on', b.dataset.v === sel.rank));
  $$('#suits .opt').forEach(b => b.classList.toggle('on', b.dataset.v === sel.suit));
  $$('#colors .opt').forEach(b => b.classList.toggle('on', b.dataset.v === sel.color));
  $('#numShow').textContent = sel.num || '—';
  if (!dirty) $('#sentence').value = compose();
  const txt = $('#sentence').value.trim(); const s = shortSel();
  $('#sendBtn').disabled = !txt;
  $('#sendBtn').textContent = (dirty && txt) ? 'שליחת המשפט' : (s ? 'לכתוב את המשפט: ' + s : 'לכתוב את המשפט');
}
function setStatus(t, warn) { const e = $('#status'); e.textContent = t; e.classList.toggle('warn', !!warn); }
let waitT = null;
function sendCall() {
  const text = $('#sentence').value.trim(); if (!text) return;
  const name = $('#callerIn').value.trim(); store.set('callerName', name);
  Link.send({ type: 'call', name, text });
  setStatus('נשלח: ' + (shortSel() || text)); $('#cancelBtn').hidden = false;
  clearTimeout(waitT); waitT = setTimeout(() => { if (!Link.alive()) setStatus('הטלפון של הקוסם לא מגיב – בדקו שהאפליקציה פתוחה אצלו', true); }, 7000);
  try { navigator.vibrate && navigator.vibrate(25); } catch {}
}
function onHelperMsg(m) {
  if (m.type !== 'status') return;
  const map = { ringing: ['הטלפון מצלצל לבד…'], answered: ['ענו! הקול מדבר עכשיו'], declined: ['הקוסם דחה את השיחה', 1], ended: ['השיחה הסתיימה'], missed: ['השיחה לא נענתה', 1] };
  const x = map[m.s]; if (!x) return; clearTimeout(waitT); setStatus(x[0], x[1]);
  if (m.s !== 'ringing' && m.s !== 'answered') $('#cancelBtn').hidden = true;
}
setInterval(() => {
  if (role !== 'helper') return; const p = $('#pill'); const on = Link.alive();
  p.classList.toggle('on', on); $('span', p).textContent = on ? 'מחובר לקוסם' : 'מחפש את הקוסם…';
}, 1000);

function wireHelper() {
  $('#tabs').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    sel.mode = b.dataset.mode; dirty = false;
    $$('#tabs button').forEach(x => x.classList.toggle('on', x === b));
    $$('.pane').forEach(p => p.classList.toggle('on', p.id === 'pane-' + sel.mode)); refreshHelper();
  });
  $('#ranks').addEventListener('click', e => { const b = e.target.closest('.opt'); if (!b) return; sel.rank = b.dataset.v; dirty = false; refreshHelper(); tap(); });
  $('#suits').addEventListener('click', e => { const b = e.target.closest('.opt'); if (!b) return; sel.suit = b.dataset.v; dirty = false; refreshHelper(); tap(); });
  $('#colors').addEventListener('click', e => { const b = e.target.closest('.opt'); if (!b) return; sel.color = b.dataset.v; dirty = false; refreshHelper(); tap(); });
  $('#numpad').addEventListener('click', e => {
    const b = e.target.closest('.opt'); if (!b) return; const k = b.dataset.k;
    if (k === 'C') sel.num = ''; else if (k === '⌫') sel.num = sel.num.slice(0, -1); else if (sel.num.length < 3) sel.num += k;
    dirty = false; refreshHelper(); tap();
  });
  $('#wordIn').addEventListener('input', () => { dirty = false; refreshHelper(); });
  $('#sentence').addEventListener('input', () => { dirty = true; refreshHelper(); });
  $('#sendBtn').addEventListener('click', sendCall);
  $('#cancelBtn').addEventListener('click', () => { Link.send({ type: 'cancel' }); setStatus('בוטל'); $('#cancelBtn').hidden = true; });
  $('#callerIn').value = store.get('callerName', '');
  $('#callerIn').addEventListener('input', () => store.set('callerName', $('#callerIn').value));
  function tap() { try { navigator.vibrate && navigator.vibrate(8); } catch {} }
}

/* ---------------- התקנה ---------------- */
let deferredInstall = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; });
window.addEventListener('appinstalled', () => { deferredInstall = null; toast('האפליקציה הותקנה ✓'); updateInstallUI(); });
function updateInstallUI() {
  const inst = isStandalone();
  $$('[data-act="install"]').forEach(b => b.hidden = inst);
  $('#helperBanner').hidden = inst || store.get('hideBanner', false) || role !== 'helper';
}
const SHARE_ICON = '<svg width="18" height="18" viewBox="0 0 24 24"><path fill="currentColor" d="M12 2l4 4-1.4 1.4L13 5.8V15h-2V5.8L9.4 7.4 8 6l4-4zM5 10h3v2H5v8h14v-8h-3v-2h3a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2v-8a2 2 0 012-2z"/></svg>';
async function doInstall() {
  if (isStandalone()) { toast('האפליקציה כבר מותקנת'); return; }
  if (deferredInstall) {
    deferredInstall.prompt(); try { await deferredInstall.userChoice; } catch {} deferredInstall = null; return;
  }
  const body = $('#installBody');
  if (isIOS) {
    body.innerHTML = `
      <div class="istep"><b>1</b><div>פתחו את הקישור ב-<strong>Safari</strong> (לא בתוך וואטסאפ).</div></div>
      <div class="istep"><b>2</b><div>לחצו על כפתור השיתוף ${SHARE_ICON} בשורת הכלים.</div></div>
      <div class="istep"><b>3</b><div>בחרו <strong>״הוספה למסך הבית״</strong> ואז <strong>״הוספה״</strong>.</div></div>
      <div class="istep"><b>4</b><div>פתחו את האפליקציה מהסמל במסך הבית.</div></div>`;
  } else {
    body.innerHTML = `
      <div class="istep"><b>1</b><div>פתחו את הקישור ב-<strong>Chrome</strong> או ב-<strong>Samsung Internet</strong>.</div></div>
      <div class="istep"><b>2</b><div>לחצו על התפריט (⋮ או ☰) בפינה.</div></div>
      <div class="istep"><b>3</b><div>בחרו <strong>״התקנת אפליקציה״</strong> או <strong>״הוספה למסך הבית״</strong>.</div></div>
      <div class="istep"><b>4</b><div>אשרו – והסמל יופיע בין האפליקציות.</div></div>`;
  }
  $('#installSheet').hidden = false;
}

/* ---------------- שיתוף קישור ---------------- */
async function shareLink() {
  if (!room) return; const url = linkUrl();
  const text = 'הנה הקישור לשלט של העוזר 🎩 – פותחים וזהו:';
  if (navigator.share) { try { await navigator.share({ title: 'שלט לעוזר', text, url }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
  await copyLink();
  toast('הקישור הועתק – הדביקו בוואטסאפ');
}
async function copyLink() {
  const url = linkUrl();
  try { await navigator.clipboard.writeText(url); toast('הקישור הועתק'); }
  catch { const t = document.createElement('textarea'); t.value = url; document.body.appendChild(t); t.select(); try { document.execCommand('copy'); toast('הקישור הועתק'); } catch { toast(url, 6000); } t.remove(); }
}

/* ---------------- הגדרות נסתרות ---------------- */
function fillVoices() {
  const s = $('#s-voice'); if (!s) return; s.innerHTML = '';
  const auto = new Option('אוטומטי (עברית)', ''); s.add(auto);
  [...voices].sort((a, b) => (/^he/i.test(b.lang) - /^he/i.test(a.lang)) || a.name.localeCompare(b.name)).forEach(v => s.add(new Option(`${v.name} (${v.lang})`, v.voiceURI)));
  s.value = cfg.voice;
}
const FIELDS = { platform: 's-platform', caller: 's-caller', showAlarm: 's-showAlarm', alarm: 's-alarm', ring: 's-ring', vol: 's-vol', vibrate: 's-vibrate',
  ringDelay: 's-ringDelay', speakDelay: 's-speakDelay', autoEnd: 's-autoEnd', voice: 's-voice', rate: 's-rate', pitch: 's-pitch', pin: 's-pin', relay: 's-relay' };
function openSettings() {
  loadVoices(); fillVoices();
  for (const [k, id] of Object.entries(FIELDS)) { const el = $('#' + id); if (!el) continue; if (el.type === 'checkbox') el.checked = !!cfg[k]; else el.value = cfg[k]; }
  $('#roomCode').textContent = room ? room.slice(0, 5) + '-' + room.slice(5) : '—';
  $$('#roleSeg button').forEach(b => b.classList.toggle('on', b.dataset.r === role));
  $$('[data-for]').forEach(d => d.hidden = d.dataset.for !== role);
  updateInstallUI(); $('#settings').hidden = false;
}
function closeSettings() { $('#settings').hidden = true; }
function gate(fn) {
  if (!cfg.pin) return fn();
  const sh = $('#pinSheet'), inp = $('#pinIn'); inp.value = ''; sh.hidden = false; setTimeout(() => inp.focus(), 50);
  $('#pinOk').onclick = () => { if (inp.value === cfg.pin) { sh.hidden = true; fn(); } else { inp.value = ''; toast('קוד שגוי'); } };
  $('#pinCancel').onclick = () => sh.hidden = true;
}
for (const [k, id] of Object.entries(FIELDS)) {
  const el = $('#' + id); if (!el) continue;
  el.addEventListener(el.type === 'checkbox' || el.tagName === 'SELECT' ? 'change' : 'input', () => {
    let v = el.type === 'checkbox' ? el.checked : el.value;
    if (['vol', 'rate', 'pitch', 'ringDelay', 'speakDelay', 'autoEnd'].includes(k)) v = parseFloat(v) || 0;
    if (k === 'relay') { v = String(v).trim() || DEF.relay; }
    cfg[k] = v; saveCfg();
    if (k === 'platform') applyStyle(); if (k === 'alarm' || k === 'showAlarm') tick();
  });
}
$('#s-relay').addEventListener('change', () => { if (room) Link.open(role === 'performer' ? onPerformerMsg : onHelperMsg); });
$('#roleSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; setRole(b.dataset.r); closeSettings(); });

function secret(el, fn) {
  let n = 0, tm = null, lp = null;
  el.addEventListener('pointerdown', () => { clearTimeout(lp); lp = setTimeout(() => { n = 0; fn(); }, 900); });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => el.addEventListener(ev, () => clearTimeout(lp)));
  el.addEventListener('click', () => { n++; clearTimeout(tm); tm = setTimeout(() => n = 0, 1600); if (n >= 5) { n = 0; fn(); } });
}
secret($('#hotP'), () => gate(openSettings));
secret($('#clockbox'), () => gate(openSettings));
secret($('#hhTitle'), () => gate(openSettings));
secret($('#hotH'), () => gate(openSettings));

/* ---------------- תפקידים וניווט ---------------- */
function setRole(r) {
  role = r; store.set('role', r);
  if (r === 'performer' && !room) { room = genRoom(); store.set('room', room); }
  route();
}
function route() {
  applyStyle(); Link.close(); finish('ended', true);
  if (!role) { show('welcome'); updateInstallUI(); return; }
  if (role === 'performer') {
    if (!setupDone) { show('setupP'); updateInstallUI(); Link.open(onPerformerMsg); return; }
    show('performer'); tick(); keepAwake(); Link.open(onPerformerMsg);
  } else {
    if (!room) { show('joinH'); return; }
    show('helper'); refreshHelper(); updateInstallUI(); Link.open(onHelperMsg);
  }
}
function joinRoom(code) {
  const r = normRoom(code); if (!r) { toast('קוד או קישור לא תקינים'); return false; }
  room = r; store.set('room', r); return true;
}

/* ---------------- פעולות ---------------- */
document.addEventListener('click', e => {
  const roleBtn = e.target.closest('[data-role]'); if (roleBtn) { setRole(roleBtn.dataset.role); return; }
  const a = e.target.closest('[data-act]'); if (!a) return;
  switch (a.dataset.act) {
    case 'install': doInstall(); break;
    case 'share': shareLink(); break;
    case 'copyLink': copyLink(); break;
    case 'selftest': selfTest(); break;
    case 'start': setupDone = true; store.set('setup', true); route(); toast('מוכן. לחיצה ארוכה בפינה השמאלית-עליונה פותחת הגדרות', 4200); break;
    case 'join': if (joinRoom($('#joinInput').value)) { role = 'helper'; store.set('role', 'helper'); route(); } break;
    case 'back': role = null; store.del('role'); route(); break;
    case 'hideBanner': store.set('hideBanner', true); updateInstallUI(); break;
    case 'closeSettings': closeSettings(); break;
    case 'closeInstall': $('#installSheet').hidden = true; break;
    case 'testVoice': unlockAudio(); speak('הקלף שבחרת הוא מלכה תלתן'); break;
    case 'newRoom': room = genRoom(); store.set('room', room); $('#roomCode').textContent = room.slice(0, 5) + '-' + room.slice(5); Link.open(role === 'performer' ? onPerformerMsg : onHelperMsg); toast('נוצר קוד חדש – שלחו לשותף קישור חדש'); break;
    case 'joinOther': {
      closeSettings(); role = 'helper'; store.set('role', 'helper'); room = null; store.del('room'); route(); break;
    }
    case 'reset':
      if (a.dataset.sure) { try { localStorage.clear(); } catch {} location.hash = ''; location.reload(); }
      else { a.dataset.sure = '1'; a.textContent = 'לחצו שוב לאישור'; setTimeout(() => { delete a.dataset.sure; a.textContent = 'איפוס'; }, 3000); }
      break;
  }
});
// בלחיצה הראשונה על המסך השחור – מפעילים שמע ומסך דלוק בשקט
document.addEventListener('pointerdown', () => { if (role === 'performer') { unlockAudio(); keepAwake(); } }, { passive: true });

/* ---------------- הפעלה ---------------- */
buildHelper(); wireHelper();
(function init() {
  const m = location.hash.match(/h=([A-Za-z0-9]+)/);
  if (m) {
    const r = normRoom(m[1]);
    if (r) { room = r; store.set('room', r); role = 'helper'; store.set('role', 'helper'); }
    history.replaceState(null, '', location.pathname + location.search);
  }
  route();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
})();
window.addEventListener('hashchange', () => { if (/h=/.test(location.hash)) location.reload(); });
// למטרות בדיקה
window.__mc = { get call() { return call; }, Link, cfg };
})();
