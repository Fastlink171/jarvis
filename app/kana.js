'use strict';
/*
  English -> Japanese phonetic spelling (katakana), for the Open JTalk Type-α voice.
  This only changes how the words are WRITTEN so a Japanese voice can pronounce them — it never translates.
  "Hello, all systems are online." -> "ハロー、オール システムズ アー オンライン。" (spaces removed)

  How: each English word is looked up in the CMU pronouncing dictionary (ARPAbet sounds, generated into
  app/jtalk/cmudict.txt by scripts/build.js), then the sounds are written as katakana with the usual
  loanword conventions (long vowels as ー, small ッ before a final stop, ン for N, an extra ウ/オ after a
  lone consonant). Words the dictionary doesn't know (names, slang) are guessed from their spelling.
  Japanese text in the input passes through untouched. Numbers are read out in English first.
*/
const fs = require('fs'), path = require('path');

/* ------------------------------------------------------------------ dictionary */
let DICT = null;
const extra = new Map();          // words added at runtime (tests, user overrides)
function dict() {
  if (DICT) return DICT;
  DICT = new Map();
  for (const f of [path.join(__dirname, 'jtalk', 'cmudict.txt')]) {
    let txt = '';
    try { txt = fs.readFileSync(f, 'utf8'); } catch { continue; }
    for (const line of txt.split('\n')) {
      const t = line.indexOf('\t'); if (t < 1) continue;
      DICT.set(line.slice(0, t), line.slice(t + 1).trim());
    }
  }
  return DICT;
}
function lookup(w) { w = w.toLowerCase(); return extra.get(w) || dict().get(w) || null; }

/* ------------------------------------------------------------------ katakana tables */
const ROW = {             //  a      i      u      e      o
  '':  ['ア', 'イ', 'ウ', 'エ', 'オ'],
  K:   ['カ', 'キ', 'ク', 'ケ', 'コ'], G:  ['ガ', 'ギ', 'グ', 'ゲ', 'ゴ'],
  S:   ['サ', 'シ', 'ス', 'セ', 'ソ'], Z:  ['ザ', 'ジ', 'ズ', 'ゼ', 'ゾ'],
  TH:  ['サ', 'シ', 'ス', 'セ', 'ソ'], DH: ['ザ', 'ジ', 'ズ', 'ゼ', 'ゾ'],
  SH:  ['シャ', 'シ', 'シュ', 'シェ', 'ショ'], ZH: ['ジャ', 'ジ', 'ジュ', 'ジェ', 'ジョ'],
  CH:  ['チャ', 'チ', 'チュ', 'チェ', 'チョ'], JH: ['ジャ', 'ジ', 'ジュ', 'ジェ', 'ジョ'],
  T:   ['タ', 'ティ', 'トゥ', 'テ', 'ト'], D:  ['ダ', 'ディ', 'ドゥ', 'デ', 'ド'],
  N:   ['ナ', 'ニ', 'ヌ', 'ネ', 'ノ'], M:  ['マ', 'ミ', 'ム', 'メ', 'モ'],
  HH:  ['ハ', 'ヒ', 'フ', 'ヘ', 'ホ'], F:  ['ファ', 'フィ', 'フ', 'フェ', 'フォ'],
  // Open JTalk has no "v" sound (ヴ is read as b), so V is written with バ-row directly
  V:   ['バ', 'ビ', 'ブ', 'ベ', 'ボ'], B:  ['バ', 'ビ', 'ブ', 'ベ', 'ボ'], P: ['パ', 'ピ', 'プ', 'ペ', 'ポ'],
  R:   ['ラ', 'リ', 'ル', 'レ', 'ロ'], L:  ['ラ', 'リ', 'ル', 'レ', 'ロ'],
  W:   ['ワ', 'ウィ', 'ウ', 'ウェ', 'ウォ'], Y: ['ヤ', 'イ', 'ユ', 'イェ', 'ヨ']
};
// consonant + Y + vowel: "music" ミュージック, "cute" キュート
const PAL = { K: 'キ', G: 'ギ', N: 'ニ', M: 'ミ', HH: 'ヒ', P: 'ピ', B: 'ビ', R: 'リ', L: 'リ', F: 'フィ', V: 'ビ', T: 'チ', D: 'デ', S: 'シ', Z: 'ジ', TH: 'シ' };
const SMALL_Y = ['ャ', null, 'ュ', 'ェ', 'ョ'];
// a lone consonant (no vowel after it) gets a vowel: T/D -> オ, CH/JH -> イ, SH -> ュ, the rest -> ウ
const CODA = { T: 'ト', D: 'ド', CH: 'チ', JH: 'ジ', SH: 'シュ', ZH: 'ジュ', K: 'ク', G: 'グ', S: 'ス', Z: 'ズ', TH: 'ス', DH: 'ズ', F: 'フ', V: 'ブ', B: 'ブ', P: 'プ', HH: 'フ', M: 'ム', N: 'ン', L: 'ル', R: 'ル', W: 'ウ', Y: 'イ' };
// vowel -> [column, what follows]
const VOW = { AA: [0, ''], AE: [0, ''], AH: [0, ''], AO: [4, ''], AW: [0, 'ウ'], AY: [0, 'イ'], EH: [3, ''], ER: [0, 'ー'], EY: [3, 'イ'], IH: [1, ''], IY: [1, 'ー'], OW: [4, 'ー'], OY: [4, 'イ'], UH: [2, ''], UW: [2, 'ー'] };
const SHORT = new Set(['AA', 'AE', 'AH', 'EH', 'IH', 'UH', 'AO']);
const isV = p => !!p && VOW[p.p] !== undefined;

