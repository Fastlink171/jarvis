// Voice analysis for live playback (runs in the voice worker, once per sentence, a few ms per second of audio).
// It finds what the live player (app/renderer/voice-worklet.js) needs to change her pitch, speed and
// Vocaloid style instantly while she talks, without generating the audio again:
//  - f0:    her pitch every 10 ms (0 where there's no pitch: "s", "f", pauses)
//  - marks: one mark per vocal-cord pulse (the grains the player re-spaces to move pitch: TD-PSOLA)
//  - note:  the Vocaloid melody, in semitones from her normal note, per 10 ms (NaN where there's none):
//           each syllable held on one note of a sung (pentatonic) scale, with a short slide into each note,
//           vibrato fading in on long sounds, and a rise at the end of questions

function lowpass(x, rate, hz) { const a = Math.exp(-2 * Math.PI * hz / rate), y = new Float32Array(x.length); let p = 0; for (let i = 0; i < x.length; i++) { p = (1 - a) * x[i] + a * p; y[i] = p; } return y; }

function track(x, rate, hop) {
  // pitch is found on a 4x smaller copy (6 kHz for her 24 kHz voice): plenty for a voice, 16x less work
  const D = 4, lp = lowpass(lowpass(x, rate, 1200), rate, 1200), d = new Float32Array(Math.floor(lp.length / D));
  for (let i = 0; i < d.length; i++) d[i] = lp[i * D];
  const r2 = rate / D, N = Math.round(r2 * 0.032), minL = Math.max(2, Math.floor(r2 / 560)), maxL = Math.ceil(r2 / 80);
  const frames = Math.ceil(x.length / hop), f0 = new Float32Array(frames), en = new Float32Array(frames);
  const corr = (s, L) => { let a = 0, e1 = 0, e2 = 0; for (let i = 0; i < N; i++) { const k = s + i; if (k < 0 || k + L >= d.length) continue; const u = d[k], w = d[k + L]; a += u * w; e1 += u * u; e2 += w * w; } return a / Math.sqrt(e1 * e2 + 1e-12); };
  for (let f = 0; f < frames; f++) {
    let ex = 0; const a0 = Math.max(0, f * hop - hop), a1 = Math.min(x.length, f * hop + hop);
    for (let i = a0; i < a1; i++) ex += x[i] * x[i];
    en[f] = ex / Math.max(1, a1 - a0);
    if (en[f] < 1e-6) continue;
    const s = Math.round(f * hop / D) - (N >> 1);
    let best = 0, bl = 0;
    for (let L = minL; L <= maxL; L++) { const c = corr(s, L); if (c > best) { best = c; bl = L; } }
    if (!bl || best < 0.6) continue;
    // parabolic refinement (the 6 kHz grid is coarse), and prefer the shortest strong period (no octave-low reads)
    for (let m = 2; m <= 3; m++) { const L = Math.round(bl / m); if (L >= minL && corr(s, L) > best * 0.9) bl = L; }
    const cm = corr(s, bl - 1), c0 = corr(s, bl), cp = corr(s, bl + 1), den = cm - 2 * c0 + cp;
    const Lr = bl + (Math.abs(den) > 1e-9 ? Math.max(-.5, Math.min(.5, 0.5 * (cm - cp) / den)) : 0);
    f0[f] = r2 / Lr;
  }
  // octave slips against the local median; lone voiced frames dropped
  const g = f0.slice();
  for (let f = 0; f < frames; f++) {
    if (!f0[f]) continue;
    const v = []; for (let k = f - 6; k <= f + 6; k++) if (f0[k] > 0) v.push(f0[k]); v.sort((p, q) => p - q);
    const m = v[v.length >> 1]; let w = f0[f]; while (w > m * 1.7) w /= 2; while (w < m / 1.7) w *= 2; g[f] = w;
    if (!(f0[f - 1] > 0) && !(f0[f + 1] > 0)) g[f] = 0;
  }
  return { f0: g, en };
}

