// Mic, voice activity detection and audio playback run here (cheap). The speech models run in two
// background workers (see voice-worker.js) so the window stays smooth while she listens and talks.

const V = {
  hearingReady: false, hearingModel: null, hearingDevice: null,
  voiceReady: false, voiceDevice: null,
  micOn: false, level: 0, speaking: false, sensitivity: 0.5,
  onLevel: null, onSpeakingChange: null, onVadState: null, log: () => {}
};

/* ------------------------------------------------------------ workers */
function makeWorker(name) {
  const w = new Worker(new URL('./voice-worker.js', location.href).href, { type: 'module', name });
  const calls = new Map(); let seq = 0;
  w.onmessage = ({ data: m }) => {
    if (m.log) { V.log(m.log); return; }
    const c = calls.get(m.id); if (!c) return;
    if (m.progress) { c.onProgress && c.onProgress(m.progress); return; }
    calls.delete(m.id);
    m.error ? c.reject(new Error(m.error)) : c.resolve(m.result);
  };
  w.onerror = e => { V.log(name + ' worker error: ' + (e.message || 'crashed')); for (const c of calls.values()) c.reject(new Error('voice engine crashed')); calls.clear(); };
  return (type, payload = {}, onProgress, transfer) => new Promise((resolve, reject) => {
    const id = ++seq; calls.set(id, { resolve, reject, onProgress });
    w.postMessage({ id, type, ...payload }, transfer || []);
  });
}
const ear = makeWorker('hearing');
const mouth = makeWorker('voice');
const wakeW = makeWorker('wake');

/* ------------------------------------------------------------ "Hey Jarvis" wake word (always-on, tiny, CPU) */
let wakeOn = false, wakeReady = false, wakeCb = null, wakeAcc = new Float32Array(0), wakePending = 0, wakeCooldown = 0;
const recent = [];                                     // last ~0.6 s of mic frames, to catch speech right after the wake word
V.wakeThreshold = 0.5; V.wakeScore = 0;
async function setWakeWord(on, onWake) {
  if (on) {
    if (!wakeReady) { await wakeW('wakeInit'); wakeReady = true; }
    await startMic();
    wakeCb = onWake; wakeOn = true;
  } else { wakeOn = false; wakeCb = null; }
}
function feedWake(f) {
  const n = new Float32Array(wakeAcc.length + f.length); n.set(wakeAcc);
  for (let i = 0; i < f.length; i++) n[wakeAcc.length + i] = Math.round(Math.max(-1, Math.min(1, f[i])) * 32767);
  wakeAcc = n;
  while (wakeAcc.length >= 1280) {
    const chunk = wakeAcc.slice(0, 1280); wakeAcc = wakeAcc.slice(1280);
    if (wakePending > 6) continue;                     // never fall behind real time
    wakePending++;
    wakeW('wakeFeed', { chunk }, null, [chunk.buffer]).then(score => {
      wakePending--; V.wakeScore = score;
      const now = performance.now();
      const talking = V.speaking || now < mutedUntil;
      const selfSay = /jarvis/i.test(V.currentText || '');
      const need = talking ? Math.max(V.wakeThreshold, 0.6) : V.wakeThreshold;
      if (score >= need && wakeOn && now > wakeCooldown && mode !== 'once' && !(talking && selfSay)) {
        wakeCooldown = now + 2500;
        wakeCb && wakeCb(score, talking);
      }
    }).catch(() => { wakePending--; });
  }
}