const parse = s => s.split(/\s+/).filter(Boolean).map(x => { const m = /^([A-Z]+)([012])?$/.exec(x); return m ? { p: m[1], s: m[2] == null ? -1 : +m[2] } : null; }).filter(Boolean);

function vowelTail(v, i, ph) {
  let tail = VOW[v.p][1];
  const last = !ph.slice(i + 1).some(isV);
  // unstressed long vowels in the middle of a word stay short ("city" シティー at the end, "radio" レイディオー)
  if (v.s === 0 && (tail === 'ー') && !last && v.p !== 'ER') tail = '';
  if (v.s === 0 && v.p === 'UW') tail = last ? 'ー' : '';
  return tail;
}

// Japanese loanwords follow the English SPELLING for weak and "o" vowels: system システム (not シスタム),
// stop ストップ, computer コンピューター. When the word's vowel-letter groups line up one-to-one with its
// vowel sounds, each vowel sound learns which letter wrote it.
function vowelLetters(word, ph) {
  if (!word) return null;
  let w = word.toLowerCase().replace(/[^a-z]/g, '');
  if (/[^aeiou]e$/.test(w) && !/[^aeiou]le$/.test(w) && w.length > 3) w = w.slice(0, -1);        // silent final e
  const groups = (w.replace(/^y/, '').match(/[aeiouy]+/g) || []);
  const nv = ph.filter(isV).length;
  return groups.length === nv ? groups.map(g => g[0]) : null;
}
const COL = { a: 0, i: 1, u: 2, e: 3, o: 4, y: 1 };
function vowelCol(v, letter) {
  let col = VOW[v.p][0];
  if (!letter) return col;
  if (v.p === 'AA' && letter === 'o') return 4;                                     // stop ストップ, rock ロック
  if (v.s === 0 && (v.p === 'AH' || v.p === 'IH') && letter !== 'u' && letter !== 'y') return COL[letter];   // system システム
  return col;
}

