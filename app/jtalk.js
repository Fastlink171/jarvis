'use strict';
/*
  Open JTalk Type-α voice, Python version: a small Python server (app/jtalk_server.py, using pyopenjtalk) runs in
  the background while the voice is in use and speaks one sentence at a time. English is first rewritten in Japanese
  phonetic spelling (katakana) by kana.js — sound only, never translated. Speed 1.05 by default.

  Python: prefs "jtalkPython" (a python.exe that has pyopenjtalk) if set; otherwise uv runs it with pyopenjtalk-plus
  (Windows builds, dictionary included — fetched once into uv's cache); otherwise "py -3" / "python" from PATH.
  Voice: the Type-α .htsvoice — found under %APPDATA%\Jarvis\openjtalk, Documents, Downloads, Desktop or your user
  folder (a file with "alpha"/"α" in its name), or set by CHOOSE FILE / "jtalkVoice" in prefs.json.
  Everything runs locally; nothing is sent anywhere.
*/
const fs = require('fs'), path = require('path'), os = require('os');
const { spawn } = require('child_process');
const kana = require('./kana');

const DEFAULT_SPEED = 1.05;
const PKG = 'pyopenjtalk-plus==0.4.1.post10';   // the exact engine version of the approved sample
const SKIP = /^(node_modules|\.git|\$recycle\.bin|windows|appdata|programdata|system volume information|site-packages|\..*)$/i;
const isAlpha = f => /type[\s_.-]*(alpha|α|a)(?![a-z])|タイプ\s*α|[_-]alpha|^alpha|α/i.test(path.basename(f, '.htsvoice'));

/* ------------------------------------------------------------------ the Type-α voice file */
function scanVoices(root, depth, found = [], budget = { n: 6000 }) {
  let ents; try { ents = fs.readdirSync(root, { withFileTypes: true }); } catch { return found; }
  for (const e of ents) {
    if (--budget.n < 0) return found;
    const p = path.join(root, e.name);
    if (e.isFile() && /\.htsvoice$/i.test(e.name)) found.push(p);
    else if (e.isDirectory() && depth > 0 && !SKIP.test(e.name)) scanVoices(p, depth - 1, found, budget);
  }
  return found;
}
const isFile = p => { try { return !!p && fs.statSync(p).isFile(); } catch { return false; } };
// roots: [[dir, depth], ...]. Returns { voice, voices, error }
function findVoice(prefs, roots) {
  if (isFile(prefs.jtalkVoice)) return { voice: prefs.jtalkVoice, voices: [prefs.jtalkVoice] };
  const all = [];
  for (const [dir, depth] of roots) {
    const v = scanVoices(dir, depth);
    all.push(...v);
    const a = v.filter(isAlpha).sort((x, y) => x.length - y.length)[0];
    if (a) return { voice: a, voices: all };
  }
  return { voice: '', voices: all, error: 'the Type-α voice file (.htsvoice) was not found' + (all.length ? ` — found ${[...new Set(all.map(v => path.basename(v)))].slice(0, 4).join(', ')}, but none is Type-α; use CHOOSE FILE to pick it` : ' — use CHOOSE FILE to pick it') };
}

/* ------------------------------------------------------------------ the Python server */
// existing-installation.json next to the voice file (from the approved test) names the Python and packages to reuse
function existingInstall(voice) {
  if (!voice) return null;
  try {
    const j = JSON.parse(fs.readFileSync(path.join(path.dirname(voice), 'existing-installation.json'), 'utf8'));
    return isFile(j.python) ? { python: j.python, deps: j.python_dependencies && fs.existsSync(j.python_dependencies) ? j.python_dependencies : '' } : null;
  } catch { return null; }
}
function runners(prefs, voice) {
  const home = os.homedir(), list = [];
  if (prefs.jtalkPython) list.push({ name: 'Python (' + prefs.jtalkPython + ')', cmd: prefs.jtalkPython, pre: [], deps: prefs.jtalkDeps || '' });
  const ex = existingInstall(voice);
  if (ex && ex.python !== prefs.jtalkPython) list.push({ name: 'existing installation (' + path.basename(path.dirname(path.dirname(ex.python))) + ')', cmd: ex.python, pre: [], deps: ex.deps });
  const uvs = ['uv', path.join(home, '.local', 'bin', 'uv.exe'), path.join(home, '.cargo', 'bin', 'uv.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Links', 'uv.exe'), path.join(home, '.local', 'bin', 'uv')];
  for (const uv of uvs) if (uv === 'uv' || isFile(uv)) list.push({ name: 'uv + ' + PKG, cmd: uv, pre: ['run', '--no-project', '--quiet', '--python', '3.12', '--with', PKG, 'python'] });
  if (process.platform === 'win32') list.push({ name: 'py -3', cmd: 'py', pre: ['-3'] });
  list.push({ name: 'python', cmd: process.platform === 'win32' ? 'python' : 'python3', pre: [] });
  return list;
}