/* ------------------------------------------------------------ hearing */
async function loadHearing(model = 'whisper-base.en', onProgress, gpu = false) {
  if (V.hearingReady && V.hearingModel === model && V.hearingGpu === gpu) return true;
  V.hearingReady = false; V.hearingGpu = gpu;
  const r = await ear('loadHearing', { model, gpu }, onProgress);
  V.hearingDevice = r.device; V.hearingModel = model; V.hearingReady = true;
  return true;
}
const HALLU = /^\s*(\[[^\]]*\]|\([^)]*\)|thank you\.?|thanks for watching[.!]*|you\.?|bye\.?|\.+|okay\.?|so\.?|uh\.?|um\.?)\s*$/i;
async function transcribe(samples) {
  if (!V.hearingReady) throw new Error('Hearing is not loaded yet.');
  // quiet microphones: bring the speech up to a healthy level so Whisper can read it
  let peak = 0; for (let i = 0; i < samples.length; i++) { const a = Math.abs(samples[i]); if (a > peak) peak = a; }
  if (peak > 0.003 && peak < 0.5) { const g = Math.min(12, 0.7 / peak); for (let i = 0; i < samples.length; i++) samples[i] *= g; }
  const t0 = performance.now();
  const text = await ear('transcribe', { samples }, null, [samples.buffer]);
  V.lastSttMs = Math.round(performance.now() - t0); V.lastSttFresh = true;
  return HALLU.test(text) ? '' : text;
}

/* ------------------------------------------------------------ microphone + VAD */
let ctx = null, stream = null, node = null, srcNode = null;
const FRAME = 512;                          // 32 ms at 16 kHz
let frameBuf = new Float32Array(0);
let noise = 0.004, armed = false, recording = false, recBuf = [], preRoll = [], loud = 0, quiet = 0, armTimer = null;
let mode = 'off';                           // off | once | continuous
let onceResolve = null, onUtter = null, mutedUntil = 0;

async function startMic() {
  if (V.micOn) return;
  stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  ctx = new AudioContext();                 // mic's native rate; resampled to 16 kHz below
  resampleRatio = ctx.sampleRate / 16000; resampleCarry = 0; rsLeft = new Float32Array(0);
  await ctx.audioWorklet.addModule(new URL('./mic-worklet.js', location.href).href);
  srcNode = ctx.createMediaStreamSource(stream);
  node = new AudioWorkletNode(ctx, 'mic-tap');
  node.port.onmessage = e => onSamples(e.data);
  srcNode.connect(node);
  V.micOn = true;
}
function stopMic() {
  mode = 'off'; armed = false; recording = false;
  try { srcNode && srcNode.disconnect(); node && node.disconnect(); } catch {}
  try { stream && stream.getTracks().forEach(t => t.stop()); } catch {}
  try { ctx && ctx.close(); } catch {}
  ctx = stream = node = srcNode = null; V.micOn = false; V.level = 0;
  setVad('off');
}
function setVad(s) { V.vad = s; V.onVadState && V.onVadState(s); }

