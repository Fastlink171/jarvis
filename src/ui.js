(() => {
'use strict';
const J = window.jarvis;
const $ = s => document.querySelector(s);
const $$ = s => document.querySelectorAll(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
/* Memories, settings and chat live in localStorage AND in %APPDATA%\\Jarvis\\jarvis-data.json.
   If the window's storage is ever missing something (e.g. after an update), it is restored from the file. */
const mirror = {
  t: 0,
  snapshot(){ const o = {}; try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith('jarvis.')) o[k] = localStorage.getItem(k); } } catch {} return o; },
  restore(){
    try {
      const saved = J.data && J.data.mirrorLoadSync(); if (!saved) return 0;
      let n = 0; for (const [k, v] of Object.entries(saved)) if (k.startsWith('jarvis.') && localStorage.getItem(k) === null) { localStorage.setItem(k, v); n++; }
      return n;
    } catch { return 0; }
  },
  save(){ clearTimeout(this.t); this.t = setTimeout(() => { const o = this.snapshot(); if (Object.keys(o).length && J.data) J.data.mirror(o); }, 800); }
};
const restoredKeys = mirror.restore();
if (restoredKeys) console.info('[jarvis] restored', restoredKeys, 'saved items from jarvis-data.json');
const store = {
  get(k, d){ try { const v = localStorage.getItem('jarvis.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v){ try { localStorage.setItem('jarvis.' + k, JSON.stringify(v)); } catch {} mirror.save(); }
};
mirror.save();                                   // first run of this version: make sure the file exists
{ let last = ''; setInterval(() => { const o = mirror.snapshot(), j = JSON.stringify(o); if (j !== last && Object.keys(o).length && J.data) { last = j; J.data.mirror(o); } }, 15000); }   // catches every change, whatever wrote it
addEventListener('beforeunload', () => { const o = mirror.snapshot(); if (Object.keys(o).length && J.data) J.data.mirror(o); });
const pick = a => a[Math.floor(Math.random() * a.length)];
const today = () => new Date().toISOString().slice(0, 10);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let V = window.JarvisVoice || null;   // voice module (loads as an ES module)

/* ============================================================ models offered in setup */
const MODELS = [
  { tag:'qwen3.5:9b',    name:'Qwen 3.5 · 9B',   size:'6.6 GB', note:'Recommended — quick, smart, very good with tools' },
  { tag:'gpt-oss:20b',   name:'gpt-oss · 20B',   size:'14 GB',  note:'Smartest that fits your 16 GB card — slower, tight on memory' },
  { tag:'granite4.2:8b', name:'Granite 4.2 · 8B', size:'5.3 GB', note:'Lightest — fastest replies, a bit less clever' }
];

/* ============================================================ state */
const S = {
  info:{}, name:store.get('name', ''), ollama:false, models:[], model:store.get('model', ''), caps:[], modelSize:0,
  deep:store.get('deep', false), duck:store.get('duck', true), visible:true, media:[], apps:[], todoOpen:false, remind:store.get('remind', true), sceneAmt:store.get('sceneAmt', 1),
  theme:(store.get('theme18', false) ? store.get('theme', 'neon') : (store.set('theme18', true), store.set('theme', 'neon'), 'neon')),
  pet:store.get('pet', true), custom:{}, wallImg:null, petScale:store.get('petScale', 1), wallDim:store.get('wallDim', 0.35),
  screen:store.get('screen', true), gameMode:store.get('gameMode', true), gaming:false, gameApp:'', listening:false, thinking:false, wake:store.get('wake', false), awaitingUntil:0,
  pending:null, history:[], run:0, chatId:null,
  confirm:store.get('confirm', true), autoSafe:store.get('autoSafe', true),
  voice:store.get('voice', 'bm_george'), rate:store.get('rate', 1), kpitch:store.get('kpitch', 1), vfx:store.get('vfx', 0), mixVoice:store.get('mixVoice', ''), mixAmt:store.get('mixAmt', 0), ttsEngine:store.get('ttsEngine', ''), customUrl:store.get('customUrl', 'http://127.0.0.1:5003/v1/audio/speech'), ear:store.get('ear', 'whisper-base.en'), earGpu:store.get('earGpu', false), sens:store.get('sens', 0.5),
  memories:store.get('memories', []), tasks:store.get('tasks', []), timers:store.get('timers', []),
  counts:store.get('counts', { total:0, cmds:0, days:{} }), session:0,
  city:store.get('city', null), celsius:store.get('celsius', false), weather:null,
  level:0, micLv:0, cpuHist:[], netHist:[], actMic:[], actVoice:[], btcHist:[], btc:null, stats:null, gpuPct:null
};
const QUALITY = {
  full:     { fps: 60, dpr: 2,    motes: true,  blur: true },
  balanced: { fps: 30, dpr: 1.25, motes: true,  blur: false },
  low:      { fps: 15, dpr: 1,    motes: false, blur: false }
};
let quality = store.get('quality', 'balanced'); if (!QUALITY[quality]) quality = 'balanced';
let Q = QUALITY[quality];
function applyQuality(){ document.body.classList.toggle('noblur', !Q.blur); document.body.classList.toggle('theme-neon', S.theme === 'neon'); document.body.classList.toggle('theme-scene', S.theme === 'scene'); if (typeof PSCENE !== 'undefined') PSCENE.sync(); }
const accentRGB = () => S.theme === 'neon' ? '60,240,220' : S.theme === 'scene' ? '134,214,226' : '143,227,255';
const speaking = () => !!(V && V.speaking);
const userName = () => S.name || (S.info.user ? S.info.user[0].toUpperCase() + S.info.user.slice(1) : 'Operator');

/* ============================================================ UI helpers */
function tb(id, val, cls){ const el = $(id); el.className = 'tb ' + (cls || ''); el.querySelector('b').textContent = val; }
let petState = '';
function setState(){
  const t = speaking() ? 'speaking' : S.thinking ? 'thinking' : S.listening ? 'listening' : (S.wake ? `say “hey ${aiName().toLowerCase()}”` : 'standby');
  const ps = speaking() ? 'speaking' : S.thinking ? 'thinking' : S.listening ? 'listening' : 'idle';
  if (ps !== petState) { petState = ps; J.pet.set({ state: ps }); }
  $('#state').textContent = t;
  $('#mic').classList.toggle('on', S.listening);
  tb('#tbMic', S.listening ? 'LIVE' : S.wake ? 'WAKE' : 'OFF', S.listening || S.wake ? 'on' : '');
}
function event(msg){
  const d = document.createElement('div'); d.className = 'it';
  d.innerHTML = `<time>${new Date().toLocaleTimeString([], { hour12:false })}</time><span>${esc(msg)}</span>`;
  const box = $('#events'); box.prepend(d); while (box.children.length > 200) box.lastChild.remove();
}
function addMsg(who, text, extra){
  const d = document.createElement('div'); d.className = 'row ' + who;
  const label = who === 'user' ? userName().toUpperCase().slice(0, 9) : who === 'sys' ? 'SYSTEM' : who === 'tool' ? '' : aiName().toUpperCase().slice(0, 9);
  d.innerHTML = `<b>${esc(label)}</b><div>${esc(text)}</div>`;
  if (extra) d.lastChild.appendChild(extra);
  const log = $('#log'); log.appendChild(d); log.scrollTop = 1e9;
  while (log.children.length > 200) log.firstChild.remove();
  return d;
}
function toolLine(icon, text){ return addMsg('tool', icon + '  ' + text); }
function termWrite(html){ const t = $('#term'); t.insertAdjacentHTML('beforeend', html); t.scrollTop = 1e9; }
function ago(t){ const s = (Date.now() - t) / 1000; return s < 60 ? 'now' : s < 3600 ? Math.floor(s / 60) + 'm' : s < 86400 ? Math.floor(s / 3600) + 'h' : Math.floor(s / 86400) + 'd'; }
function greeting(){ const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; }

/* ============================================================ counters */
function countInteraction(){
  S.counts.total++; S.session++;
  const d = today(); const arr = S.counts.days[d] || (S.counts.days[d] = new Array(24).fill(0));
  arr[new Date().getHours()]++;
  Object.keys(S.counts.days).sort().slice(0, -14).forEach(k => delete S.counts.days[k]);
  store.set('counts', S.counts); renderCounters();
}
function countAction(){ S.counts.cmds++; store.set('counts', S.counts); renderCounters(); }
function renderCounters(){
  $('#cTotal').textContent = S.counts.total; $('#cMem').textContent = S.memories.length;
  $('#cCmds').textContent = S.counts.cmds; $('#cSess').textContent = S.session;
  drawBars('#sparkDay', S.counts.days[today()] || new Array(24).fill(0));
}

/* ============================================================ voice wrappers */
function voiceOpts(){ return { engine: S.ttsEngine === 'custom' ? 'custom' : S.ttsEngine === 'jtalk' ? 'jtalk' : V && V.voiceReady ? 'kokoro' : 'windows', customUrl: S.customUrl, voice: S.voice, speed: S.rate, rate: S.rate, pitch: 0.9, kpitch: S.kpitch, vfx: S.vfx, basePitch: (myVoices.find(v => v.id === S.voice) || {}).pitch || 1, blend: S.mixVoice && S.mixAmt > 0 ? { voice: S.mixVoice, amount: S.mixAmt } : null }; }
// her live voice settings go straight to the player: they apply instantly, even mid-sentence
function pushLive(){ if (V && V.setLive) V.setLive({ speed: S.rate, pitch: S.kpitch * ((myVoices.find(v => v.id === S.voice) || {}).pitch || 1), fx: S.vfx }); }
function speak(text){
  if (!text || !V) return Promise.resolve();
  text = renameText(String(text));
  if (S.wake) S.awaitingUntil = 0;
  S.lastSaid = (Date.now() - (S.spokeEndAt || 0) < 20000 ? String(S.lastSaid || '').split(/\s+/).slice(-60).join(' ') + ' ' : '') + text;
  // she only waits for an answer without "Hey <name>" when she actually asked a question
  return V.speak(text, voiceOpts()).then(() => { S.spokeEndAt = Date.now(); if (S.wake && /\?\s*$/.test(text)) S.awaitingUntil = Date.now() + 8000; });
}
function stopVoice(){ if (V) V.stopSpeaking(); setState(); }
function reply(text){ addMsg('jarvis', text); J.pet.set({ say: text }); return speak(text); }

/* ============================================================ listening */
async function talk(){
  if (!V) return addMsg('sys', 'Voice module is still starting…');
  if (!V.hearingReady) {
    addMsg('sys', V.hearingLoading ? 'My hearing is still loading — one moment.' : 'Hearing isn’t set up yet. Open Settings → Run setup again, or type to me.');
    return;
  }
  if (S.listening) { V.cancelListen(); S.listening = false; setState(); return; }
  stopVoice();
  S.listening = true; setState(); $('#heard').textContent = '';
  earcon(true);
  // turn loud music down while listening so Jarvis can hear you
  let restoreVol = null;
  if (S.duck) { const v = await J.pc('getVolume').catch(() => null); if (v && v.ok && v.volume > 30 && !v.muted) { restoreVol = v.volume; J.pc('setVolume', { level: 25 }); } }
  let text = '';
  try { text = await V.listenOnce(8000); }
  catch (e) { addMsg('sys', 'Microphone problem: ' + e.message + '. Check Windows Settings → Privacy → Microphone.'); }
  if (restoreVol != null) J.pc('setVolume', { level: restoreVol });
  S.listening = false; setState();
  if (!text) earcon(false);
  if (text) { $('#heard').textContent = text; setTimeout(() => $('#heard').textContent = '', 3000); onHeard(text, true); }
}
const JARVIS_WAKE = /^(?:(?:hey|hi|ok|okay|yo|a)[\s,]+)?(?:jarvis|jervis|jarvus|jarvas|jarv|service)\b[\s,.!?]*|^(?:hey|hi)[\s,.!?]*$/i;
/* The assistant's name is a setting. "Jarvis" uses the trained "Hey Jarvis" detector; any other name is caught by speech recognition. */
const aiName = () => (String(store.get('aiName', 'Miku') || '').trim() || 'Miku');
const isJarvis = () => /^jarvis$/i.test(aiName());
function nameRe(name){
  // forgiving spelling: any vowels for vowels, doubled letters, k/c/q alike — "Miku" also matches "Meeku", "Mikku"
  const pat = name.toLowerCase().replace(/[^a-z]/g, '').split('').map(ch => /[aeiouy]/.test(ch) ? '[aeiouy]+' : /[kcq]/.test(ch) ? '(?:k|c|ck|q)+' : ch + '+').join('').replace(/(\[aeiouy\]\+)+/g, '[aeiouy]+');
  return pat || 'jarvis';
}
let WAKE = JARVIS_WAKE;
const SK = { b:'P', p:'P', m:'M', n:'M', k:'K', c:'K', g:'K', q:'K', x:'K', d:'T', t:'T', f:'F', v:'F', s:'S', z:'S', j:'J', l:'L', r:'R', w:'', h:'', y:'' };
const skel = w => w.toLowerCase().replace(/[^a-z]/g, '').replace(/ck/g, 'k').replace(/(.)\1+/g, '$1').split('').map(c => /[aeiou]/.test(c) ? '' : (c in SK ? SK[c] : c)).join('');
// "Hey Nico, …", "Mikey pause the music": the name heard as a similar-sounding word near the start
function fuzzyWake(text){
  const name = aiName(); if (isJarvis()) return null;
  const want = skel(name); if (!want) return null;
  const words = text.trim().split(/\s+/);
  let i = 0; if (/^(hey|hi|ok|okay|yo|a|hay|hello)[,.!]?$/i.test(words[0] || '')) i = 1;
  for (const take of [1, 2]) {
    const cand = words.slice(i, i + take).join('');
    const clean = cand.replace(/[^a-z]/gi, '');
    if (clean && skel(clean) === want && Math.abs(clean.length - name.length) <= 2) return words.slice(i + take).join(' ').replace(/^[\s,.!?]+/, '');
  }
  return null;
}
/* "Hey <name>" in what speech recognition heard (src/wakematch.js, tested against 480 recorded phrases) */
/*__WAKEMATCH__*/
let wakeMatch = makeMatcher(aiName());
function buildWake(){ wakeMatch = makeMatcher(aiName()); buildWake0(); }
function buildWake0(){ WAKE = isJarvis() ? JARVIS_WAKE : new RegExp(`^(?:(?:hey|hi|ok|okay|yo|a)[\\s,]+)?(?:${nameRe(aiName())})\\b[\\s,.!?]*|^(?:hey|hi)[\\s,.!?]*$`, 'i'); }
buildWake();
const RENAME_SKIP = /^(PRE|CODE|TEXTAREA|INPUT|SCRIPT|STYLE|SELECT|OPTION)$/;
function renameText(str){
  const n = aiName(); if (isJarvis()) return str;
  const logo = n.toUpperCase().replace(/[^A-Z0-9]/g, '').split('').join('.');
  str = str.replace(/,? sir([.?!,])/g, '$1').replace(/^Sir\?$/, 'Yes?').replace(/\bVery good\b/g, 'Okay').replace(/\bAt your service\b/g, 'I\'m here');
  return str.replace(/J\.A\.R\.V\.I\.S\.?/g, logo).replace(/\bJARVIS\b/g, n.toUpperCase()).replace(/\bJarvis\b/g, n).replace(/\bjarvis\b(?![\\/.:-])/g, n.toLowerCase())
            .replace(/\b(He|he)(’s| is| was|'s)\b(?= (in the system tray|still|ready|listening))/g, (m, a, b) => (a === 'He' ? 'She' : 'she') + b);
}
function renameTree(root){
  if (!root || isJarvis()) return;
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, { acceptNode: nd => nd.nodeType === 1 ? (RENAME_SKIP.test(nd.tagName) || nd.closest?.('[data-raw],.term,#conOut') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP) : NodeFilter.FILTER_ACCEPT });
  for (let nd; (nd = w.nextNode());) { if (/jarvis|J\.A\.R/i.test(nd.nodeValue)) { const v = renameText(nd.nodeValue); if (v !== nd.nodeValue) nd.nodeValue = v; } }
  (root.querySelectorAll ? root.querySelectorAll('[title],[placeholder],[aria-label]') : []).forEach(el => { for (const a of ['title', 'placeholder', 'aria-label']) { const v = el.getAttribute(a); if (v && /jarvis/i.test(v)) el.setAttribute(a, renameText(v)); } });
}
let renameObs = null;
function watchRename(doc){
  renameTree(doc.body);
  const mo = new MutationObserver(list => { if (isJarvis()) return; for (const m of list) { if (m.type === 'characterData') { const v = m.target.nodeValue; if (/jarvis|J\.A\.R/i.test(v) && !m.target.parentElement?.closest('[data-raw],.term,#conOut,pre,code')) m.target.nodeValue = renameText(v); } else m.addedNodes.forEach(nd => nd.nodeType === 3 ? (/jarvis/i.test(nd.nodeValue) && (nd.nodeValue = renameText(nd.nodeValue))) : nd.nodeType === 1 && renameTree(nd)); } });
  mo.observe(doc.body, { childList: true, subtree: true, characterData: true });
  return mo;
}
function applyName(){
  const n = aiName(), up = n.toUpperCase();
  const logo = isJarvis() ? 'J.A.R.V.I.S' : up.replace(/[^A-Z0-9]/g, '').split('').join('.');
  const sub = isJarvis() ? 'JUST A RATHER VERY INTELLIGENT SYSTEM' : 'PERSONAL ASSISTANT · RUNS ON THIS PC';
  document.querySelectorAll('.logo').forEach(l => { l.firstChild.textContent = logo; const sm = l.querySelector('small'); if (sm) sm.textContent = sub; });
  document.title = n;
  document.querySelectorAll('.todoBar span:first-child').forEach(tb => { tb.textContent = logo; });
  const wp = document.getElementById('wakePill'); if (wp) { wp.childNodes.forEach(c => { if (c.nodeType === 3 && /HEY/.test(c.textContent)) c.textContent = 'HEY ' + up + ' '; }); wp.title = `Listen for “Hey ${n}” all the time (even in games). Everything stays on this PC.`; }
  const ni = document.getElementById('nameIn'); if (ni) ni.placeholder = `What should ${n} call you?`;
  J.setPrefs({ aiName: n });
  if (!renameObs) { renameObs = watchRename(document); for (const id of ['todoFrame', 'logsFrame']) { const fr = document.getElementById(id); if (fr) fr.addEventListener('load', () => { try { watchRename(fr.contentDocument); } catch {} }); } }
  else renameTree(document.body);
  for (const id of ['todoFrame', 'logsFrame']) { try { renameTree(document.getElementById(id).contentDocument.body); } catch {} }
}
const YES = /^(yes|yeah|yep|do it|go ahead|proceed|confirm|run it|affirmative|sure|ok|okay|execute|please do)\b/i;
const NO  = /^(no|nope|cancel|stop|abort|negative|don'?t|never mind|nevermind)\b/i;
// her own voice coming back through the speakers: most of what was heard is words she just said
function soundsLikeHer(heard){
  const said = String(S.lastSaid || '').toLowerCase().match(/[a-z']+/g) || [], h = heard.toLowerCase().match(/[a-z']+/g) || [];
  if (!said.length || !h.length) return false;
  const set = new Set(said); return h.filter(w => set.has(w)).length / h.length >= 0.6;
}
function onHeard(text, direct){
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!direct && soundsLikeHer(clean) && Date.now() - (S.spokeEndAt || 0) < 15000) { wakeLog('ignored her own voice: "' + clean.slice(0, 40) + '"'); return; }
  if (S.pending) { if (YES.test(clean)) return S.pending.answer(true); if (NO.test(clean)) return S.pending.answer(false); }
  if (!direct) {
    // a moment after she stops talking, what the mic hears is usually her own echo
    const followUp = Date.now() < S.awaitingUntil && Date.now() - (S.spokeEndAt || 0) > 700;
    // Jarvis keeps his trained pattern; other names use the sound-alike matcher
    const wm = isJarvis() ? null : wakeMatch(clean);
    const m = isJarvis() ? clean.match(WAKE) : null;
    const fz = isJarvis() && !m ? fuzzyWake(clean) : null;
    const woke = !!(wm || m || fz !== null);
    if (!woke && !followUp) { event('heard (no “Hey ' + aiName() + '”): ' + clean.slice(0, 60)); return; }
    if (!woke) { S.awaitingUntil = 0; wakeLog('answer to her question: "' + clean.slice(0, 40) + '"'); }
    if (woke && (wakeBusy || S.listening || Date.now() - lastWakeAt < 4000)) { wakeLog('speech recognition also heard the wake phrase (already handled)'); return; }
    if (woke && S.unloaded) { S.unloaded = false; warmUp(); }
    if (woke) { lastWakeAt = Date.now(); wakeLog('HEARD by speech recognition: "' + (wm ? wm.heard : clean.split(/\s+/).slice(0, 3).join(' ')) + '"'); if (S.thinking || speaking()) interrupt(); }
    const rest = wm ? wm.rest.trim() : m ? clean.slice(m[0].length).trim() : fz !== null ? fz : clean;
    $('#heard').textContent = clean; setTimeout(() => $('#heard').textContent = '', 3000);
    if (!rest) { S.awaitingUntil = Date.now() + 9000; return reply(pick(ackList())); }
    return handle(rest);
  }
  handle(clean.replace(WAKE, '') || clean);
}
async function setWake(on){
  S.wake = on; store.set('wake', on); J.setPrefs({ wake: on });
  $('#wakePill').classList.toggle('on', on); $('#wakeTxt').textContent = on ? 'ON' : 'OFF';
  if (!V) { setState(); return; }
  try {
    if (!isJarvis()) {
      await V.setWakeWord(false).catch(() => {});
      await stopKws();
      if (on) {
        // Speech recognition (Whisper) is the main listener: it recognises the name far more reliably than the small
        // keyword spotter (90% vs 43% in testing). The keyword spotter runs alongside, so "Hey <name>" can still
        // interrupt her while she's talking (speech recognition is paused while she speaks).
        const quick = await startKws();
        if (!V.hearingReady) { event(`“Hey ${aiName()}” fully starts once hearing has loaded`); wakeLog('speech recognition not loaded yet; quick detector ' + (quick ? 'on' : 'off')); setState(); return; }
        V.wakePeek = { match: t => !!wakeMatch(t), full: () => Date.now() < S.awaitingUntil || !!S.pending, miss: t => wakeLog('heard: "' + t.split(/\s+/).slice(0, 4).join(' ') + '…"') };
        await V.setContinuous(true, t => onHeard(t, false));
        event(`listening for “Hey ${aiName()}” (speech recognition${quick ? ' + quick detector' : ''})`);
        wakeLog('listening with speech recognition' + (quick ? ' + quick detector' : ''));
      } else await V.setContinuous(false).catch(() => {});
      setState(); return;
    }
    await stopKws();
    await V.setContinuous(false).catch(() => {});
    await V.setWakeWord(on, onWakeWord);
    if (on) event('listening for “Hey ' + aiName() + '”');
  } catch (e) {
    event('wake word detector failed (' + e.message + '), using speech recognition instead');
    if (V.hearingReady) {
      try { await V.setContinuous(on, t => onHeard(t, false)); } catch (err) { addMsg('sys', 'Microphone problem: ' + err.message); S.wake = false; $('#wakePill').classList.remove('on'); $('#wakeTxt').textContent = 'OFF'; }
    }
  }
  setState();
}
/* "Hey <name>" detector: mic audio (16 kHz) goes to a small keyword spotter in the background */
let kwsOn = false, kwsBuf = [], kwsN = 0;
async function startKws(){
  if (!J.kws) return false;
  const n = aiName(), thr = 0.30 - (S.sens ?? 0.5) * 0.12;         // sensitivity slider: higher = easier to wake (0.18 … 0.30)
  // the name as it's spelled, plus spellings of how it sounds ("Miku" → "Meekoo", "Mikoo"), so the detector matches real speech
  const forms = [...new Set([n, ...soundSpellings(n)])].slice(0, 4);
  const phrases = forms.flatMap(f => [`hey ${f}`, `hi ${f}`]).concat([`okay ${n}`]);
  const r = await J.kws.start({ phrases, threshold: thr }).catch(e => ({ ok: false, error: e.message }));
  if (!r || !r.ok) { event('wake-phrase detector unavailable (' + ((r && r.error) || 'unknown') + ')'); J.kws.log && J.kws.log('falling back to speech recognition: ' + ((r && r.error) || 'unknown')); return false; }
  try { await V.startMic(); } catch (e) { addMsg('sys', 'Microphone problem: ' + e.message); return false; }
  kwsOn = true; kwsBuf = []; kwsN = 0;
  V.frameTap = f => {                                  // send ~128 ms at a time
    if (!kwsOn) return;
    kwsBuf.push(f); kwsN += f.length;
    if (kwsN >= 2048) { const out = new Float32Array(kwsN); let o = 0; for (const b of kwsBuf) { out.set(b, o); o += b.length; } kwsBuf = []; kwsN = 0; J.kws.feed(out); }
  };
  return true;
}
function soundSpellings(name){
  const w = name.toLowerCase().replace(/[^a-z]/g, ''); if (!w) return [];
  const out = new Set();
  out.add(w.replace(/i(?=[^aeiou])/g, 'ee').replace(/u$/, 'oo'));      // miku → meekoo
  out.add(w.replace(/u$/, 'oo'));                                       // miku → mikoo
  out.add(w.replace(/i(?=[^aeiou])/g, 'ee'));                           // miku → meeku
  out.delete(w); return [...out].filter(x => x.length > 2);
}
async function stopKws(){ if (!kwsOn) return; kwsOn = false; V.frameTap = null; await J.kws.stop().catch(() => {}); }
J.on('kws:hit', () => {
  if (!S.wake || !kwsOn) return;
  const talking = speaking();
  if (talking && new RegExp('\\b' + aiName().replace(/[^\w]/g, '') + '\\b', 'i').test(V.currentText || '')) { J.kws.log && J.kws.log('ignored: she was saying her own name'); return; }   // her own voice saying her name
  if (wakeBusy || S.listening || Date.now() - lastWakeAt < 4000) { wakeLog('quick detector: already handled'); return; }
  lastWakeAt = Date.now();
  if (S.unloaded) { S.unloaded = false; warmUp(); }      // reload the brain while you say the rest
  onWakeWord(1, talking);
});
J.on('kws:error', e => event('wake-phrase detector: ' + e));
J.on('tts:event', m => { event('voice server: ' + m); if (/^voice server (ready|is back|already running)/.test(m) && V && V.customError) { V.customError = ''; syncVoiceUi(); } });
const ACKS = ['Yes, sir?', 'Sir?', 'At your service.', 'Go ahead, sir.'];
const ACKS2 = ['Yes?', 'I\'m here!', 'Hm?', 'Go ahead!'];
const ackList = () => isJarvis() ? ACKS : ACKS2;
let wakeBusy = false, lastWakeAt = 0;
const wakeLog = l => { try { J.kws && J.kws.log && J.kws.log(l); } catch {} };
async function onWakeWord(score, interrupted){
  if (wakeBusy || S.listening) return;
  wakeBusy = true;
  event(`heard “Hey ${aiName()}” (` + Math.round(score * 100) + '%)' + (interrupted ? ' — interrupting' : ''));
  try {
    if (S.thinking || speaking()) interrupt();
    if (!V.hearingReady) { await speak(V.hearingLoading ? 'One moment, sir — my hearing is still loading.' : 'My hearing isn’t set up yet, sir. Settings will walk you through it.'); return; }
    earcon(true);
    S.listening = true; setState();
    let restoreVol = null;
    if (S.duck) { const v = await J.pc('getVolume').catch(() => null); if (v && v.ok && v.volume > 30 && !v.muted) { restoreVol = v.volume; J.pc('setVolume', { level: 25 }); } }
    // "Hey Jarvis, pause the music" in one breath: catch what follows straight away
    // (when he was interrupted mid-sentence, skip the audio just heard: it's his own voice)
    const strip = t => { const w = !isJarvis() && wakeMatch(t); return (w ? w.rest : t.replace(WAKE, '')).replace(/^[\s,.!?]+/, '').trim(); };
    let text = strip(await V.listenOnce(1800, !interrupted).catch(() => ''));
    if (!text) {
      S.listening = false; setState();
      await speak(pick(ackList()));
      S.listening = true; setState();
      text = strip(await V.listenOnce(7000).catch(() => ''));
    }
    if (restoreVol != null) J.pc('setVolume', { level: restoreVol });
    S.listening = false; setState();
    if (!text) { earcon(false); event('heard nothing clear after the wake word'); await speak(pick(['Sorry, I didn’t catch that.', 'Sorry, could you say that again?'])); S.awaitingUntil = Date.now() + 9000; return; }
    $('#heard').textContent = text; setTimeout(() => $('#heard').textContent = '', 3000);
    handle(text);
  } finally { wakeBusy = false; S.listening = false; setState(); }
}

/* ============================================================ memory / tasks / timers */
function saveMem(){ store.set('memories', S.memories); renderMem(); renderCounters(); }
function addMemory(text){ S.memories.unshift({ text: String(text).trim(), t: Date.now() }); S.memories = S.memories.slice(0, 150); saveMem(); event('memory: ' + String(text).slice(0, 50)); }
function renderMem(){
  $('#ledger').innerHTML = S.memories.length ? S.memories.slice(0, 4).map(m => `<tr><td title="${esc(m.text)}">${esc(m.text)}</td><td>${ago(m.t)}</td></tr>`).join('')
    : '<tr><td class="muted" colspan="2">empty · say “remember that…”</td></tr>';
  $('#memList').innerHTML = S.memories.map((m, i) => `<div class="it"><span>${esc(m.text)}</span><time>${ago(m.t)}</time><button data-i="${i}">✕</button></div>`).join('') || '<div class="muted">Nothing remembered yet.</div>';
}
/* ---- To-Do: Jarvis keeps the tasks (file on the PC); the To-Do screen and the AI share them */
const TC = window.TodoCore;
const TODO = {
  tasks: {}, subs: new Set(), saveT: 0, name: () => aiName(), scene: () => J.scene.get('todo'), sceneAmt: () => S.sceneAmt,
  all() { return JSON.parse(JSON.stringify(this.tasks)); },
  list() { return Object.values(this.tasks); },
  put(t) { this.tasks[t.id] = { ...t, kind: 'task' }; this.changed(); },
  del(id) { delete this.tasks[id]; this.changed(); },
  subscribe(cb) { this.subs.add(cb); return () => this.subs.delete(cb); },
  close() { closeTodo(); },
  changed(skipSave) {
    if (!skipSave) { clearTimeout(this.saveT); this.saveT = setTimeout(() => J.todo.save(this.tasks), 250); }
    for (const cb of [...this.subs]) { try { cb(this.all()); } catch { this.subs.delete(cb); } }   // a reloaded frame leaves dead listeners
    renderTodoGlance();
  }
};
window.jarvisTodo = TODO;
document.getElementById('todoFrame').src = 'todo.html';     // load the To-Do screen only once its store exists

/* ---- Logs: planner + actual log, kept by the app (file on the PC); the Logs screen and voice commands share it */
const LOGS = {
  data: { plans: [], logs: [], pushTasks: [], active: null }, subs: new Set(), saveT: 0,
  get(){ return JSON.parse(JSON.stringify(this.data)); },
  set(d, fromHost){ this.data = d; clearTimeout(this.saveT); this.saveT = setTimeout(() => J.logs.save(this.data), 250); renderLogsBadge(); if (fromHost) for (const cb of [...this.subs]) { try { cb(this.get()); } catch { this.subs.delete(cb); } } },
  subscribe(cb){ this.subs.add(cb); return () => this.subs.delete(cb); },
  close(){ closeLogs(); }, name: () => aiName(), scene: () => J.scene.get('logs'), sceneAmt: () => S.sceneAmt,
  exportXlsx: req => J.logs.export(req), showFile: p => J.logs.showFile(p)
};
window.jarvisLogs = LOGS;
J.logs.load().then(d => { if (d && typeof d === 'object') LOGS.data = { plans: d.plans || [], logs: d.logs || [], pushTasks: d.pushTasks || [], active: d.active || null, tags: d.tags || {} }; renderLogsBadge(); document.getElementById('logsFrame').src = 'logs.html'; });
const lp = n => String(n).padStart(2, '0');
const lNow = () => { const d = new Date(); return lp(d.getHours()) + ':' + lp(d.getMinutes()); };
const lToday = () => { const d = new Date(); return d.getFullYear() + '-' + lp(d.getMonth() + 1) + '-' + lp(d.getDate()); };
const lId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const l12 = hm => { let [h, m] = hm.split(':').map(Number); const ap = h >= 12 ? 'PM' : 'AM'; return (h % 12 || 12) + ':' + lp(m) + ' ' + ap; };
function renderLogsBadge(){ const n = LOGS.data.logs.filter(l => l.date === lToday() && l.status === 'pending').length; const b = $('#logsBadge'); if (b) b.textContent = LOGS.data.active ? '●' : (n || ''); }
// push = start a timer; pushing again finishes it into the log, already verified
function logsFinish(){
  const d = LOGS.get(), a = d.active; if (!a) return null;
  const end = lNow(), p = d.plans.find(x => x.id === a.planId); if (p) p.end = end;
  d.logs.push({ id: lId(), date: a.date, title: a.title, planId: a.planId, plannedStart: a.start, plannedEnd: end, start: a.start, end, status: 'verified', source: 'push', verifiedAt: Date.now(), ...(p && p.tag ? { tag: p.tag } : {}) });
  d.active = null; LOGS.set(d, true);
  return { title: a.title, from: a.start, to: end, minutes: Math.max(1, Math.round((Date.now() - a.startedAt) / 60000)) };
}
function logsPush(title){
  title = String(title || '').trim(); const d0 = LOGS.data;
  if (!title) return d0.active ? { finished: logsFinish() } : { error: 'Say which task to push.' };
  if (d0.active && d0.active.title.toLowerCase() === title.toLowerCase()) return { finished: logsFinish() };
  const prev = d0.active ? logsFinish() : null;
  const d = LOGS.get();
  const lc = title.toLowerCase(), known = d.pushTasks.find(t => t.title.toLowerCase() === lc) || d.plans.find(p => p.date === lToday() && p.title.toLowerCase() === lc);
  if (known) title = known.title;
  if (!d.pushTasks.some(t => t.title.toLowerCase() === lc)) d.pushTasks.push({ id: lId(), title });
  const start = lNow(), date = lToday(), p = { id: lId(), date, title, start, end: null, pushed: true }; if (known && known.tag) p.tag = known.tag;
  d.plans.push(p); d.active = { title, planId: p.id, startedAt: Date.now(), start, date }; LOGS.set(d, true);
  return { started: title, at: start, finished: prev };
}
// keep in step with CASUAL_RX in src/logs/page.html
const LOGS_CASUAL_RX = /\b(break|lunch|dinner|breakfast|brunch|snack|eat(ing)?|nap|sleep|rest|chill(ing)?|relax(ing)?|shower|walk|gym|workout|youtube|tv|netflix|hang(ing)? ?out|free time|me time|commute)\b/i;
function logsSummary(date){
  const day = date || lToday(), L = LOGS.data.logs.filter(l => l.date === day);
  const dm = (a, b) => { if (!a || !b) return 0; let x = (+b.slice(0, 2) * 60 + +b.slice(3)) - (+a.slice(0, 2) * 60 + +a.slice(3)); return x < 0 ? x + 1440 : x; };
  const tags = LOGS.data.tags || {}, cas = l => (l.tag || tags[String(l.title).trim().toLowerCase()] || (LOGS_CASUAL_RX.test(l.title) ? 'casual' : 'important')) === 'casual';
  const ver = L.filter(l => l.status === 'verified'), pend = L.filter(l => l.status === 'pending');
  return { date: day, logged_minutes: ver.filter(l => !cas(l)).reduce((s, l) => s + dm(l.start, l.end), 0), casual_minutes_not_counted: ver.filter(cas).reduce((s, l) => s + dm(l.start, l.end), 0), verified: ver.map(l => `${l.title} ${l.start}-${l.end}${cas(l) ? ' (casual)' : ''}`), pending: pend.map(l => `${l.title} (planned ${l.plannedStart}-${l.plannedEnd})`), skipped: L.filter(l => l.status === 'skipped').map(l => l.title), live: LOGS.data.active ? `${LOGS.data.active.title} since ${LOGS.data.active.start}` : null };
}
/* ------------------------------------------------------------------ Alarms: ring at the start of each planned log (Logs planner, today).
   A popup over Miku plays the chosen alarm video on loop until STOP is pressed. */
const ALARM = { seq: 0, blobUrl: null, cfg: { on: true, casual: true, volume: 0.8, pick: 'shuffle', files: [] }, ringing: null, tone: null, autoStop: 0 };
const alarmRung = () => { try { return JSON.parse(localStorage.getItem('alarmsRung') || '{}'); } catch { return {}; } };
function alarmMark(key){ const r = alarmRung(), t = lToday(); for (const k in r) if (r[k] !== t) delete r[k]; r[key] = t; try { localStorage.setItem('alarmsRung', JSON.stringify(r)); } catch {} }
const lMin = hm => hm ? +hm.slice(0, 2) * 60 + +hm.slice(3, 5) : null;
function alarmIsCasual(x){ const tags = LOGS.data.tags || {}; return (x.tag || tags[String(x.title).trim().toLowerCase()] || (LOGS_CASUAL_RX.test(x.title) ? 'casual' : 'important')) === 'casual'; }
function alarmCheck(){
  if (!ALARM.cfg.on) return;
  const d = new Date(), t = lToday(), now = d.getHours() * 60 + d.getMinutes(), rung = alarmRung();
  const due = LOGS.data.plans.filter(p => p.date === t && !p.pushed && p.start && !rung[p.id + '@' + p.start])
    .filter(p => { const m = now - lMin(p.start); return m >= 0 && m < 2; })
    .filter(p => { const l = LOGS.data.logs.find(x => x.planId === p.id); return !l || l.status === 'pending'; })
    .filter(p => ALARM.cfg.casual || !alarmIsCasual(p))
    .sort((a, b) => lMin(a.start) - lMin(b.start));
  if (!due.length) return;
  due.forEach(p => alarmMark(p.id + '@' + p.start));
  const p = due[due.length - 1];
  const next = LOGS.data.plans.filter(x => x.date === t && !x.pushed && lMin(x.start) > lMin(p.start)).sort((a, b) => lMin(a.start) - lMin(b.start))[0];
  alarmRing({ title: p.title, start: p.start, end: p.end, casual: alarmIsCasual(p), next });
}
function alarmTone(on){
  if (!on) { if (ALARM.tone) { clearInterval(ALARM.tone.iv); try { ALARM.tone.ctx.close(); } catch {} ALARM.tone = null; } return; }
  try {
    const ctx = new AudioContext(), beep = () => { [0, .18, .36].forEach(o => { const os = ctx.createOscillator(), g = ctx.createGain(); os.frequency.value = 880; os.type = 'square'; g.gain.setValueAtTime(0, ctx.currentTime + o); g.gain.linearRampToValueAtTime(.12 * ALARM.cfg.volume, ctx.currentTime + o + .01); g.gain.linearRampToValueAtTime(0, ctx.currentTime + o + .13); os.connect(g).connect(ctx.destination); os.start(ctx.currentTime + o); os.stop(ctx.currentTime + o + .15); }); };
    beep(); ALARM.tone = { ctx, iv: setInterval(beep, 1200) };
  } catch {}
}
function alarmRing(a){
  alarmStop(true);
  const files = ALARM.cfg.files, f = files.find(x => x.file === ALARM.cfg.pick) || files[Math.floor(Math.random() * files.length)];
  $('#alarmTitle').textContent = a.title; $('#alarmKick').textContent = a.test ? 'TEST ALARM' : a.casual ? 'CASUAL · STARTING NOW' : 'STARTING NOW';
  $('#alarmTime').textContent = a.start ? l12(a.start) + (a.end ? ' – ' + l12(a.end) : '') : '';
  $('#alarmNext').textContent = a.next ? `Next: ${a.next.title} at ${l12(a.next.start)}` : (a.test ? 'This is what your alarm looks like. Press STOP to end it.' : '');
  const v = $('#alarmVideo'), media = $('#alarmMedia'), my = ++ALARM.seq;
  alarmPauseScenes(true);
  v.onerror = () => { if (my === ALARM.seq) { media.classList.add('novid'); alarmTone(true); } };
  if (f) {
    media.classList.toggle('novid', !f.video); v.volume = ALARM.cfg.volume; v.muted = false;
    // load the whole file into memory first: smooth playback and looping, no stalls from reading it piece by piece
    fetch(f.url).then(r => r.ok ? r.blob() : Promise.reject(new Error('missing'))).then(b => {
      if (my !== ALARM.seq) return;
      ALARM.blobUrl = URL.createObjectURL(b); v.src = ALARM.blobUrl; v.currentTime = 0;
      return v.play();
    }).catch(() => { if (my === ALARM.seq) { media.classList.add('novid'); alarmTone(true); } });
  }
  else { media.classList.add('novid'); v.removeAttribute('src'); alarmTone(true); }
  $('#alarmPop').hidden = false; ALARM.ringing = a;
  J.showWindow(); J.flash();
  setTimeout(() => $('#alarmStop').focus(), 50);
  ALARM.autoStop = setTimeout(() => alarmStop(), 10 * 60 * 1000);   // never ring all day if you're away
  try { V.stopSpeaking && V.stopSpeaking(); } catch {}
}
function alarmPauseScenes(on){
  S.alarm = on;
  for (const id of ['#todoFrame', '#logsFrame']) { try { $(id).contentWindow.postMessage(on ? 'scene:pause' : 'scene:resume', '*'); } catch {} }
  document.body.classList.toggle('alarming', on);
}
function alarmStop(quiet){
  clearTimeout(ALARM.autoStop); alarmTone(false);
  const v = $('#alarmVideo'); ALARM.seq++; try { v.pause(); v.removeAttribute('src'); v.load(); } catch {}
  if (ALARM.blobUrl) { URL.revokeObjectURL(ALARM.blobUrl); ALARM.blobUrl = null; }
  $('#alarmPop').hidden = true; ALARM.ringing = null; alarmPauseScenes(false);
}
$('#alarmStop').onclick = () => alarmStop();
J.alarms.get().then(c => { ALARM.cfg = c; renderAlarmSettings(); });
setInterval(alarmCheck, 5000);
function renderAlarmSettings(){
  const c = ALARM.cfg; if (!$('#alarmRow')) return;
  $('#alarmOn').checked = c.on; $('#alarmCasual').checked = c.casual; $('#alarmVol').value = c.volume;
  $('#alarmVolV').textContent = Math.round(c.volume * 100) + '%'; $('#alarmState').textContent = c.on ? 'ON' : 'OFF';
  const box = $('#alarmList'); box.innerHTML = '';
  if (!c.files.length) { const n = document.createElement('p'); n.className = 'note'; n.textContent = 'No alarm videos yet. Until you add one, a beeping tone plays.'; box.append(n); return; }
  const row = (val, label, isFile) => {
    const r = document.createElement('label'); r.className = 'ai';
    const rb = document.createElement('input'); rb.type = 'radio'; rb.name = 'alarmPick'; rb.checked = c.pick === val || (val === 'shuffle' && !c.files.some(f => f.file === c.pick));
    rb.onchange = async () => { ALARM.cfg = await J.alarms.set({ pick: val }); renderAlarmSettings(); };
    const sp = document.createElement('span'); sp.textContent = label; r.append(rb, sp);
    if (isFile) {
      const t = document.createElement('button'); t.textContent = 'PLAY'; t.onclick = e => { e.preventDefault(); const keep = ALARM.cfg.pick; ALARM.cfg.pick = val; alarmRing({ title: 'Test alarm', test: true }); ALARM.cfg.pick = keep; };
      const x = document.createElement('button'); x.textContent = 'REMOVE'; x.onclick = async e => { e.preventDefault(); ALARM.cfg = await J.alarms.remove(val); renderAlarmSettings(); };
      r.append(t, x);
    }
    box.append(r);
  };
  if (c.files.length > 1) row('shuffle', 'Shuffle — a different one each time', false);
  c.files.forEach(f => row(f.file, (f.video ? '🎬 ' : '🔊 ') + f.name, true));
}
if ($('#alarmRow')) {
  $('#alarmOn').onchange = async e => { ALARM.cfg = await J.alarms.set({ on: e.target.checked }); renderAlarmSettings(); };
  $('#alarmCasual').onchange = async e => { ALARM.cfg = await J.alarms.set({ casual: e.target.checked }); renderAlarmSettings(); };
  let volT = 0;
  $('#alarmVol').oninput = e => { ALARM.cfg.volume = +e.target.value; $('#alarmVolV').textContent = Math.round(ALARM.cfg.volume * 100) + '%'; const v = $('#alarmVideo'); if (ALARM.ringing) v.volume = ALARM.cfg.volume; clearTimeout(volT); volT = setTimeout(() => J.alarms.set({ volume: ALARM.cfg.volume }), 300); };
  $('#alarmAdd').onclick = async () => { ALARM.cfg = await J.alarms.add(); renderAlarmSettings(); };
  $('#alarmTest').onclick = () => alarmRing({ title: 'Test alarm', test: true });
}

const todoNewId = () => 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const todoCmp = (a, b) => {
  const k = t => [t.date || '9999-12-31', t.time ? TC.minutes(t.time) : 1441, -TC.TAGS[t.tag].w, t.created || 0];
  const x = k(a), y = k(b); for (let i = 0; i < x.length; i++) { if (x[i] < y[i]) return -1; if (x[i] > y[i]) return 1; } return 0;
};
function todoRange(range) {
  const t0 = TC.ymd(TC.today()), t1 = TC.ymd(TC.addDays(TC.today(), 1)), we = TC.ymd(TC.addDays(TC.startOfWeek(TC.today()), 6));
  const open = TODO.list().filter(t => !t.done).sort(todoCmp);
  return {
    overdue: open.filter(t => t.date && t.date < t0), today: open.filter(t => t.date === t0), tomorrow: open.filter(t => t.date === t1),
    week: open.filter(t => t.date && t.date >= t0 && t.date <= we), upcoming: open.filter(t => t.date && t.date >= t0),
    unscheduled: open.filter(t => !t.date), all: open
  }[range] || open;
}
const todoWhen = t => t.date ? TC.relDay(t.date) + (t.time ? ' at ' + TC.fmtTime(t.time) : '') : 'no date';
function todoFind(q) {
  q = String(q || '').toLowerCase().trim(); if (!q) return null;
  const open = TODO.list().filter(t => !t.done).sort(todoCmp);
  return open.find(t => t.title.toLowerCase() === q) || open.find(t => t.title.toLowerCase().includes(q)) || open.find(t => q.includes(t.title.toLowerCase())) ||
    open.find(t => q.split(/\s+/).filter(w => w.length > 3).some(w => t.title.toLowerCase().includes(w)));
}
function todoAdd(title, when, tag, dur, notes) {
  const p = TC.parseQuick((title || '') + ' ' + (when || ''));
  const t = { id: todoNewId(), kind: 'task', title: p.title || title, date: p.date, time: p.time, dur: dur || p.dur || (p.time ? 30 : 0),
    tag: TC.TAGS[tag] ? tag : (p.tag || 'medium'), notes: notes || '', subs: [], repeat: 'none', done: false, doneAt: null, created: Date.now() };
  TODO.put(t); return t;
}
function renderTodoGlance() {
  const box = $('#todoGlance'); if (!box) return;
  const over = todoRange('overdue'), next = [...over, ...todoRange('upcoming')].slice(0, 5);
  $('#todoBadge').textContent = over.length + todoRange('today').length || '';
  if (!next.length) { box.innerHTML = `<div class="muted">Nothing coming up. Say “Hey ${esc(aiName())}, add …” or open the To-Do.</div>`; return; }
  box.innerHTML = next.map(t => `<div class="ti" data-id="${t.id}"><i class="${t.tag}"></i><span>${esc(t.title)}</span><em class="${t.date && t.date < TC.ymd(TC.today()) ? 'late' : ''}">${esc(todoWhen(t))}</em></div>`).join('');
}
async function loadTodo() {
  const data = await J.todo.load();
  if (data && typeof data === 'object') TODO.tasks = data;
  // bring over the simple task list from earlier versions, once
  const old = store.get('tasks', []);
  if (Array.isArray(old) && old.length && !store.get('todoMigrated', false)) {
    old.forEach((x, i) => { const id = todoNewId() + i; TODO.tasks[id] = { id, kind: 'task', title: x.text, date: null, time: null, dur: 0, tag: 'medium', notes: '', subs: [], repeat: 'none', done: !!x.done, doneAt: x.done ? Date.now() : null, created: Date.now() + i }; });
    store.set('todoMigrated', true); TODO.changed(); return;
  }
  TODO.changed(true);
}

/* ---- the To-Do screen: circular reveal from where it was opened, glowing edge ring, scanline, then the page's own cascade */
function whoosh(up) {
  try {
    const c = new AudioContext(), n = c.sampleRate * .45, buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2);
    const src = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    src.buffer = buf; f.type = 'bandpass'; f.Q.value = 1.4;
    f.frequency.setValueAtTime(up ? 500 : 2600, c.currentTime); f.frequency.exponentialRampToValueAtTime(up ? 2600 : 500, c.currentTime + .4);
    g.gain.value = .07; src.connect(f); f.connect(g); g.connect(c.destination); src.start(); setTimeout(() => c.close(), 700);
  } catch {}
}
let todoAnim = null, todoOrigin = null;
function openTodo(fromEl) {
  if (S.todoOpen) return;
  S.todoOpen = true;
  const layer = $('#todoLayer'), fx = $('#todoFx'), frame = $('#todoFrame');
  const src = fromEl && fromEl.getBoundingClientRect ? fromEl : $('#tbTodo');
  const r = src.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
  todoOrigin = { x, y };
  const R = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)) + 20;
  layer.hidden = false;
  try { frame.contentWindow.postMessage('todo:open', '*'); } catch {}
  setTimeout(() => { try { frame.contentWindow.focus(); } catch {} }, 60);
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  whoosh(true);
  const ease = 'cubic-bezier(.76,0,.18,1)';
  todoAnim && todoAnim.cancel();
  todoAnim = layer.animate([{ clipPath: `circle(0px at ${x}px ${y}px)` }, { clipPath: `circle(${R}px at ${x}px ${y}px)` }], { duration: 760, easing: ease });
  fx.hidden = false; fx.style.setProperty('--fx', x + 'px'); fx.style.setProperty('--fy', y + 'px');
  const [ring, ring2, scan, flash] = fx.children;
  [ring, ring2].forEach((rg, i) => { rg.style.left = x + 'px'; rg.style.top = y + 'px';
    rg.animate([{ width: '0px', height: '0px', opacity: 1 }, { width: R * 2 + 'px', height: R * 2 + 'px', opacity: i ? .0 : .9, offset: .85 }, { width: R * 2 + 'px', height: R * 2 + 'px', opacity: 0 }], { duration: 760 + i * 140, delay: i * 90, easing: ease, fill: 'both' }); });
  flash.animate([{ opacity: 0 }, { opacity: 1, offset: .25 }, { opacity: 0 }], { duration: 700, easing: 'ease-out', fill: 'both' });
  scan.animate([{ top: '-4px', opacity: 0 }, { opacity: 1, offset: .15 }, { opacity: 1, offset: .8 }, { top: innerHeight + 'px', opacity: 0 }], { duration: 620, delay: 420, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'both' });
  setTimeout(() => { fx.hidden = true; }, 1200);
  event('opened To-Do');
}
function closeTodo() {
  if (!S.todoOpen) return;
  S.todoOpen = false;
  const layer = $('#todoLayer'), o = todoOrigin || { x: innerWidth / 2, y: 20 };
  const R = Math.hypot(Math.max(o.x, innerWidth - o.x), Math.max(o.y, innerHeight - o.y)) + 20;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { layer.hidden = true; return; }
  whoosh(false);
  todoAnim && todoAnim.cancel();
  todoAnim = layer.animate([{ clipPath: `circle(${R}px at ${o.x}px ${o.y}px)`, opacity: 1 }, { clipPath: `circle(0px at ${o.x}px ${o.y}px)`, opacity: .6 }], { duration: 440, easing: 'cubic-bezier(.6,0,.85,.25)' });
  todoAnim.onfinish = () => { if (!S.todoOpen) layer.hidden = true; };
}

let logsAnim = null, logsOrigin = null;
function openLogs(fromEl) {
  if (S.logsOpen) return;
  if (S.todoOpen) closeTodo();
  S.logsOpen = true;
  const layer = $('#logsLayer'), fx = $('#todoFx'), frame = $('#logsFrame');
  const src = fromEl && fromEl.getBoundingClientRect ? fromEl : $('#tbLogs');
  const r = src.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
  logsOrigin = { x, y };
  const R = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)) + 20;
  layer.hidden = false;
  try { frame.contentWindow.postMessage('logs:open', '*'); } catch {}
  setTimeout(() => { try { frame.contentWindow.focus(); } catch {} }, 60);
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  whoosh(true);
  const ease = 'cubic-bezier(.76,0,.18,1)';
  logsAnim && logsAnim.cancel();
  logsAnim = layer.animate([{ clipPath: `circle(0px at ${x}px ${y}px)` }, { clipPath: `circle(${R}px at ${x}px ${y}px)` }], { duration: 760, easing: ease });
  fx.hidden = false;
  const [ring, ring2, scan, flash] = fx.children;
  [ring, ring2].forEach((rg, i) => { rg.style.left = x + 'px'; rg.style.top = y + 'px';
    rg.animate([{ width: '0px', height: '0px', opacity: 1 }, { width: R * 2 + 'px', height: R * 2 + 'px', opacity: i ? .0 : .9, offset: .85 }, { width: R * 2 + 'px', height: R * 2 + 'px', opacity: 0 }], { duration: 760 + i * 140, delay: i * 90, easing: ease, fill: 'both' }); });
  flash.animate([{ opacity: 0 }, { opacity: 1, offset: .25 }, { opacity: 0 }], { duration: 700, easing: 'ease-out', fill: 'both' });
  scan.animate([{ top: '-4px', opacity: 0 }, { opacity: 1, offset: .15 }, { opacity: 1, offset: .8 }, { top: innerHeight + 'px', opacity: 0 }], { duration: 620, delay: 420, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'both' });
  setTimeout(() => { fx.hidden = true; }, 1200);
  event('opened Logs');
}
function closeLogs() {
  if (!S.logsOpen) return;
  S.logsOpen = false;
  const layer = $('#logsLayer'), o = logsOrigin || { x: innerWidth / 2, y: 20 };
  const R = Math.hypot(Math.max(o.x, innerWidth - o.x), Math.max(o.y, innerHeight - o.y)) + 20;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { layer.hidden = true; return; }
  whoosh(false);
  logsAnim && logsAnim.cancel();
  logsAnim = layer.animate([{ clipPath: `circle(${R}px at ${o.x}px ${o.y}px)`, opacity: 1 }, { clipPath: `circle(0px at ${o.x}px ${o.y}px)`, opacity: .6 }], { duration: 440, easing: 'cubic-bezier(.6,0,.85,.25)' });
  logsAnim.onfinish = () => { if (!S.logsOpen) layer.hidden = true; };
}