function createServer({ script, log = () => {}, readyTimeoutMs = 300000 }) {
  let proc = null, starting = null, info = null, lastError = '', seq = 0, buf = '';
  const pending = new Map();   // id -> { resolve, reject, timer }
  const failAll = msg => { for (const [, p] of pending) { clearTimeout(p.timer); p.reject(Object.assign(new Error(msg), { code: 'error' })); } pending.clear(); };

  function tryRunner(r) {
    return new Promise(resolve => {
      let p, done = false, errText = '';
      try { p = spawn(r.cmd, [...r.pre, script, ...(r.deps ? ['--deps', r.deps] : [])], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' } }); }
      catch (e) { return resolve({ ok: false, error: r.name + ': ' + e.message }); }
      const finish = res => { if (done) return; done = true; clearTimeout(t); resolve(res); };
      const t = setTimeout(() => { try { p.kill(); } catch {} finish({ ok: false, error: r.name + ': no answer after ' + Math.round(readyTimeoutMs / 1000) + ' s' }); }, readyTimeoutMs);
      p.on('error', e => finish({ ok: false, error: r.name + ': ' + (e.code === 'ENOENT' ? 'not installed' : e.message) }));
      p.stderr.on('data', d => { errText = (errText + d).slice(-2000); });
      p.on('exit', code => finish({ ok: false, error: r.name + ': stopped (code ' + code + ')' + (errText.trim() ? ' — ' + errText.trim().split(/\r?\n/).slice(-1)[0].slice(0, 200) : '') }));
      let first = '';
      const onData = d => {
        first += d; const nl = first.indexOf('\n'); if (nl < 0) return;
        p.stdout.off('data', onData);
        let m = {}; try { m = JSON.parse(first.slice(0, nl)); } catch {}
        if (!m.ready) { try { p.kill(); } catch {} return finish({ ok: false, error: r.name + ': ' + (m.error || 'did not start') }); }
        buf = first.slice(nl + 1);
        finish({ ok: true, proc: p, info: { runner: r.name, python: m.python, pyopenjtalk: m.pyopenjtalk } });
      };
      p.stdout.on('data', onData);
    });
  }
  function attach(p) {
    proc = p;
    p.stdout.on('data', d => {
      buf += d; let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
        let m; try { m = JSON.parse(line); } catch { continue; }
        const w = pending.get(m.id); if (!w) continue;
        pending.delete(m.id); clearTimeout(w.timer);
        m.ok ? w.resolve(m) : w.reject(Object.assign(new Error('pyopenjtalk: ' + m.error), { code: 'error' }));
      }
    });
    p.stderr.on('data', d => { const s = String(d).trim(); if (s && !/onnx|nani/i.test(s)) log('python: ' + s.slice(0, 300)); });
    p.on('exit', code => { if (proc === p) { proc = null; info = null; log('Python voice server stopped (code ' + code + ')'); failAll('the Python voice server stopped'); } });
  }
  function ensure(prefs, voice) {
    if (proc) return Promise.resolve({ ok: true, info });
    if (starting) return starting;
    starting = (async () => {
      const errs = [];
      for (const r of runners(prefs, voice)) {
        log('starting the Python voice server with ' + r.name + (r.name.startsWith('uv') ? ' (the first time, uv downloads ' + PKG + ' — this can take a minute)' : ''));
        const res = await tryRunner(r);
        if (res.ok) { attach(res.proc); info = res.info; lastError = ''; log('ready: ' + res.info.runner + ', Python ' + res.info.python + ', pyopenjtalk ' + res.info.pyopenjtalk); return { ok: true, info }; }
        errs.push(res.error); log(res.error);
      }
      lastError = 'Python with pyopenjtalk not available (' + errs.join('; ') + '). Install uv, or run "pip install ' + PKG + '"';
      return { ok: false, error: lastError };
    })().finally(() => { starting = null; });
    return starting;
  }
  function request(obj, timeoutMs) {
    return new Promise((resolve, reject) => {
      if (!proc) return reject(Object.assign(new Error('the Python voice server is not running'), { code: 'offline' }));
      const id = ++seq;
      const timer = setTimeout(() => { pending.delete(id); reject(Object.assign(new Error('pyopenjtalk took longer than ' + Math.round(timeoutMs / 1000) + ' s'), { code: 'timeout' })); }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      proc.stdin.write(JSON.stringify({ id, ...obj }) + '\n');
    });
  }
  function stop() { const p = proc; proc = null; info = null; failAll('stopped'); if (p) { try { p.stdin.end(); } catch {} setTimeout(() => { try { p.kill(); } catch {} }, 500); } }
  return { ensure, request, stop, state: () => ({ running: !!proc, starting: !!starting, info, error: lastError }) };
}

/* ------------------------------------------------------------------ one sentence */
const cancelled = new Set();
let tmpSeq = 0;
// text: what she says (English and/or Japanese). Resolves { wav: Buffer, kana }.
async function speak(server, prefs, voice, id, text, opts = {}) {
  const kanaText = kana.toKana(text);
  if (!kanaText.replace(/[、。！？\s]/g, '')) throw Object.assign(new Error('nothing to say'), { code: 'empty' });
  if (!voice) throw Object.assign(new Error('Type-α voice file not set'), { code: 'missing' });
  const st = await server.ensure(prefs, voice);
  if (!st.ok) throw Object.assign(new Error(st.error), { code: 'missing' });
  if (id != null && cancelled.delete(id)) throw Object.assign(new Error('cancelled'), { code: 'cancelled' });
  const out = path.join(os.tmpdir(), `miku-jtalk-${process.pid}-${++tmpSeq}.wav`);
  try {
    await server.request({ text: kanaText, voice, speed: Math.max(0.5, Math.min(2, +opts.speed || DEFAULT_SPEED)), out }, Math.max(5000, +opts.timeoutMs || 30000));
    if (id != null && cancelled.delete(id)) throw Object.assign(new Error('cancelled'), { code: 'cancelled' });
    const wav = fs.readFileSync(out);
    if (wav.length < 44 || wav.toString('ascii', 0, 4) !== 'RIFF') throw Object.assign(new Error('pyopenjtalk made no audio'), { code: 'error' });
    return { wav, kana: kanaText };
  } finally { fs.rm(out, { force: true }, () => {}); }
}
function abort(id) { if (id != null) { cancelled.add(id); setTimeout(() => cancelled.delete(id), 60000); } }

module.exports = { DEFAULT_SPEED, PKG, findVoice, createServer, speak, abort, toKana: kana.toKana, setUserWords: kana.setUserWords, isAlpha, runners };
