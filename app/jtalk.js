'use strict';
/*
  Open JTalk Type-α voice: runs open_jtalk.exe on this PC, one sentence at a time, and returns the WAV.
  English is first rewritten in Japanese phonetic spelling (katakana) by kana.js — sound only, never translated —
  so the Japanese voice can say it. Japanese text is passed through as is. Speed 1.05 by default.

  What it needs (found automatically, or point it at the folder with CHOOSE FOLDER in Voice settings):
    open_jtalk.exe                     the Open JTalk program
    a dictionary folder                with sys.dic + matrix.bin (open_jtalk_dic_utf_8-1.11 or the Shift-JIS one)
    the Type-α voice                   a .htsvoice file with "alpha"/"α" in its name (any .htsvoice can be set by hand)
  prefs.json overrides: jtalkExe, jtalkDic, jtalkVoice (full paths), jtalkSpeed (default 1.05), jtalkArgs (extra flags).
  Everything runs locally; nothing is sent anywhere.
*/
const fs = require('fs'), path = require('path'), os = require('os');
const { execFile } = require('child_process');
const kana = require('./kana');

const DEFAULT_SPEED = 1.05;
const EXE = process.platform === 'win32' ? 'open_jtalk.exe' : 'open_jtalk';
const SKIP = /^(node_modules|\.git|\$recycle\.bin|windows|appdata|programdata|system volume information|\..*)$/i;
const isAlpha = f => /type[\s_.-]*(alpha|α|a)(?![a-z])|タイプ\s*α|[_-]alpha|^alpha/i.test(path.basename(f, '.htsvoice'));

// walk a folder (a few levels deep, bounded) collecting what Open JTalk needs
function scan(root, depth = 4, found = { exe: [], dic: [], voice: [] }, budget = { n: 4000 }) {
  let ents; try { ents = fs.readdirSync(root, { withFileTypes: true }); } catch { return found; }
  if (ents.some(e => e.isFile() && e.name.toLowerCase() === 'sys.dic') && ents.some(e => e.isFile() && e.name.toLowerCase() === 'matrix.bin')) found.dic.push(root);
  for (const e of ents) {
    if (--budget.n < 0) return found;
    const p = path.join(root, e.name);
    if (e.isFile()) {
      if (e.name.toLowerCase() === EXE) found.exe.push(p);
      else if (/\.htsvoice$/i.test(e.name)) found.voice.push(p);
    } else if (e.isDirectory() && depth > 0 && !SKIP.test(e.name)) scan(p, depth - 1, found, budget);
  }
  return found;
}
const exists = p => { try { return !!p && fs.statSync(p).isFile(); } catch { return false; } };
const dirOk = p => { try { return !!p && fs.statSync(path.join(p, 'sys.dic')).isFile(); } catch { return false; } };
// prefer UTF-8 dictionaries (no conversion needed), then the shortest path (closest to the chosen folder)
const pickDic = list => list.slice().sort((a, b) => (/utf.?8/i.test(b) - /utf.?8/i.test(a)) || a.length - b.length)[0] || '';
const pickVoice = list => list.filter(isAlpha).sort((a, b) => a.length - b.length)[0] || '';

/*
  Resolve the three pieces. Order: prefs overrides -> the chosen folder -> standard places on this PC.
  Returns { ok, exe, dic, voice, voices, error }.
*/
function locate(prefs, roots) {
  const r = { exe: exists(prefs.jtalkExe) ? prefs.jtalkExe : '', dic: dirOk(prefs.jtalkDic) ? prefs.jtalkDic : '', voice: exists(prefs.jtalkVoice) ? prefs.jtalkVoice : '', voices: [] };
  const look = [prefs.jtalkDir, ...roots].filter(Boolean);
  for (const root of look) {
    if (r.exe && r.dic && r.voice) break;
    const f = scan(root, root === prefs.jtalkDir ? 5 : 4);
    if (!r.exe && f.exe.length) r.exe = f.exe.sort((a, b) => a.length - b.length)[0];
    if (!r.dic && f.dic.length) r.dic = pickDic(f.dic);
    if (!r.voice && f.voice.length) r.voice = pickVoice(f.voice);
    r.voices.push(...f.voice);
  }
  const missing = [!r.exe && 'open_jtalk.exe', !r.dic && 'the dictionary folder (sys.dic)', !r.voice && ('the Type-α voice (.htsvoice)' + (r.voices.length ? ` — found ${r.voices.map(v => path.basename(v)).join(', ')} but none is Type-α; set "jtalkVoice" in prefs.json to use one of them` : ''))].filter(Boolean);
  r.ok = !missing.length;
  r.error = r.ok ? '' : 'Open JTalk: could not find ' + missing.join(', ');
  return r;
}