const NUMW = { a:1, an:1, one:1, two:2, three:3, four:4, five:5, six:6, seven:7, eight:8, nine:9, ten:10, fifteen:15, twenty:20, thirty:30, forty:40, 'forty-five':45, sixty:60, ninety:90, half:0.5 };
const toNum = w => { w = String(w).toLowerCase(); return isNaN(+w) ? (NUMW[w] ?? null) : +w; };
const unitMs = u => /^s/.test(u) ? 1000 : /^h/.test(u) ? 3600000 : 60000;
function fmtDur(ms){ const s = Math.round(ms / 1000); if (s < 60) return s + ' second' + (s === 1 ? '' : 's'); const m = Math.round(s / 60); if (m < 60) return m + ' minute' + (m === 1 ? '' : 's'); const h = +(m / 60).toFixed(1); return h + ' hour' + (h === 1 ? '' : 's'); }
function clockFmt(ms){ const s = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); }
function addTimer(ms, label, kind){
  S.timers.push({ id: Date.now() + Math.random(), end: Date.now() + ms, label: label || '', kind: kind || 'timer', len: ms });
  store.set('timers', S.timers); renderTimers(); event((kind || 'timer') + ' set: ' + fmtDur(ms) + (label ? ' · ' + label : ''));
}
function renderTimers(){
  $('#timerList').innerHTML = S.timers.map(t => `<div class="it"><span>${t.kind === 'reminder' ? '▤ ' : '◷ '}${esc(t.label || fmtDur(t.len))}</span><time>${clockFmt(t.end - Date.now())}</time><button data-id="${t.id}">✕</button></div>`).join('') || '<div class="muted">No timers running.</div>';
}
function beep(){
  try { const c = new AudioContext(); [0, .35, .7].forEach(d => { const o = c.createOscillator(), g = c.createGain(); o.frequency.value = 880; o.connect(g); g.connect(c.destination); g.gain.setValueAtTime(.0001, c.currentTime + d); g.gain.exponentialRampToValueAtTime(.25, c.currentTime + d + .02); g.gain.exponentialRampToValueAtTime(.0001, c.currentTime + d + .25); o.start(c.currentTime + d); o.stop(c.currentTime + d + .3); }); } catch {}
}
function tickTodoReminders(){
  if (!S.remind) return;
  const now = new Date(), t0 = TC.ymd(TC.today()), nowM = now.getHours() * 60 + now.getMinutes();
  const sent = store.get('todoReminded', {});
  for (const t of TODO.list()) {
    if (t.done || t.date !== t0 || !t.time) continue;
    const key = t.id + '|' + t.date + '|' + t.time, left = TC.minutes(t.time) - nowM;
    if (left <= 10 && left >= 0 && !sent[key]) {
      sent[key] = Date.now();
      const msg = left <= 1 ? `Sir, it’s time for ${t.title}.` : `Sir, in ${left} minutes: ${t.title}.`;
      reply(msg); try { new Notification(aiName() + ' · To-Do', { body: `${t.title} — ${TC.fmtTime(t.time)}` }); } catch {} J.flash();
    }
  }
  for (const k of Object.keys(sent)) if (Date.now() - sent[k] > 3 * 86400000) delete sent[k];
  store.set('todoReminded', sent);
}
function tickTimers(){
  const now = Date.now(), due = S.timers.filter(t => t.end <= now);
  if (due.length) {
    S.timers = S.timers.filter(t => t.end > now); store.set('timers', S.timers);
    due.forEach(t => {
      beep();
      const msg = t.kind === 'reminder' ? `Sir, a reminder: ${t.label}.` : `Sir, your ${t.label || fmtDur(t.len)} timer is done.`;
      reply(msg);
      try { new Notification(aiName(), { body: msg }); } catch {}
      J.flash();
    });
  }
  const next = S.timers.slice().sort((a, b) => a.end - b.end)[0];
  $('#timerTxt').textContent = next ? clockFmt(next.end - now) : 'TIMER';
  $('#tbTimer').className = 'tb' + (next ? ' on' : '');
  if ($('#drawer').classList.contains('show')) renderTimers();
}