function arpaToKana(arpa, word) {
  const ph = parse(arpa);
  const letters = vowelLetters(word, ph);
  const vIdx = []; { let k = 0; ph.forEach((p, i) => { if (isV(p)) vIdx[i] = k++; }); }
  const colOf = i => vowelCol(ph[i], letters && letters[vIdx[i]]);
  // stressed AO is long in an open syllable or before L: water ウォーター, all オール, call コール
  const aoLong = i => ph[i].p === 'AO' && ph[i].s >= 1 && (!ph[i + 1] || ph[i + 1].p === 'L' || (isV(ph[i + 2]) && !isV(ph[i + 1])));
  const tailOf = i => vowelTail(ph[i], i, ph) || (aoLong(i) && !(ph[i + 1] && ph[i + 1].p === 'R') ? 'ー' : '');
  let out = '';
  const endsLong = () => /[ーイウ]$/.test(out);
  for (let i = 0; i < ph.length; i++) {
    const c = ph[i], n = ph[i + 1], n2 = ph[i + 2];
    if (isV(c)) { out += ROW[''][colOf(i)] + tailOf(i); continue; }
    const C = c.p;
    // consonant + Y + vowel -> palatal (キュ, ミュ…)
    if (n && n.p === 'Y' && isV(n2) && PAL[C] && VOW[n2.p][0] !== 1) {
      const col = VOW[n2.p][0], sm = SMALL_Y[col] || 'ュ';
      out += PAL[C] + sm + tailOf(i + 2); i += 2; continue;
    }
    if (isV(n)) {
      let col = colOf(i + 1), k = (ROW[C] || ROW[''])[col];
      if ((C === 'K' || C === 'G') && n.p === 'AE' && n.s === 1) k = C === 'K' ? 'キャ' : 'ギャ';   // cat キャット, gas ギャス
      if (C === 'Y' && n.p === 'UW') k = 'ユ';
      if (C === 'W' && n.p === 'UH') k = 'ウ';
      if (C === 'S' && (n.p === 'IH' || n.p === 'IY')) k = 'シ';
      out += k + tailOf(i + 1); i++; continue;
    }
    // no vowel after it
    const prev = ph[i - 1];
    const wordEnd = !n || (!n2 && (n.p === 'S' || n.p === 'Z'));
    if (C === 'R') { if (prev && isV(prev) && !endsLong()) out += 'ー'; else if (!prev || !isV(prev)) out += 'ル'; continue; }
    if (C === 'NG') { out += 'ン'; if (!n) out += 'グ'; else if (isV(n)) { out += ROW.G[colOf(i + 1)] + tailOf(i + 1); i++; } continue; }
    if (C === 'M' && n && (n.p === 'P' || n.p === 'B' || n.p === 'M')) { out += 'ン'; continue; }
    if (C === 'N') { out += 'ン'; continue; }
    if (C === 'T' && n && n.p === 'S' && !n2) {                       // cats キャッツ
      if (prev && SHORT.has(prev.p) && prev.s === 1) out += 'ッ';
      out += 'ツ'; i++; continue;
    }
    // small ッ after a short stressed vowel before a final stop: stop ストップ, bed ベッド, push プッシュ
    if (wordEnd && prev && C === 'K' && prev.p === 'IH' && !/ー$/.test(out)) { out += 'ック'; continue; }   // music ミュージック
    if (wordEnd && prev && SHORT.has(prev.p) && prev.s >= 1 && /^(P|T|K|CH|D|G|SH|JH)$/.test(C) && !/ー$/.test(out)) out += 'ッ';
    out += CODA[C] || 'ウ';
  }
  return out;
}