/* ------------------------------------------------------------------ Shift-JIS, for the Shift-JIS dictionary build */
let SJIS = null;
function toShiftJis(str) {
  if (!SJIS) {
    SJIS = new Map(); const dec = new TextDecoder('shift_jis');
    for (let a = 0x81; a <= 0xfc; a++) { if (a > 0x9f && a < 0xe0) continue; for (let b = 0x40; b <= 0xfc; b++) { if (b === 0x7f) continue; const ch = dec.decode(new Uint8Array([a, b])); if (ch.length === 1 && ch !== '�' && !SJIS.has(ch)) SJIS.set(ch, [a, b]); } }
  }
  const out = [];
  for (const ch of str) { const c = ch.codePointAt(0); if (c < 0x80) out.push(c); else { const m = SJIS.get(ch); if (m) out.push(...m); } }
  return Buffer.from(out);
}

/* ------------------------------------------------------------------ synthesis */
const inflight = new Map();   // id -> { child, cancelled }
let tmpSeq = 0;
function friendly(msg, code) { const e = new Error(msg); e.code = code; return e; }

// text: what she says (English and/or Japanese). opts: { speed, timeoutMs }. Resolves { wav: Buffer, kana }.
function speak(id, text, where, opts = {}) {
  const kanaText = kana.toKana(text);
  if (!kanaText.replace(/[、。！？\s]/g, '')) return Promise.reject(friendly('nothing to say', 'empty'));
  if (!where || !where.ok) return Promise.reject(friendly(where ? where.error : 'Open JTalk is not set up', 'missing'));
  const speed = Math.max(0.5, Math.min(2, +opts.speed || DEFAULT_SPEED));
  const timeoutMs = Math.max(3000, Math.min(60000, +opts.timeoutMs || 20000));
  const base = path.join(os.tmpdir(), `miku-jtalk-${process.pid}-${++tmpSeq}`);
  const inFile = base + '.txt', outFile = base + '.wav';
  fs.writeFileSync(inFile, /shift.?jis|sjis/i.test(where.dic) ? toShiftJis(kanaText) : Buffer.from(kanaText, 'utf8'));
  const args = ['-x', where.dic, '-m', where.voice, '-r', String(speed), ...(Array.isArray(opts.args) ? opts.args.map(String) : []), '-ow', outFile, inFile];
  const rec = { child: null, cancelled: false };
  if (id != null) inflight.set(id, rec);
  const clean = () => { for (const f of [inFile, outFile]) fs.rm(f, { force: true }, () => {}); if (id != null && inflight.get(id) === rec) inflight.delete(id); };
  return new Promise((resolve, reject) => {
    rec.child = execFile(where.exe, args, { windowsHide: true, timeout: timeoutMs, cwd: path.dirname(where.exe) }, (err, stdout, stderr) => {
      if (rec.cancelled) { clean(); return reject(friendly('cancelled', 'cancelled')); }
      let wav = null; try { wav = fs.readFileSync(outFile); } catch {}
      clean();
      if (err && err.killed) return reject(friendly(`Open JTalk took longer than ${Math.round(timeoutMs / 1000)} s`, 'timeout'));
      if (!wav || wav.length < 44 || wav.toString('ascii', 0, 4) !== 'RIFF') {
        const why = String(stderr || stdout || (err && err.message) || '').trim().split(/\r?\n/).slice(-2).join(' ').slice(0, 300);
        return reject(friendly('Open JTalk made no audio' + (why ? ': ' + why : ''), 'error'));
      }
      resolve({ wav, kana: kanaText });
    });
  });
}
function abort(id) { const r = inflight.get(id); if (r) { r.cancelled = true; try { r.child && r.child.kill(); } catch {} } }
function abortAll() { for (const id of [...inflight.keys()]) abort(id); }

module.exports = { DEFAULT_SPEED, locate, speak, abort, abortAll, toKana: kana.toKana, setUserWords: kana.setUserWords, isAlpha, scan };