/* ============================================================ weather + market */
const WMO = { 0:'clear sky', 1:'mainly clear', 2:'partly cloudy', 3:'overcast', 45:'fog', 48:'freezing fog', 51:'light drizzle', 53:'drizzle', 55:'heavy drizzle', 61:'light rain', 63:'rain', 65:'heavy rain', 66:'freezing rain', 67:'freezing rain', 71:'light snow', 73:'snow', 75:'heavy snow', 77:'snow grains', 80:'rain showers', 81:'rain showers', 82:'violent rain showers', 85:'snow showers', 86:'snow showers', 95:'thunderstorms', 96:'thunderstorms with hail', 99:'thunderstorms with hail' };
async function geocode(name){
  const r = await J.web.json('https://geocoding-api.open-meteo.com/v1/search?count=1&name=' + encodeURIComponent(name));
  const g = r.ok && r.data.results && r.data.results[0];
  return g ? { name: g.name + (g.admin1 ? ', ' + g.admin1 : ''), lat: g.latitude, lon: g.longitude } : null;
}
async function setCity(name){
  const c = await geocode(name);
  if (!c) { $('#wDesc').textContent = 'City not found'; return false; }
  S.city = c; store.set('city', c); await loadWeather(); return true;
}
async function fetchWeather(c){
  const u = S.celsius ? 'celsius' : 'fahrenheit';
  const r = await J.web.json(`https://api.open-meteo.com/v1/forecast?latitude=${c.lat}&longitude=${c.lon}&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m,relative_humidity_2m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code&timezone=auto&forecast_days=3&temperature_unit=${u}&wind_speed_unit=mph`);
  if (!r.ok) return null;
  const d = r.data, cur = d.current, deg = S.celsius ? '°C' : '°F';
  return { place: c.name, t: Math.round(cur.temperature_2m), feels: Math.round(cur.apparent_temperature), desc: WMO[cur.weather_code] || 'unknown', wind: Math.round(cur.wind_speed_10m), hum: cur.relative_humidity_2m,
    hi: Math.round(d.daily.temperature_2m_max[0]), lo: Math.round(d.daily.temperature_2m_min[0]), rain: d.daily.precipitation_probability_max[0], deg,
    next: d.daily.time.slice(1).map((day, i) => ({ day, hi: Math.round(d.daily.temperature_2m_max[i + 1]), lo: Math.round(d.daily.temperature_2m_min[i + 1]), desc: WMO[d.daily.weather_code[i + 1]] || '', rain: d.daily.precipitation_probability_max[i + 1] })) };
}
async function loadWeather(){
  if (!S.city) return;
  const w = await fetchWeather(S.city);
  if (!w) { $('#wDesc').textContent = 'Weather service unreachable'; return; }
  S.weather = w;
  $('#wTemp').textContent = w.t + w.deg;
  $('#wDesc').textContent = `${w.desc} · H ${w.hi}° L ${w.lo}° · wind ${w.wind} mph`;
  $('#wPlace').textContent = '// ' + S.city.name.split(',')[0].toUpperCase();
}
async function locateMe(){
  $('#wDesc').textContent = 'Locating…';
  const r = await J.web.json('https://get.geojs.io/v1/ip/geo.json');
  if (!r.ok || !r.data.latitude) { $('#wDesc').textContent = 'Location unavailable — type a city instead'; return; }
  S.city = { name: (r.data.city || 'Your location') + (r.data.region ? ', ' + r.data.region : ''), lat: +r.data.latitude, lon: +r.data.longitude };
  store.set('city', S.city); loadWeather();
}
async function loadBtc(){
  const r = await J.web.json('https://api.coinbase.com/v2/prices/BTC-USD/spot');
  if (r.ok) {
    S.btc = +r.data.data.amount; S.btcHist.push(S.btc); if (S.btcHist.length > 60) S.btcHist.shift();
    $('#btc').textContent = '$' + S.btc.toLocaleString(undefined, { minimumFractionDigits:2, maximumFractionDigits:2 });
    drawSpark('#sparkBtc', S.btcHist, null, true);
  } else if (S.btc == null) $('#btc').textContent = 'offline';
}

/* ============================================================ PowerShell */
async function runPS(command, quiet){
  termWrite(`<span class="p">${esc('PS ' + (S.cwd || '') + '>')} </span>${esc(command)}\n`);
  event('powershell: ' + command.split('\n')[0].slice(0, 80));
  countAction();
  const r = await J.ps.run(command);
  if (r.output) termWrite(esc(r.output) + '\n');
  (r.errors || []).forEach(e => termWrite(`<span class="e">${esc(e)}</span>\n`));
  if (!r.output && !(r.errors || []).length) termWrite('<span class="d">(done)</span>\n');
  if (r.cwd) { S.cwd = r.cwd; $('#cwd').textContent = 'PS ' + r.cwd + '>'; }
  return r;
}
// commands that only read information
const SAFE_START = /^\s*(Get-|Test-Path|Test-Connection|Resolve-DnsName|Measure-|Select-|Where-|Sort-|Format-|Out-String|ConvertTo-Json|Write-Output|\$env:|\[System\.Environment\]|\[Environment\]|ipconfig|systeminfo|whoami|hostname|tasklist|ping |nslookup|ollama (list|ps)|dir\b|ls\b|cd\b|Set-Location|pwd)/i;
const UNSAFE = /(Remove-|Set-(?!Location)|Stop-|Restart-|New-|Move-|Copy-|Rename-|Clear-|Disable-|Enable-|Install-|Uninstall-|Invoke-Expression|\biex\b|Invoke-WebRequest|\biwr\b|Invoke-RestMethod|\birm\b|Start-Process|Out-File|Add-Content|>\s*\S|\bdel\b|\brm\b|\bformat\b|shutdown|reg (add|delete)|bcdedit|diskpart|takeown|icacls|-Force|Start-BitsTransfer|schtasks|netsh|sc\.exe)/i;
const isSafe = cmd => cmd.split(/[;\n|]/).every(seg => !seg.trim() || SAFE_START.test(seg.trim()) || /^\s*(Select|Where|Sort|Format|Measure|ConvertTo|Out-String|ForEach-Object\s*\{\s*\$_\.\w+\s*\})/i.test(seg.trim())) && !UNSAFE.test(cmd);

// what the update system knows right now, in plain words (asks GitHub first)
async function updateReport(){
  let st = await J.update.state();
  const cur = S.info.version || '';
  if (st.state === 'dev') return `Updates only work in the installed app (this is version ${cur}).`;
  if (!/downloading|ready/.test(st.state)) {
    await J.update.check().catch(() => {});
    for (let i = 0; i < 24; i++) { await sleep(500); st = await J.update.state(); if (!/checking|idle/.test(st.state)) break; }
  }
  switch (st.state) {
    case 'latest': return `Up to date: version ${cur} is the newest.`;
    case 'downloading': return `Version ${st.version} is downloading (${Math.round(st.percent || 0)}%). It installs next time the app closes, or say "update now" once it's ready.`;
    case 'ready': return `Version ${st.version} has downloaded and is ready to install (you have ${cur}). What's new: ${String(st.notes || 'no notes').replace(/\s+/g, ' ').slice(0, 600)}. Say "update now" to restart and install it.`;
    case 'error': return `Couldn't check for updates: ${st.error || 'unknown problem'}.`;
    default: return `Still checking for updates (you have ${cur}).`;
  }
}
function confirmAction(say, detail){
  if (S.pending) S.pending.answer(false, true);
  return new Promise(resolve => {
    const box = document.createElement('div');
    box.innerHTML = `<div class="cmd">${esc(detail)}</div><div class="acts"><button class="btn">RUN</button><button class="btn no">CANCEL</button></div>`;
    const [runB, noB] = box.querySelectorAll('button');
    const p = {
      answer(yes, silent){
        if (S.pending !== p) return; S.pending = null;
        box.querySelector('.acts').innerHTML = `<span class="muted" style="font-size:8.5px;letter-spacing:.2em">${yes ? 'APPROVED' : 'CANCELLED'}</span>`;
        if (!yes && !silent) speak('Cancelled.');
        resolve(yes);
      }
    };
    runB.onclick = () => p.answer(true); noB.onclick = () => p.answer(false);
    S.pending = p;
    addMsg('jarvis', say, box);
    speak(say + ' Shall I go ahead?').then(() => {
      if (S.pending === p && V && V.hearingReady && !S.wake) { S.awaitingUntil = Date.now() + 9000; listenForAnswer(p); }
    });
  });
}
async function listenForAnswer(p){
  S.listening = true; setState();
  const t = await V.listenOnce(7000).catch(() => '');
  S.listening = false; setState();
  if (S.pending !== p || !t) return;
  if (YES.test(t)) p.answer(true); else if (NO.test(t)) p.answer(false);
}