/* ------------------------------------------------------------------ guessing a word's sounds from its spelling */
const G2P = [
  ['tion', 'SH AH0 N'], ['sion', 'ZH AH0 N'], ['ture', 'CH ER0'], ['ough', 'AO1'], ['augh', 'AO1'], ['igh', 'AY1'],
  ['eigh', 'EY1'], ['tch', 'CH'], ['sch', 'SH'], ['ch', 'CH'], ['sh', 'SH'], ['th', 'TH'], ['ph', 'F'], ['wh', 'W'], ['ck', 'K'],
  ['ng', 'NG'], ['qu', 'K W'], ['kn', 'N'], ['wr', 'R'], ['gh', ''], ['ee', 'IY1'], ['ea', 'IY1'], ['oo', 'UW1'], ['ou', 'AW1'], ['ow', 'OW1'],
  ['ai', 'EY1'], ['ay', 'EY1'], ['ei', 'EY1'], ['ey', 'EY1'], ['oi', 'OY1'], ['oy', 'OY1'], ['au', 'AO1'], ['aw', 'AO1'], ['ie', 'IY1'],
  ['ue', 'UW1'], ['ui', 'UW1'], ['oa', 'OW1'], ['ar', 'AA1 R'], ['er', 'ER0'], ['ir', 'ER1'], ['ur', 'ER1'], ['or', 'AO1 R'],
  ['a', 'AE1'], ['e', 'EH1'], ['i', 'IH1'], ['o', 'AA1'], ['u', 'AH1'], ['b', 'B'], ['c', 'K'], ['d', 'D'], ['f', 'F'], ['g', 'G'], ['h', 'HH'],
  ['j', 'JH'], ['k', 'K'], ['l', 'L'], ['m', 'M'], ['n', 'N'], ['p', 'P'], ['q', 'K'], ['r', 'R'], ['s', 'S'], ['t', 'T'], ['v', 'V'], ['w', 'W'],
  ['x', 'K S'], ['y', 'Y'], ['z', 'Z']
];
const MAGIC = { a: 'EY1', i: 'AY1', o: 'OW1', u: 'UW1', e: 'IY1' };
function guess(word) {
  let w = word.toLowerCase().replace(/[^a-z]/g, '');
  const out = [];
  // silent final e makes the vowel before it long: "make", "time", "home"
  const magic = /^(.*?)([aeiou])([b-df-hj-np-tv-z])e$/.exec(w);
  let magicAt = -1;
  if (magic && w.length > 3) { magicAt = magic[1].length; w = w.slice(0, -1); }
  for (let i = 0; i < w.length;) {
    if (i === magicAt) { out.push(MAGIC[w[i]]); i++; continue; }
    if (w[i] === 'c' && /[eiy]/.test(w[i + 1] || '')) { out.push('S'); i++; continue; }
    if (w[i] === 'g' && /[ei]/.test(w[i + 1] || '') && i > 0) { out.push('JH'); i++; continue; }
    if (w[i] === 'y') { out.push(i === 0 ? 'Y' : i === w.length - 1 ? 'IY0' : 'IH1'); i++; continue; }
    if (w[i] === 'e' && i === w.length - 1 && i > 1) { i++; continue; }                        // silent final e
    if (w[i] === w[i + 1] && !/[aeiou]/.test(w[i])) { i++; continue; }                          // double consonant
    const r = G2P.find(([g]) => w.startsWith(g, i));
    if (r) { if (r[1]) out.push(r[1]); i += r[0].length; } else i++;
  }
  return out.join(' ');
}

/* ------------------------------------------------------------------ letters, numbers */
const LETTER = { a: 'エー', b: 'ビー', c: 'シー', d: 'ディー', e: 'イー', f: 'エフ', g: 'ジー', h: 'エイチ', i: 'アイ', j: 'ジェー', k: 'ケー', l: 'エル', m: 'エム',
  n: 'エヌ', o: 'オー', p: 'ピー', q: 'キュー', r: 'アール', s: 'エス', t: 'ティー', u: 'ユー', v: 'ブイ', w: 'ダブリュー', x: 'エックス', y: 'ワイ', z: 'ゼット' };