function pulses(x, rate, f0, hop) {
  const lp = lowpass(x, rate, 1000), out = [];
  let t = -1;
  for (let i = 0; i < x.length;) {
    const f = f0[Math.min(f0.length - 1, Math.floor(i / hop))];
    if (!f) { t = -1; i += hop >> 1; continue; }
    const T = rate / f;
    if (t < 0) { let b = i, bv = -Infinity; for (let k = i; k < Math.min(x.length, i + T); k++) if (lp[k] > bv) { bv = lp[k]; b = k; } t = b; out.push(t, T); i = Math.round(t + T); continue; }
    const want = t + T, lo = Math.max(0, Math.round(want - T * 0.2)), hi = Math.min(x.length - 1, Math.round(want + T * 0.2));
    let b = Math.round(want), bv = -Infinity; for (let k = lo; k <= hi; k++) if (lp[k] > bv) { bv = lp[k]; b = k; }
    if (b >= x.length || b <= t) { i = Math.round(want) + 1; t = -1; continue; }
    t = b; out.push(t, T); i = t + 1;
  }
  return new Float32Array(out);
}

const SCALE = [0, 2, 4, 7, 9, 12];
const snap = s => { const o = Math.floor(s / 12), r = s - o * 12; let best = 0, bd = 99; for (const d of SCALE) { const dd = Math.abs(r - d); if (dd < bd) { bd = dd; best = d; } } return o * 12 + best; };

export function analyze(samples, rate, { question = false } = {}) {
  const hop = Math.round(rate * 0.01), { f0, en } = track(samples, rate, hop), F = f0.length;
  const voiced = []; for (let f = 0; f < F; f++) if (f0[f]) voiced.push(f0[f]);
  voiced.sort((a, b) => a - b);
  const base = voiced.length ? voiced[voiced.length >> 1] : 200;
  const note = new Float32Array(F).fill(NaN);
  if (voiced.length >= 6) {
    // syllables: voiced runs, split again at clear dips in loudness
    const sm = new Float32Array(F); for (let f = 0; f < F; f++) { let s = 0, n = 0; for (let k = f - 2; k <= f + 2; k++) if (k >= 0 && k < F) { s += en[k]; n++; } sm[f] = s / n; }
    const syl = []; let st = -1;
    for (let f = 0; f <= F; f++) {
      const v = f < F && f0[f] > 0;
      if (v && st < 0) st = f;
      if ((!v || f === F) && st >= 0) {
        let a = st;
        for (let k = st + 6; k < f - 6; k++) {
          if (sm[k] < sm[k - 1] && sm[k] <= sm[k + 1]) {
            let pl = 0, pr = 0; for (let j = a; j < k; j++) pl = Math.max(pl, sm[j]); for (let j = k; j < Math.min(f, k + 25); j++) pr = Math.max(pr, sm[j]);
            if (sm[k] < 0.5 * Math.min(pl, pr) && k - a >= 6) { syl.push([a, k]); a = k; }
          }
        }
        if (f - a >= 3) syl.push([a, f]);
        st = -1;
      }
    }
    const notes = syl.map(([a, b]) => { const v = []; for (let f = a; f < b; f++) if (f0[f]) v.push(f0[f]); v.sort((p, q) => p - q); return snap(Math.max(-9, Math.min(9, 12 * Math.log2(v[v.length >> 1] / base) * 1.5))); });
    if (notes.length) {
      if (question) notes[notes.length - 1] = snap(notes[notes.length - 1] + 5);
      else if (notes.length > 2) notes[notes.length - 1] = snap(Math.min(notes[notes.length - 1], notes[notes.length - 2]) - 2);
    }
    syl.forEach(([a, b], i) => {
      const n = notes[i], prev = i && syl[i - 1][1] >= a - 4 ? notes[i - 1] : n;
      for (let f = a; f < b; f++) {
        const ms = (f - a) * 10;
        let s = ms < 45 ? prev + (n - prev) * (1 - Math.cos(Math.PI * ms / 45)) / 2 : n;             // slide into the note
        const vib = Math.max(0, Math.min(1, (ms - 220) / 180));                                       // vibrato fades in
        if (vib) s += 0.35 * vib * Math.sin(2 * Math.PI * 6 * ms / 1000);
        note[f] = s;
      }
    });
  }
  return { hop, base, f0, note, marks: pulses(samples, rate, f0, hop) };
}