let resampleRatio = 1, resampleCarry = 0, rsLeft = new Float32Array(0);
function to16k(input) {
  if (Math.abs(resampleRatio - 1) < 1e-6) return input;
  const x = new Float32Array(rsLeft.length + input.length); x.set(rsLeft); x.set(input, rsLeft.length);
  const out = []; let pos = resampleCarry;
  while (pos + resampleRatio <= x.length) {           // average of each output sample's span
    const a = Math.floor(pos), b = Math.floor(pos + resampleRatio);
    let sum = 0; for (let i = a; i < b; i++) sum += x[i];
    out.push(sum / Math.max(1, b - a)); pos += resampleRatio;
  }
  const keep = Math.floor(pos); rsLeft = x.slice(keep); resampleCarry = pos - keep;
  return Float32Array.from(out);
}
function onSamples(raw) {
  const chunk = to16k(raw);
  const merged = new Float32Array(frameBuf.length + chunk.length);
  merged.set(frameBuf); merged.set(chunk, frameBuf.length); frameBuf = merged;
  while (frameBuf.length >= FRAME) { processFrame(frameBuf.slice(0, FRAME)); frameBuf = frameBuf.slice(FRAME); }
}
function processFrame(f) {
  let s = 0; for (let i = 0; i < f.length; i++) s += f[i] * f[i];
  const rms = Math.sqrt(s / f.length);
  V.level = Math.min(1, rms * 18); V.onLevel && V.onLevel(V.level);
  recent.push(f); if (recent.length > 19) recent.shift();
  if (wakeOn) feedWake(f);
  if (V.frameTap) V.frameTap(f);                       // the "Hey <name>" listener hears everything, even while speaking
  const muted = V.speaking || performance.now() < mutedUntil;
  if (!armed || muted) {
    if (!recording) noise = noise * 0.98 + Math.min(rms, 0.03) * 0.02;
    if (muted && recording && mode === 'continuous') { recording = false; recBuf = []; setVad('armed'); }
    return;
  }
  const thr = Math.min(0.035 + (1 - V.sensitivity) * 0.02, Math.max(0.006, noise * (2.2 + (1 - V.sensitivity) * 3)));
  if (!recording) {
    preRoll.push(f); if (preRoll.length > 10) preRoll.shift();
    noise = noise * 0.97 + Math.min(rms, 0.03) * 0.03;
    loud = rms > thr ? loud + 1 : 0;
    if (loud >= 3) { recording = true; recBuf = preRoll.slice(); preRoll = []; quiet = 0; setVad('recording'); clearTimeout(armTimer); }
  } else {
    recBuf.push(f);
    quiet = rms < thr * 0.8 ? quiet + 1 : 0;
    const secs = recBuf.length * FRAME / 16000;
    const endAfter = mode === 'once' ? 34 : 28;           // ~1.1 s / 0.9 s of silence
    if (quiet >= endAfter || secs > 20) finishUtterance();
  }
}
function finishUtterance() {
  recording = false;
  const total = recBuf.reduce((a, b) => a + b.length, 0);
  const audio = new Float32Array(total); let o = 0; for (const b of recBuf) { audio.set(b, o); o += b.length; }
  recBuf = [];
  const wasOnce = mode === 'once';
  if (wasOnce) { endOnce(); setVad('processing'); }
  else setVad('armed');
  if (total < 16000 * 0.35) { if (onceResolve) { onceResolve(''); onceResolve = null; setVad(mode === 'continuous' ? 'armed' : 'off'); } return; }
  const handler = onceResolve; onceResolve = null;
  const afterOnce = () => setVad(mode === 'continuous' ? 'armed' : 'off');
  if (handler) {
    transcribe(audio).then(t => { afterOnce(); handler(t); })
      .catch(e => { V.log('hearing error: ' + e.message); afterOnce(); handler(''); });
    return;
  }
  const cb = onUtter; if (wasOnce || !cb) return;
  // listening for her name: only the first ~3 s of each utterance is transcribed, unless it starts with her name
  // (or she's expecting an answer) — keeps the CPU/GPU quiet while you talk to other people or in games
  const peek = V.wakePeek, PEEK = Math.round(16000 * 3.2);
  if (peek && audio.length > PEEK && !peek.full()) {
    transcribe(audio.slice(0, PEEK)).then(head => {
      if (!head) return;
      if (!peek.match(head)) { peek.miss && peek.miss(head); return; }
      return transcribe(audio).then(full => { if (full) cb(full); });
    }).catch(e => V.log('hearing error: ' + e.message));
  } else transcribe(audio).then(t => { if (t) cb(t); }).catch(e => V.log('hearing error: ' + e.message));
}
// a one-off listen (after the wake word) pauses the always-on listening and resumes it afterwards
let resumeCont = false;
function endOnce() {
  if (resumeCont && onUtter) { mode = 'continuous'; armed = true; } else { mode = 'off'; armed = false; }
  resumeCont = false; recording = false;
}
async function listenOnce(timeoutMs = 7000, seedRecent = false) {
  await startMic();
  if (onceResolve) { onceResolve(''); onceResolve = null; }
  if (mode === 'continuous') resumeCont = true;
  mode = 'once'; armed = true; recording = false; preRoll = seedRecent ? recent.slice(-10) : []; loud = 0; setVad('armed');
  return new Promise(res => {
    onceResolve = res;
    clearTimeout(armTimer);
    armTimer = setTimeout(() => { if (mode === 'once' && !recording) { endOnce(); setVad(mode === 'continuous' ? 'armed' : 'off'); if (onceResolve) { onceResolve(''); onceResolve = null; } } }, timeoutMs);
  });
}
function cancelListen() { clearTimeout(armTimer); recording = false; if (mode === 'once') endOnce(); else armed = mode === 'continuous'; if (onceResolve) { onceResolve(''); onceResolve = null; } setVad(mode === 'continuous' ? 'armed' : 'off'); }
async function setContinuous(on, cb) {
  if (on) { await startMic(); onUtter = cb; mode = 'continuous'; armed = true; setVad('armed'); }
  else { onUtter = null; resumeCont = false; if (mode === 'continuous') { mode = 'off'; armed = false; recording = false; setVad('off'); } }
}