const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
function numWords(n) {
  n = Math.floor(n);
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + ONES[n % 10] : '');
  if (n < 1000) return ONES[Math.floor(n / 100)] + ' hundred' + (n % 100 ? ' ' + numWords(n % 100) : '');
  for (const [v, nm] of [[1e12, 'trillion'], [1e9, 'billion'], [1e6, 'million'], [1e3, 'thousand']]) {
    if (n >= v) return numWords(n / v) + ' ' + nm + (n % v ? ' ' + numWords(n % v) : '');
  }
  return String(n);
}
const ORD = { one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth' };
function ordinal(n) {
  const w = numWords(n).split(' '), last = w.pop();
  return [...w, ORD[last] || (last.endsWith('y') ? last.slice(0, -1) + 'ieth' : last + 'th')].join(' ');
}
function spellNumber(tok) {
  const t = tok.replace(/,/g, '');
  let m;
  if ((m = /^(\d{1,2}):(\d{2})$/.exec(t))) { const mm = +m[2]; return numWords(+m[1]) + (mm === 0 ? " o'clock" : mm < 10 ? ' oh ' + ONES[mm] : ' ' + numWords(mm)); }
  if ((m = /^(\d+)(st|nd|rd|th)$/i.exec(t))) return ordinal(+m[1]);
  if ((m = /^(\d+)\.(\d+)$/.exec(t))) return numWords(+m[1]) + ' point ' + m[2].split('').map(d => ONES[+d]).join(' ');
  if (/^\d+$/.test(t)) {
    if (t.length > 15) return t.split('').map(d => ONES[+d]).join(' ');
    const n = +t;
    if (t.length === 4 && n >= 1100 && n < 2000 && n % 100) return numWords(Math.floor(n / 100)) + ' ' + (n % 100 < 10 ? 'oh ' + ONES[n % 100] : numWords(n % 100));  // years: 1995
    return numWords(n);
  }
  return t.split('').map(d => /\d/.test(d) ? ONES[+d] : '').join(' ');
}

/* ------------------------------------------------------------------ words */
// words written directly in katakana: the usual spellings of common loanwords and names, plus the user's own
// fixes from %APPDATA%\Jarvis\jtalk-words.json ({"word": "カタカナ"}), which win over everything
const BUILTIN = { ok: 'オーケー', okay: 'オーケー', hello: 'ハロー', hi: 'ハイ', miku: 'ミク', youtube: 'ユーチューブ', roblox: 'ロブロックス',
  windows: 'ウィンドウズ', chrome: 'クローム', google: 'グーグル', discord: 'ディスコード', jarvis: 'ジャービス', anime: 'アニメ',
  minute: 'ミニット', minutes: 'ミニッツ', today: 'トゥデイ', tomorrow: 'トゥモロー', character: 'キャラクター', characters: 'キャラクターズ',
  studio: 'スタジオ', video: 'ビデオ', radio: 'レイディオ', email: 'イーメール', github: 'ギットハブ', wifi: 'ワイファイ', the: 'ザ', a: 'ア', i: 'アイ',
  // short function words stay short, as in the approved sample ("nice to meet you" ナイス トゥ ミーチュー)
  to: 'トゥ', do: 'ドゥ', you: 'ユー', "i'm": 'アイム', "it's": 'イッツ', would: 'ウッド', could: 'クッド', should: 'シュッド' };
let userWords = {};
function setUserWords(obj) { userWords = {}; for (const [w, k] of Object.entries(obj || {})) if (typeof k === 'string' && k.trim()) userWords[w.toLowerCase()] = k.trim(); cache.clear(); }
const cache = new Map();
function wordToKana(word, shouting) {
  const key = (shouting ? '!' : '') + word;
  if (cache.has(key)) return cache.get(key);
  let k;
  const bare = word.replace(/^'+|'+$/g, '');
  const low = bare.toLowerCase();
  if (userWords[low]) return userWords[low];
  if (BUILTIN[low] && !(/^[A-Z]{2,5}$/.test(bare) && !shouting && low !== 'ok')) return BUILTIN[low];
  // ACRONYMS (2-5 capitals in normal text) are spelled out: "USB" ユーエスビー, "AI" エーアイ
  if (!shouting && /^[A-Z]{2,5}s?$/.test(bare) && !/^(I|OK)$/.test(bare)) {
    const s = bare.endsWith('s') && bare.length > 2 ? bare.slice(0, -1) : bare;
    k = s.toLowerCase().split('').map(ch => LETTER[ch]).join('') + (s !== bare ? 'ズ' : '');
  } else if (bare.length === 1 && /[b-hj-z]/i.test(bare)) {
    k = LETTER[bare.toLowerCase()];                                       // a single letter: "plan B"
  } else {
    let arpa = lookup(bare);
    if (!arpa && /'s$/i.test(bare)) { const a = lookup(bare.slice(0, -2)); if (a) arpa = a + (/[SZ]H?$|CH$|JH$/.test(a) ? ' IH0 Z' : /[PTKF]$|TH$/.test(a) ? ' S' : ' Z'); }
    if (!arpa && /s$/i.test(bare)) { const a = lookup(bare.slice(0, -1)); if (a) arpa = a + (/[PTKF]$|TH$/.test(a) ? ' S' : ' Z'); }
    if (!arpa && bare.includes('-')) { k = bare.split('-').filter(Boolean).map(p => wordToKana(p, shouting)).join(''); }
    else k = arpaToKana(arpa || guess(bare), arpa ? bare.replace(/'s?$/i, '') : bare);
  }
  if (cache.size > 5000) cache.clear();
  cache.set(key, k);
  return k;
}

/* ------------------------------------------------------------------ whole text */
const JP = /[぀-ヿ㐀-鿿豈-﫿ｦ-ﾟ　-〿]/;
const PUNCT = { ',': '、', '.': '。', '!': '！', '?': '？', ';': '、', ':': '、', '…': '。', '—': '、', '–': '、', '(': '、', ')': '、' };
const SYMBOL = { '%': ' percent', '&': ' and ', '+': ' plus ', '=': ' equals ', '@': ' at ', '#': ' number ', '°': ' degrees', '/': ' slash ' };

function toKana(text) {
  let s = String(text || '');
  s = s.replace(/https?:\/\/\S+/g, ' link ');
  s = s.replace(/[’‘]/g, "'").replace(/[“”"]/g, ' ');
  s = s.replace(/\$(\d[\d,]*(?:\.\d+)?)/g, (m, n) => n + (n === '1' ? ' dollar' : ' dollars'));
  s = s.replace(/(\d)\s*°\s*([CF])\b/g, (m, d, u) => d + (u === 'C' ? ' degrees celsius' : ' degrees fahrenheit'));
  s = s.replace(/(\d)([a-z]{1,2})\b/gi, (m, d, u) => /^(st|nd|rd|th)$/i.test(u) ? m : d + ' ' + ({ km: 'kilometers', kg: 'kilograms', ms: 'milliseconds', mb: 'megabytes', gb: 'gigabytes', s: 'seconds', m: 'minutes', h: 'hours', am: 'A M', pm: 'P M' }[u.toLowerCase()] || u));
  s = s.replace(/[%&+=@#°]|(?<=\w)\/(?=\w)/g, ch => SYMBOL[ch] || ' ');
  // letters with accents -> plain (café -> cafe)
  s = s.normalize('NFKD').replace(/[̀-ͯ]/g, '').normalize('NFC');
  const latinLetters = (s.match(/[A-Za-z]/g) || []).length;
  const shouting = latinLetters > 8 && !/[a-z]/.test(s);                // the whole line in capitals: read it, don't spell it
  const tokens = s.match(/\d[\d,]*(?::\d{2}|\.\d+|st|nd|rd|th)?|[A-Za-z][A-Za-z'-]*|[぀-ヿ㐀-鿿豈-﫿ｦ-ﾟ　-〿！-～]+|[,.!?;:…—–()]|\s+|./gu) || [];
  // 1. words and punctuation
  const seg = [];
  for (const t of tokens) {
    if (/^\s+$/.test(t)) continue;
    if (JP.test(t)) { seg.push({ k: t, jp: true }); continue; }
    if (/^\d/.test(t)) { for (const w of spellNumber(t).split(/\s+/).filter(Boolean)) seg.push({ k: wordToKana(w, false), en: w }); continue; }
    if (/^[A-Za-z]/.test(t)) { seg.push({ k: wordToKana(t, shouting), en: t.toLowerCase() }); continue; }
    if (PUNCT[t]) seg.push({ p: PUNCT[t] });
  }
  // 2. linked speech across words, like the approved sample: meet you ミーチュー, would you ウッジュー, what would ワッ ウッド
  const YOU = /^(you|your|you're|yours|yourself|you'll|you've|you'd)$/;
  for (let i = 0; i + 1 < seg.length; i++) {
    const a = seg[i], b = seg[i + 1];
    if (!a.en || !b.en || a.k.length < 2) continue;
    if (YOU.test(b.en) && /^ユ/.test(b.k)) {
      if (/ト$/.test(a.k)) { a.k = a.k.slice(0, -1); b.k = 'チュ' + b.k.slice(1); b.join = true; continue; }
      if (/ド$/.test(a.k)) { a.k = a.k.slice(0, -1); b.k = 'ジュ' + b.k.slice(1); b.join = true; continue; }
    }
    // a final "t" after a short vowel is barely said before a consonant: what would ワッ ウッド, get the ゲッ ザ
    if (/ット$/.test(a.k) && /^[b-df-hj-np-tv-z]/.test(b.en) && !YOU.test(b.en)) a.k = a.k.slice(0, -1);
  }
  // 3. words separated by spaces (pyopenjtalk reads them as one flowing phrase, no pauses)
  let out = '';
  for (const g of seg) {
    if (g.p) { if (!/[、。！？]$/.test(out) || '！？'.includes(g.p)) out = out.replace(/、$/, '') + g.p; continue; }
    out += (out && !g.join && !/[、。！？]$/.test(out) ? ' ' : '') + g.k;
  }
  return out.replace(/^[、。]+/, '').replace(/、+$/, '。').trim();
}

function addWord(word, arpa) { extra.set(String(word).toLowerCase(), String(arpa)); cache.clear(); }

module.exports = { toKana, wordToKana, arpaToKana, guess, spellNumber, addWord, setUserWords, hasDictionary: () => dict().size > 0 };