/* ============================================================ tools for the AI */
const TOOLS = [
  { name:'web_search', description:'Search the internet. Use for anything current, factual, or that you are not sure about (news, prices, scores, how-tos, people, products). Returns titles, links and snippets.', params:{ query:{ type:'string', description:'search terms' } }, required:['query'] },
  { name:'read_webpage', description:'Open a web page and read its main text. Use after web_search to get details from the best result.', params:{ url:{ type:'string', description:'full URL' } }, required:['url'] },
  { name:'run_powershell', description:'Run a Windows PowerShell command on the user\'s PC and get its output. Use for system info, files and folders, processes, settings, network, installed apps, and automating tasks.', params:{ command:{ type:'string', description:'PowerShell 5.1 script' }, purpose:{ type:'string', description:'one short sentence saying what this does, shown to the user' } }, required:['command', 'purpose'] },
  { name:'open', description:'Open an app, file, folder or website for the user (e.g. "spotify", "notepad", "C:\\\\Users\\\\me\\\\Desktop", "https://youtube.com").', params:{ target:{ type:'string' } }, required:['target'] },
  { name:'read_file', description:'Read a text file (or list a folder) on the PC. Paths can start with Desktop, Documents or Downloads.', params:{ path:{ type:'string' } }, required:['path'] },
  { name:'write_file', description:'Create or overwrite a text file on the PC (notes, scripts, lists). Paths can start with Desktop, Documents or Downloads.', params:{ path:{ type:'string' }, content:{ type:'string' } }, required:['path', 'content'] },
  { name:'remember', description:'Save a lasting fact about the user or their preferences so you remember it in future conversations.', params:{ fact:{ type:'string' } }, required:['fact'] },
  { name:'add_task', description:'Add a task to the user\'s To-Do planner (it shows on their calendar). Use tag small / medium / important for how big or urgent it is.', params:{ title:{ type:'string' }, when:{ type:'string', description:'when it is due, in plain words: "today", "tomorrow 3pm", "friday", "nov 12 10:30am". Empty = no date' }, tag:{ type:'string', enum:['small', 'medium', 'important'] }, duration_minutes:{ type:'number' }, notes:{ type:'string' } }, required:['title'] },
  { name:'list_tasks', description:'Read the user\'s To-Do planner: tasks in order of when they are due.', params:{ range:{ type:'string', enum:['overdue', 'today', 'tomorrow', 'week', 'upcoming', 'unscheduled', 'all'] } }, required:['range'] },
  { name:'complete_task', description:'Mark a To-Do task as done.', params:{ text:{ type:'string', description:'the task (or part of its name)' } }, required:['text'] },
  { name:'reschedule_task', description:'Move a To-Do task to a new day/time.', params:{ text:{ type:'string', description:'the task (or part of its name)' }, when:{ type:'string', description:'new time in plain words, e.g. "monday 9am"' } }, required:['text', 'when'] },
  { name:'open_todo', description:'Show the To-Do planner (calendar and list) on screen.', params:{}, required:[] },
  { name:'push_task', description:'Work log "push": start timing a task now, or finish the one running (finished pushes are logged with real start/end times, already verified). Pushing the running task again finishes it; pushing a different task finishes the current one first. Leave title empty to finish the current one.', params:{ title:{ type:'string', description:'task name, e.g. "Meme Rush TD"' } }, required:[] },
  { name:'log_summary', description:'What the user logged on a day: verified entries with times, pending planned items, skipped ones, total minutes, and what is being timed right now.', params:{ date:{ type:'string', description:'YYYY-MM-DD, default today' } }, required:[] },
  { name:'open_logs', description:'Show the Logs screen (planner log and actual log).', params:{}, required:[] },
  { name:'check_for_updates', description:'Check whether a newer version of this assistant app is available, and report the current version, the new version and what it changes.', params:{}, required:[] },
  { name:'install_update', description:'Restart the app to install an update that has finished downloading. Only when the user asks to update now.', params:{}, required:[] },
  { name:'set_timer', description:'Start a timer, or a reminder when a label is given. you will speak up when it ends.', params:{ minutes:{ type:'number' }, label:{ type:'string', description:'what to remind about (optional)' } }, required:['minutes'] },
  { name:'get_weather', description:'Current weather and 3-day forecast. Leave city empty for the user\'s saved location.', params:{ city:{ type:'string' } }, required:[] },
  { name:'system_status', description:'CPU, memory, disk, uptime and top processes of this PC.', params:{}, required:[] },
  { name:'media_control', description:'Control a specific media player (Spotify, a show in Chrome, YouTube, VLC…) or the system volume. Actions: play, pause, next, previous, stop, volume_up, volume_down, mute, unmute, set_volume. Set app to the player to control ("spotify", "chrome", "youtube", or "music" / "video"); leave it empty to let Jarvis choose (pause = everything playing, play = whatever was paused last, preferring music).', params:{ action:{ type:'string', enum:['play', 'pause', 'next', 'previous', 'stop', 'volume_up', 'volume_down', 'mute', 'unmute', 'set_volume'] }, app:{ type:'string', description:'which player' }, level:{ type:'number', description:'0-100, for set_volume' } }, required:['action'] },
  { name:'now_playing', description:'Every media player that is playing or paused (app, song/show title, artist, status), plus the volume.', params:{}, required:[] },
  { name:'list_running_apps', description:'All apps running on the PC, including background/tray apps (Discord, Steam…), with their windows and memory use.', params:{}, required:[] },
  { name:'window_control', description:'List open windows, or focus / minimize / maximize / restore / close one. Target is an app name ("spotify", "chrome", "notepad") or part of a window title.', params:{ action:{ type:'string', enum:['list', 'focus', 'minimize', 'maximize', 'restore', 'close'] }, target:{ type:'string' } }, required:['action'] },
  { name:'press_keys', description:'Press keyboard shortcuts in an app, e.g. "ctrl+s", "alt+tab", "ctrl+shift+esc", "space", "f5". Several in order: "ctrl+a, ctrl+c". Give window to switch to that app first (otherwise keys go to whatever is in front).', params:{ keys:{ type:'string' }, window:{ type:'string', description:'app or window to switch to first' }, times:{ type:'number' } }, required:['keys'] },
  { name:'read_window', description:'Read what is in any open window — its buttons, menus, links, text and boxes — even if it is behind other windows or the user is in a game. Returns numbered elements to use with click and set_text. Use this before clicking. Target is an app name ("spotify", "discord", "chrome") or part of the window title.', params:{ window:{ type:'string' } }, required:['window'] },
  { name:'click', description:'Click a button, menu item, link, tab or list item in a window, by its number from read_window or by its name. Works on windows in the background without switching to them when possible.', params:{ window:{ type:'string' }, element:{ type:'string', description:'number from read_window, or the element name' }, right_click:{ type:'boolean' } }, required:['window', 'element'] },
  { name:'set_text', description:'Put text into a text box or search field in a window (by number from read_window or name), optionally pressing Enter.', params:{ window:{ type:'string' }, element:{ type:'string' }, text:{ type:'string' }, press_enter:{ type:'boolean' } }, required:['window', 'element', 'text'] },
  { name:'look_at_screen', description:'Look at the screen (or one window, even if it is behind others) and answer a question about what is visible. Use for games, images, videos, or when read_window shows little. The picture is never saved.', params:{ question:{ type:'string', description:'what you need to know from the picture' }, window:{ type:'string', description:'optional app/window to look at instead of the whole screen' } }, required:['question'] },
  { name:'type_text', description:'Type text into an app as if on the keyboard. Give window to switch to that app first.', params:{ text:{ type:'string' }, window:{ type:'string' }, press_enter:{ type:'boolean' } }, required:['text'] }
];
const toolSchemas = () => TOOLS.map(t => ({ type:'function', function:{ name:t.name, description:t.description, parameters:{ type:'object', properties:t.params, required:t.required } } }));
const clip = (s, n) => { s = String(s ?? ''); return s.length > n ? s.slice(0, n) + '\n…(truncated)' : s; };
const host = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };

async function runTool(name, args){
  args = args || {};
  try {
    switch (name) {
      case 'web_search': {
        const q = String(args.query || '').trim();
        const line = toolLine('⌕', 'Searching the web: ' + q);
        const r = await J.web.search(q);
        if (!r.ok) return 'Search failed: ' + (r.error || 'no results');
        line.lastChild.textContent = '⌕  Searched: ' + q + ' — ' + r.results.length + ' results';
        countAction();
        return r.results.map((x, i) => `${i + 1}. ${x.title}\n   ${x.url}\n   ${x.snippet}`).join('\n');
      }
      case 'read_webpage': {
        const line = toolLine('▤', 'Reading ' + host(args.url));
        const r = await J.web.read(args.url);
        if (!r.ok) { line.lastChild.textContent = '▤  Could not open ' + host(args.url); return 'Could not read page: ' + r.error; }
        countAction();
        return `TITLE: ${r.title}\nURL: ${r.url}\n${r.description ? 'SUMMARY: ' + r.description + '\n' : ''}\n${r.text}`;
      }
      case 'run_powershell': {
        const cmd = String(args.command || '').trim(); if (!cmd) return 'No command given.';
        const safe = S.autoSafe && isSafe(cmd);
        if (!safe && S.confirm) {
          const ok = await confirmAction(args.purpose || 'I’d like to run a PowerShell command.', cmd);
          if (!ok) return 'The user declined to run this command.';
        } else toolLine('›_', args.purpose || cmd.split('\n')[0]);
        const r = await runPS(cmd);
        const out = (r.output || '') + (r.errors && r.errors.length ? '\nERRORS:\n' + r.errors.join('\n') : '');
        return clip(out.trim() || '(command completed with no output)', 6000);
      }
      case 'open': {
        toolLine('↗', 'Opening ' + args.target);
        const r = await J.open(args.target); countAction();
        return r.ok ? 'Opened ' + args.target : 'Could not open it: ' + r.error;
      }
      case 'read_file': {
        toolLine('▤', 'Reading ' + args.path);
        const r = await J.fs.read(args.path);
        return r.ok ? `PATH: ${r.path}\n${r.text}${r.truncated ? '\n…(truncated)' : ''}` : 'Could not read ' + r.path + ': ' + r.error;
      }
      case 'write_file': {
        const full = await J.fs.resolve(args.path);
        if (S.confirm) {
          const ok = await confirmAction(`I’d like to save a file to ${full}.`, clip(args.content, 600));
          if (!ok) return 'The user declined.';
        }
        const r = await J.fs.write(args.path, args.content); countAction();
        if (r.ok) toolLine('✎', 'Saved ' + r.path);
        return r.ok ? 'Saved to ' + r.path : 'Could not save: ' + r.error;
      }
      case 'remember': addMemory(args.fact); toolLine('✦', 'Remembered: ' + args.fact); return 'Saved to memory.';
      case 'add_task': {
        const t = todoAdd(String(args.title || args.text || ''), args.when, args.tag, args.duration_minutes, args.notes);
        toolLine('☐', `To-Do: ${t.title} — ${todoWhen(t)} · ${TC.TAGS[t.tag].label}`); countAction();
        return `Added "${t.title}" (${TC.TAGS[t.tag].label}) for ${todoWhen(t)}.`;
      }
      case 'list_tasks': {
        const L = todoRange(args.range || 'upcoming');
        if (!L.length) return 'No open tasks in that range.';
        return L.slice(0, 25).map(t => `- ${t.title} | ${todoWhen(t)} | ${TC.TAGS[t.tag].label}${t.dur ? ' | ' + TC.fmtDur(t.dur) : ''}${t.subs && t.subs.length ? ' | ' + t.subs.filter(x => x.done).length + '/' + t.subs.length + ' steps' : ''}`).join('\n');
      }
      case 'reschedule_task': {
        const t = todoFind(args.text); if (!t) return 'No matching open task.';
        const p = TC.parseQuick('x ' + args.when); if (!p.date) return 'I could not understand that time.';
        TODO.put({ ...t, date: p.date, time: p.time || t.time }); const nt = TODO.tasks[t.id];
        toolLine('↻', `Moved: ${t.title} → ${todoWhen(nt)}`); return `Moved "${t.title}" to ${todoWhen(nt)}.`;
      }
      case 'open_todo': openTodo(); return 'The To-Do planner is open on screen.';
      case 'push_task': {
        const r = logsPush(args.title); countAction();
        if (r.error) return r.error;
        const parts = [];
        if (r.finished) parts.push(`Logged ${r.finished.title} from ${l12(r.finished.from)} to ${l12(r.finished.to)} (${r.finished.minutes} min).`);
        if (r.started) parts.push(`Started timing ${r.started} at ${l12(r.at)}.`);
        toolLine('◷', parts.join(' ')); return parts.join(' ');
      }
      case 'log_summary': return JSON.stringify(logsSummary(args.date));
      case 'open_logs': openLogs(); return 'The Logs screen is open.';
      case 'check_for_updates': { toolLine('⟳', 'Checking for updates'); return await updateReport(); }
      case 'install_update': {
        const st = await J.update.state();
        if (st.state !== 'ready') return 'No update is ready to install. ' + await updateReport();
        if (!await confirmAction(`Version ${st.version} is ready. I'll restart to install it; your data is backed up first.`, 'Restart and install ' + st.version)) return 'The user cancelled the update.';
        setTimeout(() => J.update.install(), 2500); return `Restarting in a moment to install ${st.version}.`;
      }
      case 'complete_task': {
        const t = todoFind(args.text); if (!t) return 'No matching open task.';
        TODO.put({ ...t, done: true, doneAt: Date.now() }); toolLine('☑', 'Done: ' + t.title); return 'Marked done: ' + t.title;
      }
      case 'set_timer': {
        const ms = Math.max(1, +args.minutes || 0) * 60000; addTimer(ms, args.label || '', args.label ? 'reminder' : 'timer');
        toolLine('◷', (args.label ? 'Reminder: ' + args.label + ' in ' : 'Timer: ') + fmtDur(ms)); return 'Timer set for ' + fmtDur(ms) + '.';
      }
      case 'get_weather': {
        let c = S.city;
        if (args.city) c = await geocode(args.city);
        if (!c) return args.city ? 'City not found.' : 'No location saved. Ask the user for their city.';
        toolLine('☁', 'Weather for ' + c.name);
        const w = await fetchWeather(c); if (!w) return 'Weather service unreachable.';
        if (!args.city) { S.weather = w; loadWeather(); }
        return JSON.stringify(w);
      }
      case 'media_control': {
        const a = String(args.action || '');
        const r = await mediaAction(a, args.level, args.app);
        if (!r.ok) return 'Failed: ' + r.error;
        if (r.done === false) return r.reason + (r.sessions && r.sessions.length ? ' Players: ' + r.sessions.join(', ') : '');
        refreshMedia();
        return JSON.stringify({ done: a, controlled: r.apps, volume: r.volume, muted: r.muted });
      }
      case 'now_playing': {
        const [np, v] = await Promise.all([J.pc('mediaSessions'), J.pc('getVolume')]);
        if (!np.ok) return 'Failed: ' + np.error;
        return JSON.stringify({ players: np.sessions.map(x => ({ app: x.app, status: x.status, title: x.title, artist: x.artist })), volume: v.volume, muted: v.muted });
      }
      case 'list_running_apps': {
        toolLine('▦', 'Checking running apps');
        const r = await J.pc('apps'); if (!r.ok) return 'Failed: ' + r.error;
        return JSON.stringify(r.apps.map(a => ({ app: a.name, process: a.app, windows: a.windows, background: a.background, memoryMB: a.memoryMB })));
      }
      case 'window_control': {
        const a = String(args.action || 'list');
        if (a === 'list') { const r = await J.pc('windows'); return r.ok ? JSON.stringify(r.windows.map(w => ({ app: w.app, title: w.title, minimized: w.minimized }))) : 'Failed: ' + r.error; }
        if (a === 'close' && S.confirm) { const ok = await confirmAction(`I’d like to close ${args.target}. Unsaved work in it could be lost.`, 'Close window: ' + args.target); if (!ok) return 'The user declined.'; }
        toolLine('▣', a[0].toUpperCase() + a.slice(1) + ' ' + args.target);
        const r = await J.pc('window', { action: a, target: args.target }); countAction();
        return r.ok ? `${a}: ${r.window} (${r.app})` : 'Failed: ' + r.error;
      }
      case 'press_keys': {
        toolLine('⌨', 'Pressing ' + args.keys + (args.window ? ' in ' + args.window : ''));
        const r = await J.pc('keys', { keys: args.keys, target: args.window || '', times: args.times || 1 }); countAction();
        return r.ok ? 'Pressed ' + args.keys : 'Failed: ' + r.error;
      }
      case 'type_text': {
        toolLine('⌨', 'Typing ' + clip(args.text, 60).replace(/\n/g, ' ') + (args.window ? ' in ' + args.window : ''));
        const r = await J.pc('type', { text: args.text, target: args.window || '', enter: !!args.press_enter }); countAction();
        return r.ok ? 'Typed ' + String(args.text).length + ' characters.' : 'Failed: ' + r.error;
      }
      case 'read_window': {
        toolLine('◎', 'Reading ' + args.window);
        const r = await J.pc('uiRead', { target: args.window, max: 160 });
        if (!r.ok) return 'Failed: ' + r.error;
        countAction();
        const lines = (r.elements || []).map(e => `[${e.n}] ${e.type}${e.name ? ' "' + e.name + '"' : ''}${e.id ? ' (id ' + e.id + ')' : ''}${e.value ? ' = "' + e.value + '"' : ''}${e.disabled ? ' (disabled)' : ''}`);
        return `WINDOW: ${r.window} (${r.app})${r.minimized ? ' — minimized, so some content may be hidden; restore it with window_control if needed' : ''}\n` + (lines.join('\n') || '(this window exposes no readable elements — try look_at_screen)') + (r.truncated ? '\n…(more elements not shown)' : '');
      }
      case 'click': {
        const label = String(args.element);
        if (S.confirm && /delete|remove|uninstall|erase|format|buy|purchase|pay|checkout|order|send|post|submit|transfer|sign out|log ?out/i.test(label)) {
          const ok = await confirmAction(`I’d like to click “${label}” in ${args.window}.`, `Click “${label}” in ${args.window}`); if (!ok) return 'The user declined.';
        }
        toolLine('➚', `Clicking “${label}” in ${args.window}`);
        const r = await J.pc('uiClick', { target: args.window, element: label, right: !!args.right_click }); countAction();
        return r.ok ? `Clicked "${r.clicked}"${r.how === 'mouse' ? ' (brought the window forward to click it)' : ''}.` : 'Failed: ' + r.error;
      }
      case 'set_text': {
        toolLine('⌨', `Typing into ${args.window}: ${clip(args.text, 50)}`);
        const r = await J.pc('uiSetText', { target: args.window, element: String(args.element), text: String(args.text), enter: !!args.press_enter }); countAction();
        return r.ok ? 'Text entered.' : 'Failed: ' + r.error;
      }
      case 'look_at_screen': return await lookAtScreen(String(args.question || 'Describe what is on the screen.'), args.window);
      case 'system_status': {
        const s = await J.stats(); renderStats(s);
        return JSON.stringify({ cpu: s.cpu + '%', memory: `${s.memUsed}/${s.memTotal} GB (${s.mem}%)`, disk_c: `${s.diskFree} GB free of ${s.diskTotal} GB`, uptime: s.uptime, gpu: s.gpu, top_processes_MB: s.procs });
      }
      default: return 'Unknown tool: ' + name;
    }
  } catch (e) { return 'Tool error: ' + e.message; }
}