/* ------------------------------------------------------------ voice */
let playCtx = null, playing = null, queue = [], qRunning = false, genId = 0, voiceList = [];
const MALE_VOICES = ['bm_george', 'bm_lewis', 'bm_daniel', 'bm_fable', 'am_michael', 'am_adam', 'am_eric', 'am_liam', 'am_onyx', 'am_echo', 'am_puck', 'am_fenrir'];
async function loadVoice(onProgress) {
  if (V.voiceReady) return true;
  const r = await mouth('loadVoice', {}, onProgress);
  voiceList = r.voices || []; V.voiceDevice = r.device; V.voiceReady = true;
  return true;
}
function listVoices(all) {
  if (!voiceList.length) return MALE_VOICES.map(id => ({ id, name: id }));
  if (all) return voiceList;
  return voiceList.filter(v => /^[ab]m_/.test(v.id) || (/male/i.test(v.gender || '') && !/female/i.test(v.gender || '')));
}
function setSpeaking(on) { if (V.speaking === on) return; V.speaking = on; if (!on) mutedUntil = performance.now() + 400; V.onSpeakingChange && V.onSpeakingChange(on); }

function splitSentences(text) {
  const clean = String(text).replace(/```[\s\S]*?```/g, ' ').replace(/https?:\/\/\S+/g, 'the link').replace(/[*_#`>|]/g, '').replace(/\s+/g, ' ').trim();
  const parts = clean.match(/[^.!?;:。！？]+(?:[.!?;:。！？]+|$)/g) || [clean];
  const out = []; let cur = '';
  for (const p of parts) { if ((cur + p).length < 40) cur += p; else { if (cur) out.push(cur.trim()); cur = p; } }
  if (cur.trim()) out.push(cur.trim());
  // long sentences take long to render: split them at commas so speech starts sooner and flows on
  const fin = [];
  for (const sn of out) {
    if (sn.length <= 110) { fin.push(sn); continue; }
    let c = '';
    for (const piece of sn.split(/(?<=,)\s+|\s+(?=(?:and|but|so|because|which|while|although)\s)/)) { if ((c + ' ' + piece).length > 90 && c.length > 30) { fin.push(c.trim()); c = piece; } else c = c ? c + ' ' + piece : piece; }
    if (c.trim()) fin.push(c.trim());
  }
  const res = fin.filter(s => /[\p{L}\p{N}]/u.test(s));
  // the first piece decides how soon she starts talking: keep it short (a clause, or ~6 words)
  if (res.length && res[0].length > 48) {
    const f = res[0], c = f.search(/,\s/);
    let cut = c >= 12 && c <= 60 ? c + 1 : -1;
    if (cut < 0) { const w = f.split(' '); if (w.length > 9) cut = w.slice(0, 6).join(' ').length; }
    if (cut > 0) res.splice(0, 1, f.slice(0, cut).trim(), f.slice(cut).trim());
  }
  return res;
}

// opts: { engine: 'kokoro'|'custom'|'jtalk'|'windows', voice, speed, winVoice, rate, pitch, customUrl }
function speak(text, opts = {}) {
  const parts = splitSentences(text);
  if (!parts.length) return Promise.resolve();
  return new Promise(resolve => {
    parts.forEach((p, i) => {
      const item = { text: p, opts, done: i === parts.length - 1 ? resolve : null, gen: genId };
      // start rendering right away, while earlier sentences are still playing — no gaps between sentences
      // the custom voice server is down or failed to start: say so (exact error) and stay quiet rather than quietly
      // switching to another voice; other one-off errors (a bad sentence) still fall back for that reply
      if (opts.engine === 'custom') item.audioP = synthCustom(item).catch(e => { customFailed(e); if (noFallback) return SKIP; return V.voiceReady ? synth(item).catch(() => null) : null; });
      // Open JTalk Type-α: if it can't speak (not installed, an error), the reply falls back to the regular voice (Kokoro, else Windows)
      else if (opts.engine === 'jtalk') item.audioP = synthJtalk(item).catch(e => { if (e.code === 'empty') return SKIP; jtalkFailed(e); return V.voiceReady ? synth(item).catch(() => null) : null; });
      else if (opts.engine !== 'windows' && V.voiceReady) item.audioP = synth(item).catch(e => { V.log('voice error: ' + e.message); return null; });
      queue.push(item);
    });
    runQueue();
  });
}
async function runQueue() {
  if (qRunning) return; qRunning = true;
  while (queue.length) {
    const item = queue.shift();
    if (item.gen !== genId) { item.done && item.done(); continue; }
    setSpeaking(true);
    V.currentText = item.text; current = item;
    try {
      if (item.audioP) {
        let audio = await item.audioP, from = 0;
        for (;;) {
          if (audio === SKIP) break;                  // custom voice unavailable: the error is already shown
          if (item.gen !== genId) break;
          if (!audio) { await speakWindows(item.text, item.opts); break; }
          await play(audio, from);
          // the voice was changed while this sentence played: carry on from the same spot in the new voice
          if (item.restart != null && item.gen === genId) { from = item.restart; item.restart = null; audio = await item.audioP; continue; }
          break;
        }
      } else await speakWindows(item.text, item.opts);
    } catch (e) { V.log('voice error: ' + e.message); try { await speakWindows(item.text, item.opts); } catch {} }
    current = null;
    item.done && item.done();
  }
  V.currentText = '';
  qRunning = false; setSpeaking(false);
  // reply finished (nothing more queued for a moment): the next reply tries the custom voice again
  if (jtalkSticky) setTimeout(() => { if (!qRunning && !queue.length) jtalkSticky = false; }, 2500);
  clearTimeout(stickyTimer); if (stickyFallback) stickyTimer = setTimeout(() => { if (!qRunning && !queue.length) stickyFallback = noFallback = false; }, 2500);
}
const synthCache = new Map();
let current = null;
function synth(item) {
  const speed = Math.max(0.5, Math.min(2, +item.opts.speed || 1));
  const blend = item.opts.blend && item.opts.blend.voice && item.opts.blend.amount > 0 ? item.opts.blend : null;
  const voice = item.opts.voice || 'bm_george';
  const key = voice + '|' + speed + '|' + (blend ? blend.voice + ':' + blend.amount : '') + '|' + item.text;
  const hit = synthCache.get(key);
  if (hit) return Promise.resolve({ ...hit, cached: true });
  return mouth('synth', { text: item.text, voice, speed, blend }).then(a => {
    const clip = { samples: a.samples, rate: a.rate, an: a.an, synthSpeed: speed, voice };
    V.lastSynth = { ms: a.ms, msAn: a.msAn, sec: a.samples.length / a.rate, chars: item.text.length, at: Date.now() };
    V.onSynth && V.onSynth(V.lastSynth);
    // keep recent sentences, so tests, previews and repeated phrases are instant
    if (item.text.length <= 160) { synthCache.set(key, clip); if (synthCache.size > 40) synthCache.delete(synthCache.keys().next().value); }
    return clip;
  });
}
// Custom trained voice: a local TTS server reached through the main process (app/tts.js), one sentence at a time and
// in order — it renders a whole sentence before answering. If it fails, the sentence falls back to Kokoro or Windows.
// Once a sentence has fallen back, the rest of that reply stays on the fallback voice too, so one reply never mixes voices.
let customChain = Promise.resolve(), ttsSeq = 0, lastCustomErr = '', lastCustomErrAt = 0, stickyFallback = false, stickyTimer = 0, noFallback = false;
const SKIP = { skip: true };
function synthCustom(item) {
  const p = customChain.then(async () => {
    if (item.gen !== genId) return null;                      // stopped while waiting its turn
    if (stickyFallback) { const e = new Error('rest of this reply uses the fallback voice'); e.code = 'sticky'; throw e; }
    const r = await window.jarvis.tts.speak('t' + (++ttsSeq), item.text, { url: item.opts.customUrl });
    if (!r.ok) { if (r.code === 'cancelled') return null; const e = new Error(r.error); e.code = r.code; throw e; }
    if (item.gen !== genId) return null;
    const w = r.wav, a = await outCtx().decodeAudioData(w.buffer.slice(w.byteOffset, w.byteOffset + w.byteLength));
    if (V.customError) { V.customError = ''; V.onCustomOk && V.onCustomOk(); }
    return { samples: a.getChannelData(0), rate: a.sampleRate, pitch: 1 };
  });
  customChain = p.catch(() => {});
  return p;
}
// Open JTalk Type-α: English is rewritten in katakana (sound only) in the main process (app/kana.js), then spoken
// by open_jtalk.exe at speed 1.05 (app/jtalk.js). One sentence at a time, in order. A failure sends the rest of the
// reply to the fallback voice so one reply never mixes voices; the next reply tries Type-α again.
let jtalkChain = Promise.resolve(), jtSeq = 0, jtalkSticky = false, lastJtErr = '', lastJtErrAt = 0;
function synthJtalk(item) {
  const p = jtalkChain.then(async () => {
    if (item.gen !== genId) return null;
    if (jtalkSticky) { const e = new Error('rest of this reply uses the fallback voice'); e.code = 'sticky'; throw e; }
    const r = await window.jarvis.jtalk.speak('j' + (++jtSeq), item.text);
    if (!r.ok) { if (r.code === 'cancelled') return null; const e = new Error(r.error); e.code = r.code; throw e; }
    if (item.gen !== genId) return null;
    const w = r.wav, a = await hiCtx().decodeAudioData(w.buffer.slice(w.byteOffset, w.byteOffset + w.byteLength));
    V.lastKana = r.kana;
    if (V.jtalkError) { V.jtalkError = ''; V.onJtalkOk && V.onJtalkOk(); }
    return { samples: a.getChannelData(0), rate: a.sampleRate, pitch: 1, hi: true };
  });
  jtalkChain = p.catch(() => {});
  return p;
}
function jtalkFailed(e) {
  if (e.code === 'empty') return;                         // nothing pronounceable in this piece (e.g. only symbols)
  jtalkSticky = true;
  if (e.code === 'sticky') return;
  const now = Date.now(); V.jtalkError = e.message;
  if (e.message !== lastJtErr || now - lastJtErrAt > 30000) { V.log('Type-α voice: ' + e.message + ' — using the fallback voice for this reply'); V.onJtalkError && V.onJtalkError(e); }
  lastJtErr = e.message; lastJtErrAt = now;
}
function customFailed(e) {
  stickyFallback = true; clearTimeout(stickyTimer);
  if (e.code === 'sticky') return;
  noFallback = e.code === 'startfail' || e.code === 'offline' || e.code === 'starting';
  const now = Date.now(); V.customError = e.message;
  if (e.message !== lastCustomErr || now - lastCustomErrAt > 30000) { V.log('custom voice: ' + e.message + (noFallback ? ' — not speaking this reply (see logs\\tts-server.log)' : ' — using the fallback voice for this reply')); V.onCustomError && V.onCustomError(e); }
  lastCustomErr = e.message; lastCustomErrAt = now;
}
function prepare(texts, opts = {}) { return Promise.all(texts.map(text => synth({ text, opts }).catch(() => null))); }
let endCurrent = null;   // finishes whatever is playing right now (used when speech is stopped)
// one audio context at the voice's own rate, plus the live player (app/renderer/voice-worklet.js)
let liveNode = null, liveReady = null, clipSeq = 0, liveEnd = null;
V.live = { speed: 1, pitch: 1, fx: 0 };
function outCtx() { if (!playCtx) { try { playCtx = new AudioContext({ sampleRate: 24000, latencyHint: 'interactive' }); } catch { playCtx = new AudioContext(); } } if (playCtx.state !== 'running') playCtx.resume().catch(() => {}); return playCtx; }
// Type-α renders at 48 kHz: it gets its own full-rate output so it isn't dulled by the 24 kHz one
let hiPlayCtx = null;
function hiCtx() { if (!hiPlayCtx) { try { hiPlayCtx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' }); } catch { hiPlayCtx = new AudioContext(); } } if (hiPlayCtx.state !== 'running') hiPlayCtx.resume().catch(() => {}); return hiPlayCtx; }
function livePlayer() {
  if (liveReady) return liveReady;
  liveReady = (async () => {
    const c = outCtx();
    await c.audioWorklet.addModule(new URL('./voice-worklet.js', location.href).href);
    liveNode = new AudioWorkletNode(c, 'miku-voice', { numberOfInputs: 0, outputChannelCount: [2] });
    liveNode.connect(c.destination);
    liveNode.port.onmessage = ({ data: m }) => {
      if (m.type === 'level') { V.outLevel = Math.min(1, m.v * 6); V.livePos = m.pos; }
      else if (m.type === 'end' && liveEnd && liveEnd.id === m.id) { const f = liveEnd.finish; liveEnd = null; f(); }
    };
    sendLive();
    return liveNode;
  })().catch(e => { V.log('live voice player unavailable, using the basic player: ' + e.message); liveReady = Promise.resolve(null); return null; });
  return liveReady;
}
// her live voice settings: change any of these and you hear it within a few hundredths of a second, mid-sentence
function liveParams() {
  const L = V.live, pitch = Math.max(0.6, Math.min(2.2, +L.pitch || 1)), fx = Math.max(0, Math.min(1, +L.fx || 0));
  // a higher voice is also a "smaller" voice: raise the formants part of the way (Vocaloid's gender factor)
  const formant = Math.max(0.8, Math.min(1.35, Math.pow(pitch, 0.35) * (1 + 0.06 * fx)));
  return { speed: Math.max(0.5, Math.min(2, +L.speed || 1)), pitch, fx, formant };
}
function sendLive() { if (liveNode) liveNode.port.postMessage({ type: 'params', params: liveParams() }); }
function setLive(p) { Object.assign(V.live, p); sendLive(); }
function play(audio, from = 0) {
  if (audio.an) return livePlayer().then(node => node ? playLive(node, audio, from) : playBuffer(audio));
  return playBuffer(audio);
}
function playLive(node, audio, from) {
  return new Promise(res => {
    const id = ++clipSeq;
    let done = false;
    const finish = () => { if (done) return; done = true; clearTimeout(guard); V.outLevel = 0; if (endCurrent === stop) endCurrent = null; if (liveEnd && liveEnd.id === id) liveEnd = null; res(); };
    const stop = () => { node.port.postMessage({ type: 'stop' }); finish(); };
    // safety net: never wait forever, even at the slowest speed
    const guard = setTimeout(finish, audio.samples.length / audio.rate / 0.4 * 1000 + 3000);
    liveEnd = { id, finish }; endCurrent = stop;
    outCtx();
    node.port.postMessage({ type: 'clip', id, samples: audio.samples, an: audio.an, synthSpeed: audio.synthSpeed || 1, startFrac: from });
  });
}
// basic player: the custom voice server's audio, or if the live player can't start
function playBuffer({ samples, rate, pitch, hi }) {
  return new Promise(res => {
    const c = hi ? hiCtx() : outCtx();
    const buf = c.createBuffer(1, samples.length, rate);
    buf.copyToChannel(samples, 0);
    const src = c.createBufferSource(); src.buffer = buf;
    const pr = pitch || (rate === 24000 ? liveParams().pitch : 1); if (pr !== 1) src.playbackRate.value = pr;
    const an = c.createAnalyser(); an.fftSize = 256; const data = new Uint8Array(an.frequencyBinCount);
    src.connect(an); an.connect(c.destination);
    playing = src;
    const iv = setInterval(() => { an.getByteFrequencyData(data); let s = 0; for (const v of data) s += v; V.outLevel = Math.min(1, s / data.length / 60); }, 50);
    let done = false;
    const finish = () => { if (done) return; done = true; clearInterval(iv); clearTimeout(guard); V.outLevel = 0; if (playing === src) playing = null; if (endCurrent === finish) endCurrent = null; res(); };
    const guard = setTimeout(finish, samples.length / rate / pr * 1000 + 2500);
    src.onended = finish; endCurrent = () => { try { src.stop(); } catch {} finish(); };
    src.start();
  });
}
// the voice itself was changed: re-render what's still to come, and switch the sentence she's on right now
function revoice(opts) {
  for (const it of queue) if (it.gen === genId && !/^(custom|jtalk|windows)$/.test(it.opts.engine)) { it.opts = opts; it.audioP = synth(it).catch(() => null); }
  const c = current;
  if (c && c.gen === genId && liveEnd && endCurrent) {
    c.opts = opts; c.restart = V.livePos || 0; c.audioP = synth(c).catch(() => null);
    endCurrent();
  }
}
// load the voice and run it once, so her first real sentence doesn't pay the start-up cost
function prewarm(opts) { if (!V.voiceReady) return Promise.resolve(); livePlayer(); return synth({ text: 'Okay.', opts }).catch(() => {}); }
function speakWindows(text, opts) {
  return new Promise(res => {
    if (!('speechSynthesis' in window)) return res();
    const u = new SpeechSynthesisUtterance(text);
    const vs = speechSynthesis.getVoices();
    const v = vs.find(x => x.name === opts.winVoice) || vs.find(x => /david|mark|george|guy|ryan|james|male/i.test(x.name) && /^en/i.test(x.lang)) || vs.find(x => /^en/i.test(x.lang));
    if (v) u.voice = v;
    u.rate = opts.rate || 1; u.pitch = opts.pitch || 0.9;
    u.onboundary = () => { V.outLevel = 0.6; setTimeout(() => V.outLevel = 0, 120); };
    let done = false;
    const finish = () => { if (done) return; done = true; clearTimeout(guard); if (endCurrent === finish) endCurrent = null; res(); };
    const guard = setTimeout(finish, text.length * 120 + 4000);   // Windows sometimes never reports the end after a cancel
    u.onend = u.onerror = finish; endCurrent = finish;
    speechSynthesis.speak(u);
  });
}
function stopSpeaking() {
  genId++; queue.forEach(q => q.done && q.done()); queue = [];
  try { playing && playing.stop(); } catch {}
  try { speechSynthesis.cancel(); } catch {}
  try { endCurrent && endCurrent(); } catch {}
  try { window.jarvis && window.jarvis.tts && window.jarvis.tts.abort(null); } catch {}
  try { window.jarvis && window.jarvis.jtalk && window.jarvis.jtalk.abort(null); } catch {}
  jtalkSticky = false;
  stickyFallback = noFallback = false; clearTimeout(stickyTimer);
  setSpeaking(false);
}

// self-test of the speech runtime (used by diagnostics)
function selfTest(bytes, device = 'wasm') { return ear('selfTest', { bytes, device }); }
Object.assign(V, { setLive, revoice, prewarm, selfTest, setWakeWord, prepare, loadHearing, transcribe, startMic, stopMic, listenOnce, cancelListen, setContinuous, loadVoice, listVoices, speak, stopSpeaking, splitSentences, MALE_VOICES });
window.JarvisVoice = V;
window.dispatchEvent(new Event('jarvis-voice-ready'));
