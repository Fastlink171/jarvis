// Is this transcript someone calling her by name? ("Hey Miku, pause the music" -> { rest: 'pause the music' })
// Speech recognition often hears a name like "Miku" as a similar-sounding word ("Maku", "Mikko", "Hi Meko",
// "Himeku"). This accepts words with the same sound shape as the name: same consonants in the same order, any
// vowels. Weak look-alikes that are also real words ("make", "Mickey") only count right after "hey"/"hi".
const GREET = /^(?:hey|hi|hay|hei|hej|ok|okay|yo|hello|hiya|a|he|eh)$/i;
const REAL_WORDS = new Set(['mica', 'mika', 'mic', 'mac', 'mack', 'meek', 'mako', 'meeko', 'maki', 'mccool', 'mikko', 'meko', 'miko', 'mecca']);
// other names and words that sound close but mean someone/something else: never a wake-up
const NEVER = new Set(['make', 'makes', 'maker', 'making', 'mickey', 'micky', 'mikey', 'mike', 'mick', 'magic', 'mocha', 'macau', 'nico', 'niko', 'nick', 'nikki', 'nicky', 'nikko', 'monkey', 'milk', 'mark', 'mug']);
// letters -> sound class: m/n, k/c/q/g/x, vowels dropped; doubled letters merged
const CL = { m: 'M', n: 'N', k: 'K', c: 'K', q: 'K', g: 'K', x: 'K', b: 'P', p: 'P', d: 'T', t: 'T', f: 'F', v: 'F', s: 'S', z: 'S', j: 'J', l: 'L', r: 'R' };
function shape(w) {
  w = String(w).toLowerCase().replace(/[^a-z]/g, '').replace(/ck/g, 'k').replace(/(.)\1+/g, '$1');
  let out = '';
  for (const ch of w) { if (/[aeiouyhw]/.test(ch)) continue; const c = CL[ch] || ch.toUpperCase(); if (!out.endsWith(c)) out += c; }
  return out;
}
function makeMatcher(name) {
  const nm = String(name || '').toLowerCase().replace(/[^a-z]/g, '');
  const want = shape(nm);
  const close = w => {
    const c = w.toLowerCase().replace(/[^a-z]/g, '');
    if (!c || Math.abs(c.length - nm.length) > 3) return false;
    if (c === nm) return 'strong';
    if (NEVER.has(c)) return false;
    // trailing l/r/n heard on the end ("McCool", "maker") still has the name's shape at its start
    const s = shape(c), sOk = s === want || (s.length === want.length + 1 && s.startsWith(want) && /[LRM]$/.test(s));
    if (!sOk) return false;
    if (!/[aeiouy]$/.test(c) && !REAL_WORDS.has(c)) return false;         // the name ends in a vowel sound: "me check" is not "Miku"
    // must start like the name (same first letter class) and end in a vowel-ish sound unless it's a known look-alike
    if (shape(c[0]) !== shape(nm[0]) && !(/[aeiou]/.test(c[0]) && /[aeiou]/.test(nm[0]))) return false;
    return REAL_WORDS.has(c) ? 'weak' : 'strong';
  };
  return function match(text) {
    const words = String(text || '').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return null;
    const bare = i => (words[i] || '').replace(/[^a-z']/gi, '');
    for (let start = 0; start <= Math.min(1, words.length - 1); start++) {     // allow one stray word Whisper adds first ("And", "So")
      let i = start, greeted = false;
      if (GREET.test(bare(i))) { greeted = true; i++; }
      for (const take of [1, 2]) {                                             // "Mee koo" split in two
        if (take === 2 && (NEVER.has(bare(i).toLowerCase()) || NEVER.has(bare(i + 1).toLowerCase()) || bare(i).length > 4)) continue;
        const cand = words.slice(i, i + take).join('');
        const k = close(cand);
        if (k === 'strong' || (k === 'weak' && greeted)) return { rest: words.slice(i + take).join(' ').replace(/^[\s,.!?]+/, ''), heard: words.slice(start, i + take).join(' ') };
      }
      // "Himiku", "Heymiku", "Himeku", "Imeku": greeting and name fused into one word
      const f = bare(start).toLowerCase().match(/^(hehe|hey|hei|hi|hay|he|ai|a|i)(.+)$/);
      if (f && close(f[2]) === 'strong') return { rest: words.slice(start + 1).join(' ').replace(/^[\s,.!?]+/, ''), heard: words[start] };
    }
    // "Hi Miku" is often heard as "I make you" / "Hey make you": a greeting, then make + you, at the very start
    const mk = /^(?:hey|hi|hay|he|high)[\s,]+mak(?:e|es)?[\s,]+(?:you|u)\b[\s,.!?]*/i.exec(String(text || '').trim());
    if (mk && /^(miku|meeku|mikoo)$/.test(nm)) return { rest: String(text).trim().slice(mk[0].length), heard: mk[0].trim() };
    if (false) {
    }
    return null;
  };
}
if (typeof module !== 'undefined') module.exports = { makeMatcher, shape };