/* ============================================================ the brain */
function systemPrompt(){
  const todoSnap = [...todoRange('overdue'), ...todoRange('today'), ...todoRange('tomorrow')].slice(0, 12).map(t => `${t.title} (${todoWhen(t)}, ${TC.TAGS[t.tag].label})`);
  const open = todoSnap;
  const mem = S.memories.slice(0, 50).map(m => '- ' + m.text).join('\n');
  return `${isJarvis() ? 'You are J.A.R.V.I.S. ("Jarvis")' : 'You are ' + aiName()}, a personal AI assistant living on ${userName()}'s Windows PC (${S.info.computer || 'this PC'}, ${S.info.os || 'Windows'}). You run entirely on this computer.
Current date and time: ${new Date().toLocaleString([], { weekday:'long', year:'numeric', month:'long', day:'numeric', hour:'numeric', minute:'2-digit' })}.
User's name: ${userName()}. Home folder: ${S.info.home || ''}. PowerShell current folder: ${S.cwd || S.info.home || ''}.
${pcSnapshot()}${S.gaming ? `The user is playing ${S.gameApp} in fullscreen right now: do not bring other windows to the front unless they ask, keep replies very short.\n` : ''}${S.weather ? `Weather now in ${S.weather.place}: ${S.weather.t}${S.weather.deg}, ${S.weather.desc}.\n` : ''}${LOGS.data.active ? 'Work log: the user is timing "' + LOGS.data.active.title + '" since ' + LOGS.data.active.start + ' (push_task finishes it).\n' : ''}${open.length ? 'To-Do (overdue, today, tomorrow): ' + open.join('; ') + '\n' : ''}${mem ? 'Things you remember about the user:\n' + mem + '\n' : ''}
${isJarvis() ? 'PERSONALITY: calm, capable, quietly witty, British, loyal. Address the user as "sir" occasionally, not every sentence.' : `PERSONALITY: warm, upbeat, capable and a little playful. Your name is ${aiName()}; you are this user\'s own assistant, not a character from anything else. Use their name now and then.`}

HOW YOU WORK:
- You have tools. Use them instead of guessing. For anything about current events, prices, people, products, sports, or facts you are not certain of: call web_search, then read_webpage on the best one or two results, then answer. Never invent facts, numbers or URLs.
- You can see and use any open window, even ones behind others or while the user is in a game: read_window lists a window's buttons/text with numbers, then click or set_text by number. Use look_at_screen when you need to actually see (games, images, video) or read_window shows little. Pictures are never saved.
- Music, videos and volume: always use media_control / now_playing. They work from anywhere — never switch windows for them. Pick the right player with app (e.g. "spotify" vs "chrome") using the media players listed above.
- To act on the PC: open (apps, files, sites), media_control and now_playing (music, video, volume), window_control (switch to, minimize, close windows), press_keys and type_text (keyboard shortcuts and typing into any app — pass window so it goes to the right app), or run_powershell for anything else. Think about what the user actually wants and do it in as few steps as possible. Check results and fix mistakes.
- When the user tells you something about themselves worth keeping, call remember.
- Prefer safe, read-only commands. Never delete files, change security settings or do anything destructive unless the user clearly asked for it.
- PowerShell is Windows PowerShell 5.1: no "&&", use ";". Keep command output small (Select-Object -First, Format-Table -AutoSize).

HOW YOU TALK: your words are spoken aloud. Answer in one to three short sentences of plain speech — no markdown, no bullet points, no code, no URLs, no emoji. Give the answer first. If the user asks for a long text (an essay, list or code), write it to a file with write_file and tell them where it is.`;
}
function trimHistory(){
  const size = () => S.history.reduce((a, m) => a + (m.content || '').length + (m.tool_calls ? JSON.stringify(m.tool_calls).length : 0), 0);
  const budget = S.modelSize > 11e9 ? 14000 : 26000;
  while (S.history.length > 4 && (size() > budget || S.history.length > 40)) S.history.shift();
  while (S.history.length && S.history[0].role !== 'user') S.history.shift();
}
function chatBody(messages, withTools){
  const body = { model: S.model, messages, keep_alive: S.gaming ? '2m' : '4h', options: { num_ctx: S.modelSize > 11e9 ? 8192 : 16384, temperature: 0.5 } };
  if (withTools && S.caps.includes('tools')) body.tools = toolSchemas();
  if (S.caps.includes('thinking')) body.think = /gpt-oss/i.test(S.model) ? (S.deep ? 'high' : 'low') : !!S.deep;
  return body;
}
let chunkHandler = null;
J.on('chat:chunk', d => { if (chunkHandler) chunkHandler(d); });

async function chatOnce(runId, onText){
  const id = 'c' + Date.now() + Math.random().toString(36).slice(2, 6); S.chatId = id;
  let think = false, buf = '';
  chunkHandler = d => {
    if (d.id !== id || runId !== S.run) return;
    if (d.thinking) { onText(null, d.thinking); return; }
    if (!d.content) return;
    // hide inline <think> blocks some models emit
    buf += d.content; let out = '';
    for (;;) {
      if (think) { const e = buf.indexOf('</think>'); if (e < 0) { buf = buf.slice(-8); break; } buf = buf.slice(e + 8); think = false; }
      else { const s2 = buf.indexOf('<think>'); if (s2 < 0) { const keep = buf.lastIndexOf('<'); if (keep >= 0 && buf.length - keep < 8) { out += buf.slice(0, keep); buf = buf.slice(keep); } else { out += buf; buf = ''; } break; } out += buf.slice(0, s2); buf = buf.slice(s2 + 7); think = true; }
    }
    if (out) onText(out);
  };
  const messages = [{ role:'system', content: systemPrompt() }, ...S.history];
  let r = await J.ollama.chat(id, chatBody(messages, true));
  if (!r.ok && /think/i.test(r.error || '')) { S.caps = S.caps.filter(c => c !== 'thinking'); r = await J.ollama.chat(id, chatBody(messages, true)); }
  if (!r.ok && /tools?/i.test(r.error || '') && /support/i.test(r.error || '')) { S.caps = S.caps.filter(c => c !== 'tools'); r = await J.ollama.chat(id, chatBody(messages, true)); }
  if (buf && !think) onText(buf.replace(/<\/?think>/g, ''));
  chunkHandler = null;
  if (r.ok) r.content = String(r.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  return r;
}

async function think(text){
  if (!S.ollama) return reply('My brain isn’t running, sir. Ollama doesn’t seem to be open — I’ve tried to start it. Give it a moment, or open Settings and run setup.');
  if (!S.model) return reply('I don’t have a brain model yet, sir. Open Settings to download one.');
  const runId = ++S.run;
  lastAI = Date.now(); S.unloaded = false;
  pushUser(text);
  S.thinking = true; setState();
  const t0 = performance.now(); perfStart();
  try {
    let crashRetried = false;
    for (let step = 0; step < 10; step++) {
      let row = null, spoken = '', said = '', thinkEl = null, tn = null;
      if (PERF.cur && PERF.cur.sent == null) PERF.cur.sent = performance.now();
      const r = await chatOnce(runId, (txt, thoughts) => {
        if (runId !== S.run) return;
        if (PERF.cur && PERF.cur.first == null && txt) PERF.cur.first = performance.now();
        if (thoughts) {
          if (!row) row = addMsg('jarvis', '');
          if (!thinkEl) { thinkEl = document.createElement('div'); thinkEl.className = 'think'; row.lastChild.appendChild(thinkEl); }
          thinkEl.textContent = (thinkEl.textContent + thoughts).slice(-400); return;
        }
        if (!row) row = addMsg('jarvis', '');
        said += txt;
        if (!tn) { tn = document.createTextNode(''); row.lastChild.insertBefore(tn, row.lastChild.firstChild); }
        tn.textContent = said;
        $('#log').scrollTop = 1e9;
        // speak finished sentences while the rest is still being written
        let m = said.slice(spoken.length).match(/^[\s\S]*[.!?](?=\s|$)/);
        if (!m && !spoken && said.length > 48) m = said.match(/^[\s\S]{24,}?[,;:\u2014](?=\s)/);      // first words out early: speak up to a comma
        if (m && m[0].trim().length > 2) { spoken += m[0]; speak(m[0]); }
      });
      if (runId !== S.run) return;
      if (PERF.cur && r.ok) { const c = PERF.cur, ns = x => (x || 0) / 1e6; c.steps++; c.load += ns(r.load_duration); c.promptTok += r.prompt_eval_count || 0; c.promptMs += ns(r.prompt_eval_duration); c.genTok += r.eval_count || 0; c.genMs += ns(r.eval_duration); }
      if (thinkEl) thinkEl.remove();
      if (!r.ok) {
        if (r.error === 'aborted') return;
        event('ai error: ' + r.error);
        // the AI engine crashed on the graphics card (e.g. "ROCm error"): wait for it to come back and try once more
        if (!crashRetried && /rocm|cuda|vulkan|launch failure|terminated|exit status|runner|status code 500|\b500\b|EOF/i.test(r.error)) {
          crashRetried = true; if (row) row.remove();
          addMsg('sys', 'The AI engine crashed on the graphics card — restarting it and trying again…');
          for (let i = 0; i < 30; i++) { await sleep(1000); const v = await J.ollama.version().catch(() => null); if (v && (v.ok || v.version)) break; }
          await sleep(1500); step--; continue;
        }
        if (/not found/i.test(r.error)) return reply(`I can’t find my brain model ${S.model}, sir. Open Settings to pick or download one.`);
        if (/fetch failed|ECONNREFUSED|connect/i.test(r.error)) { S.ollama = false; updateBrainChip(); J.ollama.start(); return reply('I’ve lost contact with Ollama, sir. I’m trying to restart it.'); }
        return reply('Something went wrong in my head, sir: ' + r.error.slice(0, 140));
      }
      if (r.content && r.content.length > said.length) {        // late-arriving text
        said = r.content; if (!row) row = addMsg('jarvis', '');
        if (!tn) { tn = document.createTextNode(''); row.lastChild.insertBefore(tn, row.lastChild.firstChild); }
        tn.textContent = said;
      }
      const rest = said.slice(spoken.length).trim(); if (rest) speak(rest);
      if (said.trim() && !(r.tool_calls || []).length) J.pet.set({ say: said.trim() });
      const msg = { role:'assistant', content: r.content || '' };
      const calls = (r.tool_calls || []).map(tc => ({ function: { name: tc.function && tc.function.name, arguments: typeof (tc.function && tc.function.arguments) === 'string' ? safeJSON(tc.function.arguments) : (tc.function && tc.function.arguments) || {} } })).filter(c => c.function.name);
      if (calls.length) msg.tool_calls = calls;
      if (!msg.content && !calls.length) { if (!row) reply('Done.'); break; }
      if (!r.content && row && !said) row.remove();
      S.history.push(msg);
      if (!calls.length) break;
      for (const c of calls) {
        if (runId !== S.run) return;
        const out = await runTool(c.function.name, c.function.arguments);
        S.history.push({ role:'tool', tool_name: c.function.name, content: clip(out, 9000) });
      }
      trimHistory();
      if (step === 9) reply('I’ve taken quite a few steps on that, sir, so I’ll stop here. Tell me if you want me to keep going.');
    }
    lastAI = Date.now();
    const secs = ((performance.now() - t0) / 1000).toFixed(1);
    event(`answered in ${secs}s`);
  } finally {
    if (runId === S.run) { S.thinking = false; setState(); }
    // wait a moment for her voice to start, then log the timings
    const pc = PERF.cur; let waited = 0;
    const done = () => { if (PERF.cur !== pc) return; if (pc && pc.audio == null && waited < 15000) { waited += 250; return setTimeout(done, 250); } perfFinish(); };
    setTimeout(done, 250);
  }
}
const safeJSON = s => { try { return JSON.parse(s); } catch { return {}; } };
function pushUser(text){ S.history.push({ role:'user', content:text }); trimHistory(); }
function interrupt(){ S.run++; if (S.chatId) J.ollama.abort(S.chatId); stopVoice(); S.thinking = false; setState(); }

/* ============================================================ eyes (screen in memory only) */
async function visionModel(){
  if (S.caps.includes('vision')) return S.model;
  if (S.visionModel !== undefined) return S.visionModel;
  S.visionModel = null;
  for (const m of S.models) { const r = await J.ollama.show(m.name); if (r.ok && r.capabilities.includes('vision')) { S.visionModel = m.name; break; } }
  return S.visionModel;
}
async function lookAtScreen(question, target){
  if (!S.screen) return 'Screen access is turned off in Settings.';
  const vm = await visionModel();
  if (!vm) return 'None of the installed brain models can see images. Qwen 3.5 can — download it in Settings → Get another model.';
  toolLine('◉', 'Looking at ' + (target ? target : 'the screen'));
  const cap = await J.capture(target || '');
  if (!cap.ok) return 'Could not look: ' + cap.error;
  event('looked at ' + (target ? target : 'the screen') + ' (not saved)');
  countAction();
  const caps = vm === S.model ? S.caps : [];
  const body = { model: vm, keep_alive: S.gaming ? '1m' : '30m', options: { num_ctx: 8192, temperature: 0.2 },
    messages: [
      { role:'system', content:'You are the eyes of a desktop assistant. Look carefully at the screenshot and answer the question precisely. Read any relevant visible text exactly. Mention where things are (top-left, centre, etc.) when useful. Be concise.' },
      { role:'user', content: question, images: [cap.b64] }
    ] };
  if (caps.includes('thinking')) body.think = false;
  const r = await J.ollama.chat('v' + Date.now(), body);
  cap.b64 = null;
  if (!r.ok) return 'Could not analyse the picture: ' + r.error;
  return `SEEN (${cap.name}, ${cap.width}x${cap.height}): ` + String(r.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
}

/* ============================================================ game mode: free the graphics card while you play */
let lastAI = Date.now();
async function checkGame(){
  if (!S.gameMode) { if (S.gaming) J.pet.set({ gaming: false }); S.gaming = false; return; }
  const f = await J.pc('foreground');
  const was = S.gaming;
  // her own window (M.I.K.U / Jarvis / Electron while developing) is never a game
  S.gaming = !!(f.ok && f.fullscreen && f.app && !/^(jarvis|m\.?i\.?k\.?u\.?|miku|electron|explorer|applicationframehost|searchhost|shellexperiencehost|lockapp|startmenuexperiencehost|textinputhost)$/i.test(String(f.app).replace(/\.exe$/i, '')));
  S.gameApp = S.gaming ? f.app : '';
  if (S.gaming !== was) J.pet.set({ gaming: S.gaming });
  if (S.gaming && !was) { event('game mode: ' + f.app); S.unloaded = false; }
  if (S.gaming && !S.unloaded && !S.thinking && Date.now() - lastAI > 45000 && S.model) {
    const r = await J.ollama.unload(S.model);
    if (r.ok) { S.unloaded = true; event('game mode: freed the graphics card (brain reloads when you ask something)'); pollGpu(); }
  }
  if (!S.gaming && was) { event('game mode off'); if (S.unloaded) { S.unloaded = false; warmUp(); } }
  if (S.gaming) tb('#tbGpu', 'GAME MODE', 'warn');
}

/* ============================================================ media / PC control */
async function mediaAction(a, level, app){
  if (a === 'play_pause') a = (S.media.some(x => x.status === 'Playing' && (!app || x.app.toLowerCase().includes(String(app).toLowerCase())))) ? 'pause' : 'play';
  if (['play', 'pause', 'next', 'previous', 'stop'].includes(a)) return J.pc('mediaControl', { action: a, app: app || '' });
  if (a === 'set_volume') return J.pc('setVolume', { level: +level || 0 });
  if (a === 'unmute') return J.pc('setMute', { on: false });
  if (a === 'mute') return J.pc('setMute', { on: true });
  if (a === 'volume_up' || a === 'volume_down') { const v = await J.pc('getVolume'); if (v.ok && v.volume != null) return J.pc('setVolume', { level: Math.max(0, Math.min(100, v.volume + (a === 'volume_up' ? 10 : -10))) }); return J.pc('media', { action: a, times: 5 }); }
  return J.pc('media', { action: a });
}
const APP_WORDS = [[/\bspotify\b/, 'spotify'], [/\b(?:youtube|yt)\b/, 'youtube'], [/\bnetflix\b/, 'netflix'], [/\bchrome\b/, 'chrome'], [/\b(?:edge)\b/, 'edge'], [/\bfirefox\b/, 'firefox'], [/\bvlc\b/, 'vlc'], [/\b(?:music|song|songs|track|playlist|album|tunes)\b/, 'music'], [/\b(?:video|show|movie|episode|film|series|stream|anime)\b/, 'video']];
function mediaTarget(t){ for (const [re, app] of APP_WORDS) if (re.test(t)) return app; return ''; }
async function runMedia(action, app){
  const r = await J.pc('mediaControl', { action, app }); countAction(); refreshMedia();
  if (!r.ok) return 'I couldn’t reach your media controls: ' + r.error;
  if (r.done === false) return r.reason === 'Already playing.' ? 'It’s already playing.' : r.reason;
  event(action + ': ' + (r.apps || []).join(', '));
  return '';
}
async function quickMedia(t){
  let m;
  // only plain media commands are handled instantly; anything more ("play some Drake on Spotify") goes to the AI
  const FILL = new Set('the my this that on in it again please music song songs track video show movie episode film series stream spotify youtube yt netflix chrome edge firefox vlc playback audio player for now a sec second media tunes'.split(' '));
  const pure = (verbRe) => { const w = t.replace(verbRe, '').trim().split(/\s+/).filter(Boolean); return w.every(x => FILL.has(x)); };
  if (/^(?:pause|hold|stop)\b/.test(t) && !/^stop (?:listening|talking|it jarvis)$/.test(t) && pure(/^(?:pause|hold|stop)\b/)) return runMedia('pause', mediaTarget(t));
  if (/^(?:play|resume|unpause|continue|start playing|keep playing)\b/.test(t) && pure(/^(?:play|resume|unpause|continue|start playing|keep playing)\b/)) return runMedia('play', mediaTarget(t));
  if (/^(?:next|skip)(?: (?:the |this )?(?:song|track|one|it|video|episode))?(?: on [\w ]+)?(?: please)?$|^(?:play )?(?:the )?next (?:song|track|episode|video)$|^skip (?:this|it)$/.test(t)) return runMedia('next', mediaTarget(t));
  if (/^(?:previous|prev|last|go back)(?: (?:song|track|video))?$|^(?:play )?(?:the )?(?:previous|last) (?:song|track|video)(?: again)?$/.test(t)) return runMedia('previous', mediaTarget(t));
  if ((m = t.match(/^(?:set |turn )?(?:the )?volume (?:to |at )?(\d{1,3})(?: ?%| percent)?$|^(?:turn it |put it )?(?:to )?(\d{1,3})(?: ?%| percent) volume$/))) { const lv = +(m[1] || m[2]); const r = await mediaAction('set_volume', lv); countAction(); return r.ok ? `Volume at ${r.volume} percent.` : r.error; }
  if (/^(?:turn (?:it|the (?:volume|music)) up|volume up|louder|(?:make it )?louder(?: please)?|crank it up)$/.test(t)) { const r = await mediaAction('volume_up'); countAction(); return r.ok ? '' : r.error; }
  if (/^(?:turn (?:it|the (?:volume|music)) down|volume down|quieter|(?:make it )?quieter(?: please)?|lower (?:the )?volume)$/.test(t)) { const r = await mediaAction('volume_down'); countAction(); return r.ok ? '' : r.error; }
  if (/^mute(?: (?:it|the (?:sound|volume|music|pc|computer)))?$/.test(t)) { const r = await mediaAction('mute'); countAction(); return r.ok ? '' : r.error; }
  if (/^unmute(?: (?:it|the (?:sound|volume|music|pc|computer)))?$/.test(t)) { const r = await mediaAction('unmute'); countAction(); return r.ok ? '' : r.error; }
  if (/^(?:what(?:'?s| is) (?:this|playing|this song|the song|that song)|what song is (?:this|playing|that)|now playing|who(?:'?s| is) (?:this|singing|this by))$/.test(t)) {
    const np = await J.pc('mediaSessions');
    if (!np.ok) return 'I can’t see your media players right now.';
    const list = np.sessions || [];
    const p = list.find(x => x.status === 'Playing' && x.music) || list.find(x => x.status === 'Playing');
    if (p) return `${p.title ? p.title + (p.artist ? ' by ' + p.artist : '') : 'Something'}, playing in ${p.app}.`;
    if (list.length) return 'Nothing is playing. Paused: ' + list.map(x => (x.title ? x.title + ' in ' : '') + x.app).join('; ') + '.';
    return 'Nothing is playing right now.';
  }
  return null;   // not a media command
}
function earcon(up = true){
  try {
    const c = new AudioContext(), o = c.createOscillator(), g = c.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(up ? 660 : 880, c.currentTime); o.frequency.exponentialRampToValueAtTime(up ? 990 : 590, c.currentTime + .12);
    g.gain.setValueAtTime(.0001, c.currentTime); g.gain.exponentialRampToValueAtTime(.08, c.currentTime + .02); g.gain.exponentialRampToValueAtTime(.0001, c.currentTime + .18);
    o.connect(g); g.connect(c.destination); o.start(); o.stop(c.currentTime + .2); setTimeout(() => c.close(), 400);
  } catch {}
}

/* live picture of what's running, for the AI */
async function refreshMedia(){ const r = await J.pc('mediaSessions').catch(() => null); if (r && r.ok) S.media = r.sessions || []; }
async function refreshApps(){ const r = await J.pc('apps').catch(() => null); if (r && r.ok) S.apps = r.apps || []; }
function pcSnapshot(){
  const media = S.media.map(x => `${x.app} ${x.status.toLowerCase()}${x.title ? ` "${x.title}${x.artist ? ' — ' + x.artist : ''}"` : ''}`).join('; ');
  const fg = S.apps.filter(a => !a.background).slice(0, 12).map(a => a.name + (a.windows && a.windows[0] && a.windows[0] !== a.name ? ` ("${String(a.windows[0]).slice(0, 50)}")` : '')).join(', ');
  const bg = S.apps.filter(a => a.background).slice(0, 15).map(a => a.name).join(', ');
  return (media ? 'Media players: ' + media + '.\n' : '') + (fg ? 'Open apps: ' + fg + '.\n' : '') + (bg ? 'Running in the background: ' + bg + '.\n' : '');
}

/* ============================================================ quick commands (instant, no AI needed) */
const APPS = { 'notepad':'notepad', 'calculator':'calc', 'calc':'calc', 'file explorer':'explorer', 'explorer':'explorer', 'files':'explorer', 'task manager':'taskmgr', 'paint':'mspaint', 'settings':'ms-settings:', 'control panel':'control', 'chrome':'chrome', 'google chrome':'chrome', 'edge':'msedge', 'command prompt':'cmd', 'powershell':'powershell', 'terminal':'wt', 'word':'winword', 'excel':'excel', 'powerpoint':'powerpnt', 'outlook':'outlook', 'spotify':'spotify:', 'discord':'discord:', 'steam':'steam:', 'vs code':'code', 'visual studio code':'code', 'snipping tool':'snippingtool', 'camera':'microsoft.windows.camera:', 'store':'ms-windows-store:', 'downloads':'shell:Downloads', 'documents':'shell:Personal', 'desktop':'shell:Desktop' };
const SITES = { youtube:'https://www.youtube.com', google:'https://www.google.com', gmail:'https://mail.google.com', github:'https://github.com', netflix:'https://www.netflix.com', reddit:'https://www.reddit.com', amazon:'https://www.amazon.com', twitch:'https://www.twitch.tv', maps:'https://maps.google.com' };
const N = '(\\d+(?:\\.\\d+)?|a|an|one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty|forty|forty-five|sixty|ninety|half)';
const U = '(seconds?|secs?|minutes?|mins?|hours?|hrs?)';

/* ---- speed: how long each reply takes, from the moment you finish speaking to her first word out loud */
const PERF = { cur: null, last: null, hist: [] };
function perfStart(){ PERF.cur = { t0: performance.now(), stt: V && V.lastSttFresh ? V.lastSttMs : null, sent: null, first: null, audio: null, steps: 0, load: 0, promptTok: 0, promptMs: 0, genTok: 0, genMs: 0 }; if (V) V.lastSttFresh = false; }
function perfFinish(){
  const p = PERF.cur; if (!p || p.sent == null) return; PERF.cur = null;
  p.total = performance.now() - p.t0;
  PERF.last = p; PERF.hist.push(p); PERF.hist = PERF.hist.slice(-20);
  const f = ms => ms == null ? '—' : ms < 1000 ? Math.round(ms) + ' ms' : (ms / 1000).toFixed(1) + ' s';
  const tps = p.genMs ? Math.round(p.genTok / (p.genMs / 1000)) : 0;
  const parts = [];
  if (p.stt != null) parts.push('hearing ' + f(p.stt));
  parts.push('first word ' + f(p.first != null ? p.first - p.t0 : null));
  if (p.load > 300) parts.push('brain load ' + f(p.load));
  parts.push('reading ' + f(p.promptMs) + ' (' + p.promptTok + ' tok)');
  if (tps) parts.push('writing ' + tps + ' tok/s');
  if (p.audio != null) parts.push('voice starts ' + f(p.audio - p.t0));
  if (V && V.lastSynth && Date.now() - V.lastSynth.at < 60000) parts.push('voice render ' + f(V.lastSynth.ms) + ' for ' + V.lastSynth.sec.toFixed(1) + ' s of speech');
  event('speed: ' + parts.join(' · '));
  const chip = $('#tbSpeed'); if (chip) { const v = p.audio != null ? p.audio - p.t0 : p.first != null ? p.first - p.t0 : p.total; chip.querySelector('b').textContent = f(v); chip.classList.toggle('warn', v > 6000); chip.classList.toggle('on', v <= 6000); chip.title = 'Last reply: ' + parts.join(' · '); }
}
function perfReport(){
  const p = PERF.last; if (!p) return 'I haven’t timed a reply yet. Ask me something and then ask again.';
  const s = ms => (ms / 1000).toFixed(1) + ' seconds';
  const tps = p.genMs ? Math.round(p.genTok / (p.genMs / 1000)) : 0;
  return `Last reply: my first word came after ${s(p.first - p.t0)}${p.audio != null ? `, and I started talking after ${s(p.audio - p.t0)}` : ''}. Reading your message took ${s(p.promptMs)}${tps ? `, and I wrote at about ${tps} tokens a second` : ''}${p.load > 300 ? `. Loading my brain took ${s(p.load)}, which is the slow part` : ''}${p.stt != null ? `. Understanding your voice took ${s(p.stt)}` : ''}.`;
}
async function handle(text){
  if (!text) return;
  if (S.thinking || speaking()) interrupt();
  $('#say').value = '';
  addMsg('user', text); countInteraction();
  const t = text.toLowerCase().replace(/[.!?]+$/, '').trim();
  let m;
  if (/^(stop|quiet|be quiet|shut up|silence|enough|cancel)$/.test(t)) return;
  if (/^(clear|clear (the )?(screen|chat|log)|new (session|conversation))$/.test(t)) { $('#log').innerHTML = ''; S.history = []; return reply('Fresh start.'); }
  if (/^(what('?s| is) the time|what time is it|time)$/.test(t)) return reply('It is ' + new Date().toLocaleTimeString([], { hour:'numeric', minute:'2-digit' }) + '.');
  if (/^(what('?s| is) (the |today'?s )?date|what day is it|date)$/.test(t)) return reply('Today is ' + new Date().toLocaleDateString([], { weekday:'long', month:'long', day:'numeric', year:'numeric' }) + '.');
  if ((m = text.match(/^(?:my name is|call me) ([\w' -]{1,30})[.!]?$/i))) { S.name = m[1].trim(); store.set('name', S.name); renderOperator(); $('#nameIn').value = S.name; return reply(`Very well. I'll call you ${S.name}.`); }
  if ((m = t.match(new RegExp('^(?:set |start )?(?:a |an )?' + N + '[ -]' + U + ' timer$')) || t.match(new RegExp('^(?:set )?(?:a )?timer for ' + N + ' ' + U + '$')))) {
    const n = toNum(m[1]); if (n) { addTimer(n * unitMs(m[2]), '', 'timer'); return reply(`Timer set for ${fmtDur(n * unitMs(m[2]))}.`); }
  }
  if (/^(cancel|stop|clear) (the |my |all )?(timers?|reminders?)$/.test(t)) { S.timers = []; store.set('timers', S.timers); renderTimers(); return reply('All timers cancelled.'); }
  if ((m = t.match(/^(?:open|launch|start|bring up)(?: up)?(?: the| my)? ([\w .-]+?)(?: app| application| please)?$/))) {
    const name = m[1].trim();
    const target = APPS[name] || SITES[name];
    if (target) { J.open(target); countAction(); return reply(pick(['Opening ' + name + '.', 'Right away.', 'On it.'])); }
  }
  if (/^(?:are there |is there |any |check (?:for )?|look for |got any )(?:any )?(?:new )?(?:updates?|new versions?)(?: available| for you| out)?\??$|^(?:can|could) you (?:check for |get )?(?:any )?updates?\??$|^(?:do you|does the app) (?:have|need) (?:an |any )?updates?\??$/.test(t)) { addMsg('sys', 'Checking for updates…'); return updateReport().then(r => reply(r)); }
  if (/^(?:update|install the update|restart and update|update yourself)(?: now)?(?: please)?$/.test(t)) return runTool('install_update', {}).then(r => { if (!/Restarting|cancelled/.test(r)) reply(r); });
  if (/^(?:push|push again|push it|i'?m done|done|finish(?: it)?|stop (?:logging|timing)|i finished)(?: now| please)?$/.test(t) && LOGS.data.active) { const r = logsFinish(); return reply(`Logged ${r.title}: ${l12(r.from)} to ${l12(r.to)}, ${r.minutes} minutes.`); }
  if (!/^push (?:again|it|that)$/.test(t) && (m = text.replace(/[.!?]+$/, '').trim().match(/^(?:push|start (?:logging|timing|working on)|log start)\s+(.+?)(?: now| please)?$/i))) { const r = logsPush(m[1]); return reply(r.error || [r.finished && `Logged ${r.finished.title}, ${r.finished.minutes} minutes.`, r.started && `Timing ${r.started} from ${l12(r.at)}.`].filter(Boolean).join(' ')); }
  if (/^(?:open|show|bring up)(?: me)? (?:my |the )?(?:logs?|planner log|work log)$/.test(t)) { openLogs(); return reply(pick(['Here are your logs.', 'Logs are up.'])); }
  if (/^what am i (?:logging|timing|working on)(?: right now)?\??$/.test(t)) { const a = LOGS.data.active; return reply(a ? `You're on ${a.title}, since ${l12(a.start)}.` : 'Nothing is being timed right now.'); }
  if (/^(?:how fast (?:are you|was that)|what(?:'?s| is) your (?:speed|response time)|speed (?:check|report)|how long did that take)\??$/.test(t)) return reply(perfReport());
  if (/^(stop listening|go to sleep|goodbye|that'?s all)$/.test(t)) { setWake(false); return reply('Very good, sir. I’ll be here.'); }
  if (/^(?:open|show|bring up|pull up)(?: me)? (?:my |the )?(?:to-?do(?: list)?|todo|tasks|planner|calendar|schedule)$/.test(t)) { openTodo(); return reply(pick(['Here’s your planner, sir.', 'Your To-Do, sir.', 'Opening your planner.'])); }
  if (/^(?:close|hide) (?:my |the )?(?:to-?do(?: list)?|todo|tasks|planner|calendar)$/.test(t)) { closeTodo(); return; }
  if ((m = t.match(/^(?:what(?:'?s| is| do i have)|what have i got) (?:on |due |planned )?(?:for |on )?(?:my )?(today|tomorrow|this week|to-?do(?: list)?|todo)(?: today)?$/)) || (m = t.match(/^what(?:'?s| is) due (today|tomorrow|this week)$/))) {
    const key = /tomorrow/.test(m[1]) ? 'tomorrow' : /week/.test(m[1]) ? 'week' : 'today';
    const L = todoRange(key), over = key === 'today' ? todoRange('overdue') : [];
    const say = x => x.title + (x.time ? ' at ' + TC.fmtTime(x.time) : '') + (x.tag === 'important' ? ', which is important' : '');
    if (!L.length && !over.length) return reply(key === 'tomorrow' ? 'Nothing planned for tomorrow, sir.' : key === 'week' ? 'Your week is clear, sir.' : 'Nothing due today, sir.');
    let line = L.length ? `${L.length} thing${L.length > 1 ? 's' : ''} ${key === 'week' ? 'left this week' : key}: ` + L.slice(0, 5).map(say).join('; ') + '.' : '';
    if (over.length) line += ` ${over.length} overdue: ` + over.slice(0, 3).map(x => x.title).join(', ') + '.';
    return reply(line.trim());
  }
  const media = await quickMedia(t);
  if (media !== null) { if (media) return reply(media); addMsg('jarvis', pick(['Done.', 'Done, sir.', 'Of course.'])); return; }
  if (/^(run|execute) /i.test(text)) { const cmd = text.replace(/^(run|execute)( the)?( command)?[: ]+/i, ''); await runPS(cmd); return speak('Done.'); }
  return think(text);
}

/* ============================================================ telemetry */
function renderStats(s){
  S.stats = s;
  $('#pCores').textContent = s.cores ?? '—';
  $('#pCpu').textContent = (s.cpu ?? '—') + '%'; $('#mCpu').style.width = (s.cpu || 0) + '%';
  $('#pRam').textContent = s.memUsed != null ? `${s.memUsed}/${s.memTotal} GB` : '—'; $('#mRam').style.width = (s.mem || 0) + '%';
  $('#pDisk').textContent = s.diskTotal != null ? `${s.diskTotal - s.diskFree}/${s.diskTotal} GB` : '—'; $('#mDisk').style.width = (s.disk || 0) + '%';
  $('#netNow').textContent = '// ' + Math.round(s.netKBs || 0) + ' KB/s';
  S.cpuHist.push(s.cpu || 0); S.netHist.push(s.netKBs || 0);
  if (S.cpuHist.length > 60) S.cpuHist.shift(); if (S.netHist.length > 60) S.netHist.shift();
  drawSpark('#sparkCpu', S.cpuHist, 100); drawSpark('#sparkNet', S.netHist);
  $('#oUp').textContent = s.uptime || '—';
  if (s.gpu) S.gpuName = s.gpu;
  if (s.cwd) { S.cwd = s.cwd; $('#cwd').textContent = 'PS ' + s.cwd + '>'; }
  renderRelays();
}
function renderRelays(){
  const s = S.stats || {};
  const rows = [['CPU', s.cpu], ['MEM', s.mem], ['DSK', s.disk], ['NET', Math.min(100, (s.netKBs || 0) / 10)], ['GPU', S.gpuPct ?? 0], ['MIC', S.micLv * 100]];
  $('#relays').innerHTML = rows.map(([k, v]) => { const n = Math.round((v || 0) / 100 * 16); let h = `<span>${k}</span>`; for (let i = 0; i < 16; i++) h += `<i class="${i < n ? (i >= 13 ? 'hot' : 'on') : ''}"></i>`; return h; }).join('');
}
function sizeCanvas(c){ const dpr = devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight; if (c.width !== w * dpr) { c.width = w * dpr; c.height = h * dpr; } const x = c.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, w, h); return [x, w, h]; }
function drawSpark(sel, data, fixedMax, fit, color){
  const [x, w, h] = sizeCanvas($(sel));
  x.strokeStyle = 'rgba(170,205,230,.08)'; x.lineWidth = 1;
  for (let i = 1; i < 3; i++) { x.beginPath(); x.moveTo(0, h * i / 3); x.lineTo(w, h * i / 3); x.stroke(); }
  if (data.length < 2) return;
  let lo = 0, hi = fixedMax || Math.max(...data, 1) * 1.2;
  if (fit) { lo = Math.min(...data); hi = Math.max(...data); if (hi === lo) { hi += 1; lo -= 1; } }
  const step = w / 59, pts = data.map((v, i) => [w - (data.length - 1 - i) * step, h - ((v - lo) / (hi - lo)) * (h - 4) - 2]);
  const c = color || accentRGB();
  const g = x.createLinearGradient(0, 0, 0, h); g.addColorStop(0, `rgba(${c},.25)`); g.addColorStop(1, `rgba(${c},0)`);
  x.beginPath(); pts.forEach(([a, b], i) => i ? x.lineTo(a, b) : x.moveTo(a, b));
  x.strokeStyle = `rgba(${c},.9)`; x.lineWidth = 1.2; x.stroke();
  x.lineTo(pts[pts.length - 1][0], h); x.lineTo(pts[0][0], h); x.closePath(); x.fillStyle = g; x.fill();
}
function drawBars(sel, arr){
  const [x, w, h] = sizeCanvas($(sel)); const max = Math.max(...arr, 1), bw = w / 24, now = new Date().getHours();
  const ac = accentRGB();
  arr.forEach((v, i) => { const bh = v ? Math.max(3, v / max * (h - 2)) : 1; x.fillStyle = i === now ? (S.theme === 'neon' ? 'rgba(255,95,180,.95)' : `rgba(${ac},.95)`) : v ? `rgba(${ac},.5)` : 'rgba(170,205,230,.12)'; x.fillRect(i * bw + 1, h - bh, bw - 2, bh); });
}
function drawActivity(){
  S.actMic.push(S.micLv); S.actVoice.push(V ? (V.outLevel || 0) : 0);
  if (S.actMic.length > 60) { S.actMic.shift(); S.actVoice.shift(); }
  drawSpark('#sparkAct', S.actMic, 1);
  const c = $('#sparkAct'), x = c.getContext('2d'), w = c.clientWidth, h = c.clientHeight, step = w / 59;
  x.beginPath(); S.actVoice.forEach((v, i) => { const a = w - (S.actVoice.length - 1 - i) * step, b = h - Math.min(1, v) * (h - 4) - 2; i ? x.lineTo(a, b) : x.moveTo(a, b); });
  x.strokeStyle = S.theme === 'neon' ? 'rgba(255,95,180,.9)' : 'rgba(255,211,138,.85)'; x.lineWidth = 1.2; x.stroke();
}
async function pollStats(){ try { renderStats(await J.stats()); } catch {} }
async function pollGpu(){
  if (S.gaming) return;
  const r = await J.ollama.ps();
  const m = r.ok && r.models.find(x => x.name === S.model || x.model === S.model) || (r.ok && r.models[0]);
  if (m && m.size) {
    S.gpuPct = Math.round(100 * (m.size_vram || 0) / m.size);
    const txt = S.gpuPct >= 99 ? '100% GPU' : S.gpuPct <= 1 ? 'CPU ONLY' : S.gpuPct + '% GPU';
    tb('#tbGpu', txt, S.gpuPct >= 99 ? 'on' : 'warn');
    $('#oGpu').textContent = txt + ' · ' + (m.size_vram / 1073741824).toFixed(1) + ' GB';
  } else { S.gpuPct = 0; tb('#tbGpu', S.ollama ? 'IDLE' : '—', ''); $('#oGpu').textContent = S.gpuName ? S.gpuName.replace(/AMD |NVIDIA |Radeon\(TM\) /g, '') : '—'; }
}

/* ============================================================ brain status / models */
function updateBrainChip(){
  if (!S.ollama) tb('#tbBrain', 'OFFLINE', 'off');
  else if (!S.model) tb('#tbBrain', 'NO MODEL', 'warn');
  else tb('#tbBrain', S.model.toUpperCase().slice(0, 16), 'on');
  renderOperator();
}
function renderOperator(){
  $('#oName').textContent = userName(); $('#badgeName').textContent = userName().toUpperCase();
  $('#oBrain').textContent = S.model || '—';
  $('#oHost').textContent = S.info.computer || '—'; $('#oSys').textContent = (S.info.os || '—').replace('Microsoft ', '');
}
async function refreshModels(){
  const v = await J.ollama.version();
  S.ollama = v.ok;
  if (!v.ok) { updateBrainChip(); return false; }
  const t = await J.ollama.tags();
  S.models = (t.models || []).filter(m => !/embed/i.test(m.name));
  if (S.model && !S.models.find(m => m.name === S.model)) {
    const alt = S.models.find(m => m.name.startsWith(S.model.split(':')[0])); S.model = alt ? alt.name : '';
  }
  if (!S.model && S.models.length) {
    const pref = MODELS.map(x => S.models.find(m => m.name === x.tag || m.name.startsWith(x.tag))).find(Boolean);
    S.model = (pref || S.models[0]).name;
  }
  store.set('model', S.model);
  await loadModelInfo();
  fillModelSelect(); updateBrainChip();
  return true;
}
async function loadModelInfo(){
  if (!S.model) { S.caps = []; return; }
  const m = S.models.find(x => x.name === S.model); S.modelSize = m ? m.size : 0;
  const r = await J.ollama.show(S.model);
  S.caps = r.ok ? r.capabilities : ['completion'];
  $('#modelInfo').textContent = S.model ? `${(S.modelSize / 1073741824).toFixed(1)} GB · ${S.caps.includes('tools') ? 'can use tools (web, PowerShell, files)' : 'NO TOOL SUPPORT — ' + aiName() + ' can only chat with this model'}${S.caps.includes('thinking') ? ' · supports deep thinking' : ''}` : '';
}
function fillModelSelect(){
  const sel = $('#modelSel'); sel.innerHTML = '';
  if (!S.models.length) { sel.innerHTML = '<option value="">No models installed</option>'; return; }
  S.models.forEach(m => { const o = document.createElement('option'); o.value = m.name; o.textContent = m.name + '  ·  ' + (m.size / 1073741824).toFixed(1) + ' GB'; sel.appendChild(o); });
  sel.value = S.model;
}
async function warmUp(){
  if (!S.ollama || !S.model) return;
  lastAI = Date.now();                                    // game mode won't unload it again straight away
  event('loading ' + S.model + ' onto the GPU…');
  await J.ollama.chat('warm', { model: S.model, messages: [{ role:'user', content:'hi' }], keep_alive: S.gaming ? '2m' : '4h', options:{ num_ctx: S.modelSize > 11e9 ? 8192 : 16384, num_predict: 1 } });
  pollGpu();
}

/* ============================================================ setup wizard */
let pickTag = MODELS[0].tag, pulling = null;
function stepState(id, state){ const el = $(id); el.classList.remove('ok', 'now'); if (state) el.classList.add(state); el.querySelector('i').textContent = state === 'ok' ? '✓' : el.dataset.n || el.querySelector('i').textContent; }
function renderModelChoices(){
  $('#modelChoices').innerHTML = MODELS.map(m => {
    const have = S.models.find(x => x.name === m.tag || x.name.startsWith(m.tag));
    return `<div class="model ${pickTag === m.tag ? 'sel' : ''}" data-tag="${m.tag}"><b>${esc(m.name)}</b><span>${esc(m.size)} · ${esc(m.note)}</span>${have ? '<em>INSTALLED</em>' : ''}</div>`;
  }).join('');
}
async function runSetup(force){
  ['#stOllama', '#stBrain', '#stVoice'].forEach((s, i) => $(s).dataset.n = i + 1);
  const ok = await refreshModels();
  const voiceOk = store.get('voiceDone', false);
  if (!force && ok && S.model && voiceOk) return false;
  $('#setup').classList.add('show');
  if (ok) { stepState('#stOllama', 'ok'); $('#stOllamaTxt').textContent = 'Ollama is running. It uses your graphics card automatically.'; $('#stOllamaActs').style.display = 'none'; }
  else {
    stepState('#stOllama', 'now');
    $('#stOllamaTxt').innerHTML = esc(aiName()) + ' thinks with <b style="color:var(--acc2)">Ollama</b>, a free program that runs AI models on your graphics card. Download it, run the installer, then come back — ' + esc(aiName()) + ' notices automatically.';
    $('#stOllamaActs').style.display = '';
    J.ollama.start();
  }
  stepState('#stBrain', S.model ? 'ok' : ok ? 'now' : '');
  stepState('#stVoice', voiceOk ? 'ok' : '');
  if (voiceOk) $('#voiceTxt').textContent = 'Downloaded.';
  renderModelChoices();
  return true;
}
let setupPoll = null;
function watchSetup(){
  clearInterval(setupPoll);
  setupPoll = setInterval(async () => {
    if (!$('#setup').classList.contains('show')) return clearInterval(setupPoll);
    if (!S.ollama) { if (await refreshModels()) { stepState('#stOllama', 'ok'); $('#stOllamaTxt').textContent = 'Ollama is running.'; $('#stOllamaActs').style.display = 'none'; stepState('#stBrain', S.model ? 'ok' : 'now'); renderModelChoices(); event('Ollama detected'); } }
  }, 3000);
}
async function pullModel(tag){
  if (pulling) return;
  if (!S.ollama) { $('#pullTxt').textContent = 'Install and start Ollama first (step 1).'; return; }
  pulling = tag; $('#pullBtn').disabled = true; $('#pullCancel').style.display = '';
  $('#pullProg').classList.add('show'); $('#pullTxt').textContent = 'Starting download of ' + tag + '…';
  event('downloading model ' + tag);
  const r = await J.ollama.pull(tag);
  pulling = null; $('#pullBtn').disabled = false; $('#pullCancel').style.display = 'none';
  if (r.ok) {
    $('#pullProg i').style.width = '100%'; $('#pullTxt').textContent = tag + ' is ready.';
    S.model = tag; store.set('model', tag); await refreshModels(); stepState('#stBrain', 'ok'); renderModelChoices(); warmUp();
    if (!store.get('voiceDone', false)) stepState('#stVoice', 'now');
  } else {
    $('#pullTxt').textContent = r.error === 'cancelled' ? 'Cancelled.' : 'Download failed: ' + r.error + (/not exist|manifest|not found/i.test(r.error) ? ' — check the model name on ollama.com/library.' : '');
  }
}
J.on('pull:progress', d => {
  const pct = d.total ? Math.round(100 * (d.completed || 0) / d.total) : null;
  if (pct != null) $('#pullProg i').style.width = pct + '%';
  $('#pullTxt').textContent = d.model + ' · ' + d.status + (d.total ? ` · ${((d.completed || 0) / 1073741824).toFixed(2)} / ${(d.total / 1073741824).toFixed(2)} GB (${pct}%)` : '');
});
function progressTracker(barSel, txtSel, label){
  const files = {};
  return p => {
    if (p.status === 'progress' && p.file) {
      files[p.file] = { loaded: p.loaded || 0, total: p.total || 0 };
      const L = Object.values(files).reduce((a, f) => a + f.loaded, 0), T = Object.values(files).reduce((a, f) => a + f.total, 0);
      if (T) { $(barSel).style.width = Math.round(100 * L / T) + '%'; $(txtSel).textContent = `${label} · ${(L / 1048576).toFixed(0)} / ${(T / 1048576).toFixed(0)} MB`; }
    } else if (p.status === 'initiate' && p.file) $(txtSel).textContent = label + ' · ' + p.file;
  };
}
async function loadVoiceModels(fromSetup){
  if (!V) return;
  const tasks = [];
  if (!V.hearingReady) {
    V.hearingLoading = true; tb('#tbEar', 'LOADING', 'warn');
    if (fromSetup) { $('#voiceProg').classList.add('show'); }
    tasks.push(V.loadHearing(S.ear, fromSetup ? progressTracker('#voiceProg i', '#voiceTxt', 'Hearing') : null, S.earGpu)
      .then(() => { V.hearingLoading = false; tb('#tbEar', (S.ear.includes('small') ? 'WHISPER S' : 'WHISPER') + ' · ' + V.hearingDevice.toUpperCase(), 'on'); event('hearing ready (' + V.hearingDevice + ')'); if (S.wake && !isJarvis()) setWake(true); })
      .catch(e => { V.hearingLoading = false; tb('#tbEar', 'FAILED', 'off'); event('hearing failed: ' + e.message); throw e; }));
  }
  const voiceTask = () => V.loadVoice(fromSetup ? progressTracker('#voiceProg i', '#voiceTxt', 'Voice') : null)
    .then(() => { fillVoiceSelect(); pushLive(); event('voice ready'); V.prewarm(voiceOpts()).then(() => { prepTest(); return V.prepare(ackList(), voiceOpts()); }); })
    .catch(e => { tb('#tbVoice', 'WINDOWS', 'warn'); event('neural voice failed, using Windows voice: ' + e.message); throw e; });
  if (!V.voiceReady) { tb('#tbVoice', 'LOADING', 'warn'); }
  try {
    await Promise.all(tasks);           // hearing first, then voice (keeps downloads tidy)
    if (!V.voiceReady) await voiceTask();
    store.set('voiceDone', true);
    if (fromSetup) { $('#voiceProg i').style.width = '100%'; $('#voiceTxt').textContent = 'Hearing and voice are ready.'; stepState('#stVoice', 'ok'); }
  } catch (e) {
    if (fromSetup) $('#voiceTxt').textContent = 'Download failed: ' + e.message + '. Check your internet connection and try again.';
  }
}
const VOICE_NOTES = { af_heart:'warm, natural', af_bella:'bright, upbeat', af_nicole:'soft, close', af_sky:'light, airy', af_nova:'clear', af_sarah:'friendly', af_alloy:'even', af_aoede:'gentle', af_jessica:'casual', af_kore:'calm', af_river:'relaxed',
  bf_emma:'calm', bf_isabella:'smooth', bf_alice:'crisp', bf_lily:'gentle', bm_george:'the original voice', bm_lewis:'warm', bm_daniel:'steady', bm_fable:'storyteller', am_michael:'friendly', am_adam:'deep', am_eric:'clear', am_liam:'young', am_onyx:'very deep', am_echo:'soft', am_puck:'playful', am_fenrir:'bold', am_santa:'jolly' };
// Built-in "anime girl" style: a bright young American voice with a lighter one mixed in, pitched up.
// Runs on the built-in voice engine on this PC; it isn't a copy of any real singer or character.
const ANIME_PRESET = { voice: 'af_bella', mixVoice: '', mixAmt: 0, kpitch: 1.75, rate: 1.04, vfx: 0.9 };
const isAnime = () => !S.ttsEngine && S.voice === ANIME_PRESET.voice && !S.mixVoice && S.vfx > 0;
// a new voice: if she's talking, she switches mid-sentence; if not, she says a short line in it
const testLine = () => `${greeting()}! All systems are online. What are we doing today?`;
// render the test line ahead of time, so pressing TEST VOICE plays at once
function prepTest(){ if (V && V.voiceReady && !S.ttsEngine) V.prepare(V.splitSentences(renameText(testLine())), voiceOpts()); }
function voiceChanged(){
  pushLive();
  if (V && V.speaking && !S.ttsEngine) V.revoice(voiceOpts());
  else { stopVoice(); speak('Hi! Ready when you are. What are we doing today?').then(prepTest); }
}
function useAnimeVoice(){
  const was = S.ttsEngine; Object.assign(S, ANIME_PRESET, { ttsEngine: '' });
  ['voice', 'mixVoice', 'mixAmt', 'kpitch', 'rate', 'ttsEngine', 'vfx'].forEach(k => store.set(k, S[k]));
  if ($('#vfx')) $('#vfx').value = S.vfx;
  if (was === 'custom') J.tts.stop();
  if ($('#rate')) { $('#rate').value = S.rate; $('#rateV').textContent = (+S.rate).toFixed(2); }
}
// 1.28: switch to the anime voice once (the custom voice server stopped answering, which left her silent)
if (!store.get('animeVoice1', false)) { store.set('animeVoice1', true); useAnimeVoice(); }
// 1.30: the rebuilt Vocaloid voice, no voice mix (only if she's still on the anime voice)
store.set('animeVoice2', true);
if (!store.get('animeVoice3', false)) { store.set('animeVoice3', true); if (S.voice === 'af_bella' && !S.ttsEngine) useAnimeVoice(); }
let myVoices = [];   // the user's own voices from %APPDATA%\Jarvis\voices
// Japanese anime-style voices from the speech engine, reading English (with a light Japanese accent)
const ANIME_VOICES = [['jp:jf_nezumi', 'Nezumi — small, high, squeaky'], ['jp:jf_tebukuro', 'Tebukuro — sweet, young'], ['jp:jf_alpha', 'Alpha — clear, bright'], ['jp:jf_gongitsune', 'Gongitsune — soft, storybook']];
function voiceLabel(id){
  const an = ANIME_VOICES.find(v => v[0] === id); if (an) return an[1] + ' (Japanese anime voice)';
  const mine = myVoices.find(v => v.id === id); if (mine) return mine.label + ' — your voice';
  const lang = { a:'American', b:'British', e:'Spanish', f:'French', h:'Hindi', i:'Italian', j:'Japanese', p:'Portuguese', z:'Chinese' };
  const nm = (id.split('_')[1] || id); return nm[0].toUpperCase() + nm.slice(1) + ' — ' + (lang[id[0]] || '') + (VOICE_NOTES[id] ? ', ' + VOICE_NOTES[id] : '');
}
function voiceGroups(){
  const all = V && V.voiceReady && V.listVoices(true).length > 12 ? V.listVoices(true).map(v => v.id) : Object.keys(VOICE_NOTES).concat(['af_aoede']);
  const en = [...new Set(all)].filter(id => /^[ab][fm]_/.test(id));      // English voices sound right with English text
  const order = id => (VOICE_NOTES[id] ? 0 : 1);
  const pick = re => en.filter(id => re.test(id)).sort((x, y) => order(x) - order(y) || x.localeCompare(y));
  return [['Anime voices — speak English with a Japanese accent', ANIME_VOICES.map(v => v[0])], ['Your voices', myVoices.map(v => v.id)], ['Female — American', pick(/^af_/)], ['Female — British', pick(/^bf_/)], ['Male — British', pick(/^bm_/)], ['Male — American', pick(/^am_/)]].filter(g => g[1].length);
}
function fillVoiceSelect(){
  const fill = (sel, withNone) => {
    sel.innerHTML = '';
    if (withNone) { const o = document.createElement('option'); o.value = ''; o.textContent = '— nothing (no mix) —'; sel.appendChild(o); }
    for (const [label, ids] of voiceGroups()) { const g = document.createElement('optgroup'); g.label = label; ids.forEach(id => { const o = document.createElement('option'); o.value = id; o.textContent = voiceLabel(id); g.appendChild(o); }); sel.appendChild(g); }
  };
  const sel = $('#voiceSel'); fill(sel, false);
  const ag = document.createElement('optgroup'); ag.label = 'Anime style'; const ao = document.createElement('option'); ao.value = 'preset:anime'; ao.textContent = 'Bella + Vocaloid effect (American voice)'; ag.appendChild(ao); sel.insertBefore(ag, sel.firstChild);
  const jt = document.createElement('option'); jt.value = 'jtalk'; jt.textContent = 'Open JTalk Type-α — Japanese voice reading English (on this PC)'; sel.appendChild(jt);
  const c = document.createElement('option'); c.value = 'custom'; c.textContent = 'Custom trained voice (local server)'; sel.appendChild(c);
  const w = document.createElement('option'); w.value = 'windows'; w.textContent = 'Windows built-in voice (David)'; sel.appendChild(w);
  sel.value = S.ttsEngine === 'custom' || S.ttsEngine === 'jtalk' ? S.ttsEngine : V && V.voiceReady ? (isAnime() ? 'preset:anime' : S.voice) : 'windows';
  const mx = $('#mixSel'); fill(mx, true); mx.value = S.mixVoice || '';
  syncVoiceUi();
}
function syncVoiceUi(){
  pushLive();
  const custom = S.ttsEngine === 'custom';
  const jt = S.ttsEngine === 'jtalk';
  const kok = !!(V && V.voiceReady) && !custom && !jt && $('#voiceSel').value !== 'windows';
  $('#customRow').hidden = !custom;
  $('#jtalkRow').hidden = !jt;
  $('#mixRow').style.opacity = $('#pitchRow').style.opacity = kok ? 1 : .45;
  $('#mixAmt').disabled = !S.mixVoice; $('#mixAmt').value = S.mixAmt;
  $('#mixV').textContent = S.mixVoice && S.mixAmt > 0 ? Math.round(S.mixAmt * 100) + '% ' + ((myVoices.find(v => v.id === S.mixVoice) || {}).label || S.mixVoice.split('_')[1] || '').toUpperCase() : 'OFF';
  $('#vfx').value = S.vfx; $('#vfxV').textContent = S.vfx > 0 ? Math.round(S.vfx * 100) + '%' : 'OFF'; $('#vfxRow').style.opacity = kok ? 1 : .45;
  $('#kpitch').value = S.kpitch; $('#pitchV').textContent = (S.kpitch >= 1 ? '+' : '') + Math.round((S.kpitch - 1) * 100) + '%';
  const mine = myVoices.find(v => v.id === S.voice);
  const nm = (mine ? mine.label : (S.voice.split('_')[1] || S.voice)).toUpperCase();
  if (custom) tb('#tbVoice', V && V.customError ? 'CUSTOM OFFLINE' : 'CUSTOM', V && V.customError ? 'warn' : 'on');
  else if (jt) tb('#tbVoice', V && V.jtalkError ? 'TYPE-α → FALLBACK' : 'TYPE-α', V && V.jtalkError ? 'warn' : 'on');
  else if (V && V.voiceReady) tb('#tbVoice', S.mixVoice && S.mixAmt > 0 ? 'MIX' : nm, 'on');
}
// custom trained voice: the app starts the engine itself (hidden) and reports how it's doing
function showCustom(r){
  if (V) V.customError = r.ok ? '' : (r.error || 'not running');
  $('#customState').textContent = r.ok ? 'RUNNING' : r.starting ? 'STARTING' : 'OFF';
  $('#customDir').textContent = r.dir ? r.dir : 'Voice folder not found yet';
  $('#customDir').title = r.dir || '';
  $('#customTxt').textContent = r.ok ? '' : r.error ? 'Problem: ' + r.error + (r.log ? ' (full details: ' + r.log + ')' : '') : '';
  syncVoiceUi();
}
async function checkCustomVoice(){
  $('#customState').textContent = 'STARTING'; $('#customTxt').textContent = 'Loading the voice…';
  const r = await J.tts.start(S.customUrl).catch(e => ({ ok: false, error: e.message }));
  showCustom(r); if (r.ok) event('custom voice ready'); else event('custom voice: ' + r.error);
  return r.ok;
}

// Open JTalk Type-α: a Japanese voice on this PC; English is written in katakana (sound only, never translated)
// and spoken at speed 1.05. If it isn't set up or fails, she uses the regular voice above for that reply.
const short = p => p ? p.split(/[\\/]/).slice(-2).join('\\') : '';
function showJtalk(r){
  if (V) V.jtalkError = r.ok ? '' : (r.error || 'not set up');
  $('#jtalkState').textContent = r.ok ? 'READY' : !r.voice ? 'VOICE NOT FOUND' : 'PYTHON NOT READY';
  $('#jtalkDir').textContent = r.voice ? short(r.voice) + ' · speed ' + (+r.speed).toFixed(2) + (r.python ? ' · ' + r.python : '') : 'Type-α voice file not found yet';
  $('#jtalkDir').title = [r.voice, r.python].filter(Boolean).join('\n');
  $('#jtalkTxt').textContent = r.ok ? '' : (r.error || '') + ' — until then the regular voice speaks.' + (r.log ? ' (details: ' + r.log + ')' : '');
  syncVoiceUi();
}
async function checkJtalk(force){
  $('#jtalkState').textContent = 'STARTING PYTHON';
  $('#jtalkTxt').textContent = 'Starting pyopenjtalk… the very first time it downloads (a minute or two).';
  J.jtalk.kana(renameText(testLine())).then(k => { $('#jtalkKana').textContent = k; }).catch(() => {});
  const r = await J.jtalk.status(!!force).catch(e => ({ ok: false, error: e.message }));
  showJtalk(r); event(r.ok ? 'Type-α voice ready (' + r.python + ')' : 'Type-α voice: ' + r.error);
  return r.ok;
}

/* ============================================================ scene + orb (shared with the HTML version) */
/*__SCENE_ORB__*/
/* ============================================================ animated scene (layered picture, camera follows the mouse) */
const PSCENE = {
  url: null, layers: [], W: 1, H: 1, scale: 1, tx: 0, ty: 0, cx: 0, cy: 0, last: 0, raf: 0, loaded: '',
  async load(){
    this.url = await J.scene.get();
    const st = $('#sceneState'); if (st) st.textContent = this.url ? 'LOADED' : 'NONE LOADED';
    this.sync();
  },
  async build(){
    if (!this.url || this.loaded === this.url) return;
    this.loaded = this.url;
    const stage = $('#pStage'); stage.innerHTML = ''; this.layers = [];
    let sc; try { sc = await (await fetch(this.url)).json(); } catch { return; }
    this.W = sc.W; this.H = sc.H; stage.style.width = sc.W + 'px'; stage.style.height = sc.H + 'px';
    sc.layers.slice().sort((a, b) => a.z - b.z).forEach((l, i) => {
      const im = new Image(); im.decoding = 'async'; im.alt = ''; im.src = 'app://jarvis/custom/' + encodeURIComponent(l.file);
      Object.assign(im.style, { left: l.x + 'px', top: l.y + 'px', width: l.w + 'px', height: l.h + 'px', zIndex: l.z });
      stage.append(im);
      const single = sc.layers.length === 1;
      this.layers.push({ el: im, d: l.depth, idle: l.bg || single ? 0 : (l.w * l.h > 250000 ? 1.6 : 3 + (i % 3) * 1.4), ph: i * 1.7, sp: .45 + (i % 4) * .12 });
    });
    this.fit();
  },
  fit(){ this.scale = Math.max(innerWidth / this.W, innerHeight / this.H) * (this.layers.length === 1 ? 1.12 : 1.09); },
  sync(){
    const on = S.theme === 'scene' && !!this.url;
    if (S.theme === 'scene') document.body.classList.toggle('theme-neon', !this.url);      // nothing loaded yet: keep a background
    if (on) { this.build(); if (!this.raf) this.raf = requestAnimationFrame(t => this.tick(t)); }
    $('#pScene').style.visibility = on ? 'visible' : 'hidden';
  },
  tick(now){
    this.raf = 0;
    if (S.theme !== 'scene' || !this.url) return;
    this.raf = requestAnimationFrame(t => this.tick(t));
    // pause while hidden, gaming, or the To-Do covers the window; slow down when Jarvis isn't focused
    if (document.hidden || !S.visible || S.gaming || S.alarm || ((S.todoOpen && !todoAnim?.playState?.includes('running')) || (S.logsOpen && !logsAnim?.playState?.includes('running')))) { this.last = now; return; }
    if (!document.hasFocus() && now - this.last < 66) return;
    const dt = Math.min(.05, (now - this.last) / 1000); this.last = now;
    const k = 1 - Math.exp(-dt * 4.2), m = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : S.sceneAmt, t = now / 1000;
    this.cx += (this.tx - this.cx) * k; this.cy += (this.ty - this.cy) * k;
    $('#pStage').style.transform = `translate(-50%,-50%) scale(${this.scale}) rotateY(${this.cx * 1.4 * m}deg) rotateX(${-this.cy * m}deg)`;
    const R = 38;
    for (const L of this.layers) {
      const bob = m ? Math.sin(t * L.sp + L.ph) * L.idle : 0, sway = m ? Math.cos(t * L.sp * .8 + L.ph) * L.idle * .5 : 0;
      L.el.style.transform = `translate3d(${(-this.cx * R * L.d * m + sway).toFixed(2)}px,${(-this.cy * R * .62 * L.d * m + bob).toFixed(2)}px,0)`;
    }
  }
};
addEventListener('pointermove', e => { PSCENE.tx = e.clientX / innerWidth * 2 - 1; PSCENE.ty = e.clientY / innerHeight * 2 - 1; }, { passive: true });
document.addEventListener('pointerleave', () => { PSCENE.tx = PSCENE.ty = 0; });
addEventListener('blur', () => { PSCENE.tx = PSCENE.ty = 0; });
addEventListener('resize', () => PSCENE.fit());
// voice wave (replaces the orb in the scene theme): moves with Jarvis's voice and your mic
const waveCv = document.getElementById('wave');
function drawWave(now){
  const w = waveCv.width = waveCv.clientWidth * devicePixelRatio, h = waveCv.height = waveCv.clientHeight * devicePixelRatio; if (!w) return;
  const x = waveCv.getContext('2d'), t = now / 1000;
  const lv = Math.min(1, Math.max(V ? (V.outLevel || 0) * 1.4 : 0, (S.listening && V ? (V.level || 0) * 2 : 0), S.thinking ? .25 : 0));
  const base = .12 + lv * .88;
  for (const [amp, col, f] of [[.32, 'rgba(236,197,142,.55)', 1.3], [.22, 'rgba(134,214,226,.9)', 2.1]]) {
    x.beginPath();
    for (let i = 0; i <= w; i += 3) { const u = i / w, env = Math.sin(Math.PI * u) ** 2; x.lineTo(i, h / 2 + Math.sin(u * 14 * f + t * 2.4 * f) * env * amp * h * base); }
    x.strokeStyle = col; x.lineWidth = 1.6 * devicePixelRatio; x.stroke();
  }
}

let lastFrame = 0;
function frame(t){
  requestAnimationFrame(frame);
  if (document.hidden || !S.visible || S.alarm || ((S.todoOpen && !todoAnim?.playState?.includes('running')) || (S.logsOpen && !logsAnim?.playState?.includes('running')))) return;
  // fewer frames while the AI is thinking (it shares the graphics card) or when Jarvis isn't the active window
  let fps = Q.fps; if (S.thinking) fps = Math.min(fps, 20); if (!document.hasFocus()) fps = Math.min(fps, 10);
  if (t - lastFrame < 1000 / fps - 2) return;
  lastFrame = t;
  if (S.theme === 'scene') { drawWave(t); return; }
  drawScene(t); drawOrb(t);
}
// note any moment the window stalls, so problems can be traced from the LOG panel
let lastStallLog = 0;
try {
  new PerformanceObserver(list => {
    for (const e of list.getEntries()) {
      if (e.duration < 400 || performance.now() - lastStallLog < 5000) continue;
      lastStallLog = performance.now();
      event(`window stalled ${Math.round(e.duration)} ms (${speaking() ? 'speaking' : S.thinking ? 'thinking' : S.listening ? 'listening' : 'idle'})`);
    }
  }).observe({ type: 'longtask', buffered: false });
} catch {}

/* ============================================================ clock */
function tick(){
  const d = new Date();
  $('#clock').textContent = d.toLocaleTimeString([], { hour12:false });
  $('#date').textContent = d.toLocaleDateString([], { weekday:'short', month:'short', day:'numeric' }).toUpperCase();
  tickTimers();
  if (new Date().getSeconds() % 20 === 0) tickTodoReminders();
}

/* ============================================================ wiring */
function wire(){
  const send = () => { const v = $('#say').value.trim(); if (v) handle(v); };
  $('#mic').onclick = talk; $('#core').onclick = talk; $('#send').onclick = send;
  $('#say').addEventListener('keydown', e => { if (e.key === 'Enter') send(); });
  document.addEventListener('keydown', e => {
    const typing = /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName);
    if (!typing && (e.key === 'm' || e.key === 'M')) { e.preventDefault(); talk(); }
    if (e.key === 'Escape' && S.todoOpen) { closeTodo(); return; }
    if (e.key === 'Escape' && S.logsOpen) { closeLogs(); return; }
    if (e.key === 'Escape') { interrupt(); if (V) V.cancelListen(); S.listening = false; setState(); $('#modal').classList.remove('show'); $('#drawer').classList.remove('show'); }
  });
  J.on('hotkey:talk', () => talk());
  J.on('tray:wake', on => setWake(!!on));
  J.on('pet:off', () => { S.pet = false; store.set('pet', false); $('#petChk').checked = false; J.pet.set({ show: false }); });
  $('#petChk').checked = S.pet; $('#petChk').onchange = e => { S.pet = e.target.checked; store.set('pet', S.pet); J.pet.set({ show: S.pet }); };
  J.pet.set({ theme: S.theme, show: S.pet, state: 'idle' });
  J.custom.get().then(applyCustom);
  $('#customRows').onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    const r = b.dataset.pick ? await J.custom.pick(b.dataset.pick) : await J.custom.clear(b.dataset.clear);
    if (r.ok) { applyCustom(r.urls); event('custom look updated'); if (b.dataset.pick && b.dataset.pick !== 'wallpaper' && !S.pet) { S.pet = true; store.set('pet', true); $('#petChk').checked = true; J.pet.set({ show: true }); } }
    else if (r.error) addMsg('sys', r.error);
  };
  $('#petScale').value = S.petScale; const showPS = () => $('#petScaleV').textContent = Math.round(S.petScale * 100) + '%'; showPS();
  $('#petScale').oninput = e => { S.petScale = +e.target.value; store.set('petScale', S.petScale); showPS(); J.pet.set({ scale: S.petScale }); };
  $('#wallDim').value = S.wallDim; const showWD = () => $('#wallDimV').textContent = Math.round(S.wallDim * 100) + '%'; showWD();
  let wdT = 0; $('#wallDim').oninput = e => { S.wallDim = +e.target.value; store.set('wallDim', S.wallDim); showWD(); clearTimeout(wdT); wdT = setTimeout(buildScene, 120); };
  setInterval(() => { if (petState === 'speaking' || petState === 'listening') J.pet.set({ level: petState === 'speaking' ? (V && V.outLevel || 0) : S.micLv }); }, 90);
  J.on('win:visible', v => { S.visible = v; });
  J.isVisible().then(v => { S.visible = v; });
  $('#screenChk').checked = S.screen; $('#screenChk').onchange = e => { S.screen = e.target.checked; store.set('screen', S.screen); };
  $('#gameChk').checked = S.gameMode; $('#gameChk').onchange = e => { S.gameMode = e.target.checked; store.set('gameMode', S.gameMode); if (!S.gameMode && S.unloaded) { S.unloaded = false; warmUp(); } };
  $('#duck').checked = S.duck; $('#duck').onchange = e => { S.duck = e.target.checked; store.set('duck', S.duck); };
  $('#wakePill').onclick = () => setWake(!S.wake);
  $('#newSess').onclick = () => { interrupt(); S.history = []; S.session = 0; $('#log').innerHTML = ''; renderCounters(); addMsg('sys', 'New session started. Memories are kept.'); };
  $('#stopVoice').onclick = interrupt;

  const openDrawer = tab => {
    $('#drawer').classList.add('show');
    $$('.pane').forEach(p => p.classList.toggle('show', p.id === 'pane-' + tab));
    $$('.tabs [data-pane]').forEach(b => b.classList.toggle('sel', b.dataset.pane === tab));
    if (tab === 'timers') renderTimers(); if (tab === 'memory') renderMem();
    if (tab === 'console') setTimeout(() => $('#termInput').focus(), 300);
  };
  $$('[data-tab]').forEach(b => b.onclick = () => openDrawer(b.dataset.tab));
  $$('[data-pane]').forEach(b => b.onclick = () => openDrawer(b.dataset.pane));
  $$('[data-open="settings"]').forEach(b => b.onclick = () => { $('#modal').classList.add('show'); refreshModels(); });
  $('#closeDrawer').onclick = () => $('#drawer').classList.remove('show');
  $('#termForm').onsubmit = e => { e.preventDefault(); const v = $('#termInput').value.trim(); if (!v) return; $('#termInput').value = ''; if (v === 'cls' || v === 'clear') { $('#term').innerHTML = ''; return; } runPS(v); };
  $$('.protos button').forEach(b => b.onclick = () => b.dataset.say ? handle(b.dataset.say) : runPS(b.dataset.ps));

  $('#tAdd').onclick = () => { const n = parseFloat($('#tMin').value); if (n > 0) { addTimer(n * 60000, $('#tLabel').value.trim(), $('#tLabel').value.trim() ? 'reminder' : 'timer'); $('#tMin').value = $('#tLabel').value = ''; } };
  $('#timerList').onclick = e => { const id = e.target.dataset.id; if (id) { S.timers = S.timers.filter(t => String(t.id) !== id); store.set('timers', S.timers); renderTimers(); } };
  $('#memAdd').onclick = () => { const v = $('#memIn').value.trim(); if (v) { addMemory(v); $('#memIn').value = ''; } };
  $('#memIn').onkeydown = e => { if (e.key === 'Enter') $('#memAdd').click(); };
  $('#memList').onclick = e => { const i = e.target.dataset.i; if (i != null) { S.memories.splice(+i, 1); saveMem(); } };
  $('#todoQuick').onkeydown = e => { if (e.key === 'Enter' && e.target.value.trim()) { const t = todoAdd(e.target.value.trim()); e.target.value = ''; event('To-Do: ' + t.title + ' — ' + todoWhen(t)); } };
  $('#tbTodo').onclick = e => openTodo(e.currentTarget);
  $('#tbLogs').onclick = e => openLogs(e.currentTarget);
  $('#todoOpenBtn').onclick = e => openTodo(e.currentTarget);
  $('#todoGlance').onclick = e => { if (e.target.closest('.ti')) openTodo(e.target.closest('.ti')); };
  $('#remindChk').checked = S.remind; $('#remindChk').onchange = e => { S.remind = e.target.checked; store.set('remind', S.remind); };

  $('#wSet').onclick = () => { const v = $('#wCity').value.trim(); if (v) setCity(v); };
  $('#wCity').onkeydown = e => { if (e.key === 'Enter') $('#wSet').click(); };
  $('#wRef').onclick = loadWeather; $('#wLoc').onclick = locateMe;

  // settings
  $('#closeModal').onclick = () => $('#modal').classList.remove('show');
  $('#modal').onclick = e => { if (e.target.id === 'modal') $('#modal').classList.remove('show'); };
  const showIcon = url => { $('#appIconTh').style.backgroundImage = url ? `url('${url}')` : ''; $('#appIconState').textContent = url ? 'YOUR PICTURE' : 'DEFAULT'; };
  J.appIcon.get().then(showIcon);
  $('#appIconPick').onclick = async () => { const r = await J.appIcon.pick(); if (r && r.ok) { showIcon(r.url); event('app icon changed'); } else if (r && r.error) $('#appIconState').textContent = r.error.toUpperCase(); };
  $('#appIconPet').onclick = async () => { const r = await J.appIcon.fromPet(); if (r && r.ok) { showIcon(r.url); event('app icon set from the pet picture'); } else $('#appIconState').textContent = ((r && r.error) || 'Could not set it').toUpperCase(); };
  $('#appIconClear').onclick = async () => { await J.appIcon.clear(); showIcon(null); };
  $('#aiNameIn').value = aiName();
  $('#aiNameIn').onchange = e => {
    const n = String(e.target.value || '').replace(/[^\p{L}\p{N} '\-]/gu, '').trim().slice(0, 24) || 'Miku';
    store.set('aiName', n); e.target.value = n; buildWake(); applyName(); setState();
    if (S.wake) setWake(true);
    event('assistant name: ' + n);
  };
  $('#nameIn').value = S.name; $('#nameIn').onchange = e => { S.name = e.target.value.trim(); store.set('name', S.name); renderOperator(); };
  $('#modelSel').onchange = async e => { S.model = e.target.value; store.set('model', S.model); S.history = []; await loadModelInfo(); updateBrainChip(); event('brain: ' + S.model); warmUp(); };
  $('#refreshModels').onclick = refreshModels;
  $('#moreModels').onclick = () => { $('#modal').classList.remove('show'); runSetup(true).then(watchSetup); };
  $('#rerunSetup').onclick = $('#moreModels').onclick;
  $('#deep').checked = S.deep; $('#deep').onchange = e => { S.deep = e.target.checked; store.set('deep', S.deep); };
  $('#voiceSel').onchange = e => {
    const v = e.target.value;
    if (v === 'preset:anime') { useAnimeVoice(); fillVoiceSelect(); voiceChanged(); return; }
    if (v === 'custom' || v === 'jtalk' || v === 'windows') stopVoice();
    const was = S.ttsEngine; S.ttsEngine = v === 'custom' || v === 'jtalk' ? v : ''; store.set('ttsEngine', S.ttsEngine);
    if (was === 'custom' && S.ttsEngine !== 'custom') J.tts.stop();
    if (was === 'jtalk' && S.ttsEngine !== 'jtalk') J.jtalk.stop();
    if (S.ttsEngine === 'custom') { syncVoiceUi(); checkCustomVoice(); return; }
    if (S.ttsEngine === 'jtalk') { syncVoiceUi(); checkJtalk(false).then(() => speak('Hi! Ready when you are. What are we doing today?')); return; }
    if (v !== 'windows') { S.voice = v; store.set('voice', S.voice); S.mixVoice = ''; S.mixAmt = 0; store.set('mixVoice', ''); store.set('mixAmt', 0); syncVoiceUi(); voiceChanged(); }
    else { if (V) V.voiceReady = false; tb('#tbVoice', 'WINDOWS', 'warn'); syncVoiceUi(); }
  };
  $('#jtalkPick').onclick = async () => { $('#jtalkState').textContent = 'STARTING PYTHON'; const r = await J.jtalk.pickVoice(); if (r.canceled) return checkJtalk(false); showJtalk(r); };
  $('#jtalkLog').onclick = () => J.jtalk.openLog();
  $('#jtalkCheck').onclick = () => checkJtalk(true);
  $('#jtalkWords').onclick = () => J.jtalk.openWords();
  $('#mixSel').onchange = e => { S.mixVoice = e.target.value; store.set('mixVoice', S.mixVoice); if (S.mixVoice && !S.mixAmt) { S.mixAmt = .4; store.set('mixAmt', S.mixAmt); } syncVoiceUi(); };
  $('#mixAmt').oninput = e => { S.mixAmt = +e.target.value; store.set('mixAmt', S.mixAmt); syncVoiceUi(); };
  $('#vfx').oninput = e => { S.vfx = +e.target.value; store.set('vfx', S.vfx); syncVoiceUi(); };
  $('#kpitch').oninput = e => { S.kpitch = +e.target.value; store.set('kpitch', S.kpitch); syncVoiceUi(); };
  $('#voicePrev').onclick = () => { stopVoice(); speak(pick(['Hello. This is how I sound now.', 'Ready when you are. What are we doing today?', 'All systems online. How do I sound?'])); };
  $('#voiceFolder').onclick = () => J.voices.openFolder();
  $('#customCheck').onclick = async () => { await J.tts.stop(true); checkCustomVoice(); };
  $('#customPick').onclick = async () => { const r = await J.tts.pickDir(S.customUrl); if (r.canceled) return; showCustom(r); if (!r.ok) $('#customTxt').textContent = 'That folder won’t work: ' + r.error + '.'; };
  J.voices.list().then(v => { myVoices = v || []; fillVoiceSelect(); }).catch(() => {});
  $('#voiceReset').onclick = () => { useAnimeVoice(); fillVoiceSelect(); voiceChanged(); };
  $('#rate').value = S.rate; const showR = () => $('#rateV').textContent = (+S.rate).toFixed(2); showR();
  $('#rate').oninput = e => { S.rate = +e.target.value; store.set('rate', S.rate); showR(); pushLive(); };
  $('#testVoice').onclick = e => {
    const b = e.currentTarget; b.blur();
    if (b.dataset.playing) { stopVoice(); return; }                       // second click while she talks = stop
    b.dataset.playing = '1'; b.textContent = '■ STOP TEST';
    stopVoice();
    speak(testLine()).finally(() => { delete b.dataset.playing; b.textContent = 'TEST VOICE'; });
  };
  $('#earSel').value = S.ear; $('#earSel').onchange = e => { S.ear = e.target.value; store.set('ear', S.ear); if (V) { V.hearingReady = false; loadVoiceModels(false); } };
  $('#sens').value = S.sens; const showS = () => $('#sensV').textContent = Math.round(S.sens * 100) + '%'; showS();
  $('#sens').oninput = e => { S.sens = +e.target.value; store.set('sens', S.sens); if (V) { V.sensitivity = S.sens; V.wakeThreshold = 0.75 - 0.45 * S.sens; } showS(); clearTimeout(S.sensT); S.sensT = setTimeout(() => { if (S.wake && !isJarvis()) setWake(true); }, 800); };
  $('#earGpu').checked = S.earGpu; $('#earGpu').onchange = e => { S.earGpu = e.target.checked; store.set('earGpu', S.earGpu); if (V && V.hearingReady) { V.hearingReady = false; loadVoiceModels(false); } event('hearing on ' + (S.earGpu ? 'graphics card' : 'processor')); };
  $('#autoSafe').checked = S.autoSafe; $('#autoSafe').onchange = e => { S.autoSafe = e.target.checked; store.set('autoSafe', S.autoSafe); };
  $('#confirm').checked = S.confirm; $('#confirm').onchange = e => { S.confirm = e.target.checked; store.set('confirm', S.confirm); };
  $('#themeSel').value = S.theme;
  $('#sceneAmt').value = S.sceneAmt; $('#sceneAmtV').textContent = Math.round(S.sceneAmt * 100) + '%';
  $('#sceneAmt').oninput = e => { S.sceneAmt = +e.target.value; store.set('sceneAmt', S.sceneAmt); $('#sceneAmtV').textContent = Math.round(S.sceneAmt * 100) + '%'; };
  $('#scenePick').onclick = async () => {
    const r = await J.scene.pick(); if (!r || r.canceled) return;
    if (!r.ok) { $('#sceneState').textContent = 'COULD NOT LOAD — ' + (r.error || '').toUpperCase(); return; }
    PSCENE.loaded = ''; await PSCENE.load(); $('#sceneState').textContent = 'LOADED · ' + r.layers + ' LAYER' + (r.layers === 1 ? '' : 'S');
    if (S.theme !== 'scene') { S.theme = 'scene'; store.set('theme', 'scene'); $('#themeSel').value = 'scene'; document.body.classList.remove('theme-neon'); applyQuality(); buildScene(); renderCounters(); }
    event('animated scene loaded');
  };
  J.scene.get('todo').then(u => $('#tsceneState').textContent = u ? 'LOADED' : 'NONE LOADED');
  $('#tscenePick').onclick = async () => {
    const r = await J.scene.pick('todo'); if (!r || r.canceled) return;
    if (!r.ok) { $('#tsceneState').textContent = 'COULD NOT LOAD — ' + (r.error || '').toUpperCase(); return; }
    $('#tsceneState').textContent = 'LOADED · ' + r.layers + ' LAYERS'; event('To-Do scene loaded');
    try { $('#todoFrame').contentWindow.location.reload(); } catch {}
  };
  J.scene.get('logs').then(u => $('#lsceneState').textContent = u ? 'LOADED' : 'NONE LOADED');
  $('#lscenePick').onclick = async () => {
    const r = await J.scene.pick('logs'); if (!r || r.canceled) return;
    if (!r.ok) { $('#lsceneState').textContent = 'COULD NOT LOAD — ' + (r.error || '').toUpperCase(); return; }
    $('#lsceneState').textContent = 'LOADED · ' + r.layers + ' LAYERS'; event('Logs scene loaded');
    try { $('#logsFrame').contentWindow.location.reload(); } catch {}
  };
  $('#lsceneClear').onclick = async () => { await J.scene.clear('logs'); $('#lsceneState').textContent = 'NONE LOADED'; try { $('#logsFrame').contentWindow.location.reload(); } catch {} };
  $('#tsceneClear').onclick = async () => { await J.scene.clear('todo'); $('#tsceneState').textContent = 'NONE LOADED'; try { $('#todoFrame').contentWindow.location.reload(); } catch {} };
  $('#sceneClear').onclick = async () => { await J.scene.clear(); PSCENE.url = null; PSCENE.loaded = ''; $('#pStage').innerHTML = ''; $('#sceneState').textContent = 'NONE LOADED'; applyQuality(); };
  $('#themeSel').onchange = e => { S.theme = e.target.value; store.set('theme', S.theme); document.body.classList.remove('theme-neon'); applyQuality(); buildScene(); renderCounters(); J.pet && J.pet.theme(S.theme); event('theme: ' + S.theme); };
  $('#qualSel').value = quality;
  $('#qualSel').onchange = e => { quality = e.target.value; store.set('quality', quality); Q = QUALITY[quality]; applyQuality(); buildScene(); event('visual quality: ' + quality); };
  $('#celsius').checked = S.celsius; $('#celsius').onchange = e => { S.celsius = e.target.checked; store.set('celsius', S.celsius); loadWeather(); };
  $('#login').onchange = e => J.setPrefs({ login: e.target.checked });
  $('#trayChk').onchange = e => J.setPrefs({ tray: e.target.checked });

  // setup wizard
  $('#modelChoices').onclick = e => { const m = e.target.closest('.model'); if (m) { pickTag = m.dataset.tag; $('#customModel').value = ''; renderModelChoices(); } };
  $('#pullBtn').onclick = () => {
    const tag = $('#customModel').value.trim() || pickTag;
    const have = S.models.find(x => x.name === tag || x.name.startsWith(tag + ':') || (tag.includes(':') ? false : x.name.startsWith(tag)));
    if (have) { S.model = have.name; store.set('model', S.model); refreshModels().then(() => { stepState('#stBrain', 'ok'); warmUp(); }); $('#pullTxt').textContent = 'Using ' + have.name + '.'; return; }
    pullModel(tag);
  };
  $('#pullCancel').onclick = () => pulling && J.ollama.pullCancel(pulling);
  $('#getOllama').onclick = () => J.openExternal('https://ollama.com/download/windows');
  $('#recheckOllama').onclick = async () => { $('#stOllamaTxt').textContent = 'Checking…'; await J.ollama.start(); await sleep(2500); runSetup(true); };
  $('#voiceBtn').onclick = () => { $('#voiceBtn').disabled = true; loadVoiceModels(true).finally(() => $('#voiceBtn').disabled = false); };
  $('#setupDone').onclick = () => { $('#setup').classList.remove('show'); greet(); };
}

/* ============================================================ voice module hookup */
function attachVoice(){
  V = window.JarvisVoice; if (!V || V._hooked) return; V._hooked = true;
  V.sensitivity = S.sens;
  V.log = m => event(m);
  V.onLevel = lv => { S.micLv = lv; };
  V.onSynth = st => { const el = $('#voiceStat'); if (el) el.textContent = `Last sentence: ${st.sec.toFixed(1)} s of speech made in ${(st.ms / 1000).toFixed(2)} s (${(st.sec / Math.max(0.05, st.ms / 1000)).toFixed(1)}× faster than real time).`; };
  V.onSpeakingChange = on => { if (on && PERF.cur && PERF.cur.audio == null && PERF.cur.sent != null) PERF.cur.audio = performance.now(); setState(); };
  V.onCustomError = V.onCustomOk = () => syncVoiceUi();
  V.onJtalkError = e => { syncVoiceUi(); event('Type-α voice: ' + e.message + ' — fallback voice used'); };
  V.onJtalkOk = () => syncVoiceUi();
  V.onVadState = st => { if (st === 'recording') $('#state').textContent = 'listening'; else setState(); };
  fillVoiceSelect();
  if (S.ttsEngine === 'custom') checkCustomVoice();
  if (S.ttsEngine === 'jtalk') checkJtalk(false);
  if (store.get('voiceDone', false)) loadVoiceModels(false);   // from cache: quick, offline
  if (!store.get('wake15', false)) { store.set('wake15', true); S.wake = true; store.set('wake', true); }   // 1.6: "Hey Jarvis" on by default
  V.wakeThreshold = 0.75 - 0.45 * S.sens;
  if (S.wake) setWake(true);
  else { tb('#tbEar', 'SETUP', 'warn'); tb('#tbVoice', 'WINDOWS', 'warn'); }
}
window.addEventListener('jarvis-voice-ready', attachVoice);

/* ============================================================ updates */
let updAnnounced = null;
function renderUpdate(st){
  const t = $('#updTxt'), ib = $('#updInstall');
  ib.style.display = st.state === 'ready' ? '' : 'none';
  t.textContent = {
    dev: 'Updates are only checked in the installed app.', idle: aiName() + ' checks for new versions automatically.',
    checking: 'Checking for updates…', latest: 'You have the latest version.',
    downloading: `Downloading version ${st.version || ''}… ${st.percent ? st.percent + '%' : ''}`,
    ready: st.failed ? `Version ${st.version} didn't install last time (you're still on ${st.current || 'the old version'}). RESTART & UPDATE will now show the installer window, so you can see what stops it.` : `Version ${st.version} is ready. Restart to apply it.`, error: 'Update check failed: ' + (st.error || 'unknown error')
  }[st.state] || '';
  if (st.state === 'ready' && updAnnounced !== st.version) {
    updAnnounced = st.version;
    event('update ' + st.version + ' downloaded');
    const box = document.createElement('div');
    box.innerHTML = `${st.notes ? `<div class="cmd" style="color:var(--ink)">${esc(st.notes.slice(0, 600))}</div>` : ''}<div class="acts"><button class="btn">RESTART NOW</button><button class="btn no">LATER</button></div>`;
    const [go, later] = box.querySelectorAll('button');
    go.onclick = () => J.update.install();
    later.onclick = () => { box.querySelector('.acts').innerHTML = '<span class="muted" style="font-size:8.5px;letter-spacing:.2em">INSTALLS NEXT TIME ' + esc(aiName().toUpperCase()) + ' CLOSES</span>'; };
    addMsg('sys', `${aiName()} ${st.version} is ready.`, box);
    if (!S.thinking && !speaking()) speak('Sir, an update is ready. Restart me whenever convenient.');
  }
}
J.on('update:status', renderUpdate);

/* ============================================================ custom look (the user's own pictures) */
const SLOT_LABELS = { idle:'PET', speaking:'PET · TALKING', listening:'PET · LISTENING', thinking:'PET · THINKING', wallpaper:'WALLPAPER' };
function applyCustom(urls){
  S.custom = urls || {};
  $('#customRows').innerHTML = Object.entries(SLOT_LABELS).map(([k, lab]) => `<div class="crow"><span>${lab}</span><div class="th" style="${S.custom[k] ? `background-image:url('${S.custom[k]}')` : ''}"></div><span class="nm">${S.custom[k] ? 'set' : (k === 'idle' ? 'default music-bot' : k === 'wallpaper' ? 'theme background' : 'uses “Pet”')}</span><button class="chipbtn" data-pick="${k}">CHOOSE</button><button class="chipbtn" data-clear="${k}" ${S.custom[k] ? '' : 'disabled'}>CLEAR</button></div>`).join('');
  J.pet.set({ custom: { idle: S.custom.idle, speaking: S.custom.speaking, listening: S.custom.listening, thinking: S.custom.thinking }, scale: S.petScale });
  if (S.custom.wallpaper) { const im = new Image(); im.onload = () => { S.wallImg = im; buildScene(); }; im.src = S.custom.wallpaper; }
  else if (S.wallImg) { S.wallImg = null; buildScene(); }
}

/* ============================================================ start */
let greeted = false;
function greet(){
  if (greeted) return; greeted = true;
  const name = S.name ? ', ' + S.name : ', sir';
  addMsg('sys', `${isJarvis() ? 'J.A.R.V.I.S.' : aiName()} online. Brain: ${S.model || 'none'}. Welcome back, ${userName()}.`);
  const line = S.ollama && S.model ? `${greeting()}${name}. All systems online.` + (S.memories.length ? ` I remember ${S.memories.length} thing${S.memories.length > 1 ? 's' : ''} about you.` : '') : `${greeting()}${name}. My brain isn’t set up yet — Settings will walk you through it.`;
  reply(line);
  if (!S.info.login && !store.get('askedLogin', false)) { store.set('askedLogin', true); addMsg('sys', 'Tip: Settings → “Start ' + aiName() + ' with Windows” keeps me ready at all times. Press Ctrl+Shift+J from any app to talk.'); }
}
async function boot(){
  wire();
  S.info = await J.info();
  if (S.info.platform === 'darwin') document.body.classList.add('mac');
  $('#login').checked = !!S.info.login; $('#trayChk').checked = !!S.info.tray;
  renderOperator(); renderCounters(); renderMem(); renderTimers(); renderRelays(); setState();
  loadTodo(); PSCENE.load(); applyName();
  $('#wakePill').classList.toggle('on', S.wake); $('#wakeTxt').textContent = S.wake ? 'ON' : 'OFF';
  applyQuality(); buildScene();
  let rz = 0; addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { buildScene(); renderCounters(); }, 200); });
  requestAnimationFrame(frame);
  tick(); setInterval(tick, 1000);
  setInterval(() => { if (!document.hidden && S.visible) { drawActivity(); renderRelays(); } }, 1000);
  setInterval(() => { checkGame().catch(() => {}); }, 15000);
  setTimeout(() => { refreshMedia(); refreshApps(); }, 6000);
  setInterval(refreshMedia, 20000); setInterval(refreshApps, 60000);
  pollStats(); setInterval(() => { if (!document.hidden && S.visible) pollStats(); }, 5000); setInterval(() => { if (!document.hidden && S.visible) pollGpu(); }, 8000);
  if (S.city) { $('#wCity').value = S.city.name.split(',')[0]; loadWeather(); }
  loadBtc(); setInterval(loadBtc, 60000); setInterval(loadWeather, 15 * 60000);
  setInterval(async () => { const was = S.ollama; const v = await J.ollama.version(); if (v.ok !== was) { await refreshModels(); event(v.ok ? 'Ollama connected' : 'Ollama disconnected'); if (v.ok) warmUp(); } }, 6000);
  attachVoice();
  J.update.state().then(st => {
    $('#verTxt').textContent = st.current; renderUpdate(st);
    if (st.justUpdated) addMsg('sys', `Updated to version ${st.justUpdated.version}.` + (st.justUpdated.notes ? ' What’s new: ' + st.justUpdated.notes.slice(0, 500) : ''));
  });
  $('#updCheck').onclick = () => J.update.check().then(renderUpdate);
  const showKey = has => { $('#keyState').textContent = has ? 'SAVED ✓' : 'NOT SET'; $('#keyState').style.color = has ? 'var(--ok)' : 'var(--warn)'; };
  J.update.state().then(st => showKey(st.hasKey));
  $('#dataBackup').onclick = async () => {
    mirror.save(); TODO && TODO.tasks && await J.todo.save(TODO.tasks); await sleep(900);
    const r = await J.data.backupNow();
    $('#dataTxt').textContent = r && r.ok ? 'Backed up just now. ' + aiName() + ' keeps the 10 most recent backups.' : 'Could not write the backup. Check that the drive has free space.';
  };
  $('#dataOpen').onclick = () => J.data.openFolder();
  $('#updKeySave').onclick = async () => {
    const k = $('#updKey').value.trim();
    $('#updKeyTxt').textContent = k ? 'Checking the key with GitHub…' : 'Removing key…';
    const r = await J.update.setKey(k);
    $('#updKey').value = '';
    if (r.ok) { showKey(!r.cleared); $('#updKeyTxt').textContent = r.cleared ? 'Key removed.' : 'Key works and is saved. ' + aiName() + ' will use it to check for updates.'; event(r.cleared ? 'update key removed' : 'update key saved'); }
    else $('#updKeyTxt').textContent = r.error;
  };
  $('#updKey').onkeydown = e => { if (e.key === 'Enter') $('#updKeySave').click(); };
  $('#updInstall').onclick = () => J.update.install();
  if ($('#updLog')) $('#updLog').onclick = () => J.update.openLog();

  const lines = ['initialising neural interface ........ OK', 'locating AI engine ................... ', 'loading memory banks ................. ' + S.memories.length + ' ENTRIES', 'calibrating voice synthesis .......... OK', '', 'ALL SYSTEMS READY.'];
  const el = $('#bootText');
  el.textContent += lines[0] + '\n';
  let ok = await refreshModels();
  if (!ok) { await J.ollama.start(); for (let i = 0; i < 6 && !ok; i++) { await sleep(1000); ok = await refreshModels(); } }
  el.textContent += lines[1] + (ok ? 'OK' : 'NOT FOUND') + '\n';
  for (const l of lines.slice(2)) { el.textContent += l + '\n'; await sleep(120); }
  await sleep(250);
  $('#boot').classList.add('hide');
  const needSetup = await runSetup(false);
  if (needSetup) watchSetup(); else { greet(); warmUp(); }
}
boot();
})();
