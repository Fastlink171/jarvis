// "Vocaloid" effect for the built-in voice: her real voice, re-sung the way a Vocaloid talks.
// What makes Vocaloid speech/singing sound like Vocaloid, and how each part is made here:
//  - every syllable sits on one steady note (no natural wobble)  -> pitch is held flat per syllable
//  - the notes come from a melody, not speech intonation         -> the speech's ups and downs are exaggerated and
//                                                                   snapped to a pentatonic scale
//  - short slides between notes (portamento)                     -> ~45 ms glide into each new note
//  - vibrato only on longer notes, after a delay                  -> 6 Hz vibrato fades in after 220 ms
//  - high, young "gender factor" and bright, clear tone           -> formants raised by playing faster (done by the
//                                                                   player), extra treble here
// The pitch is moved with TD-PSOLA (cutting the voice into one-period grains and laying them out at the new spacing),
// which keeps her own voice quality. Hissy sounds ("s", "f", "t") are left untouched.

function lowpass(x, rate, hz) { const a = Math.exp(-2 * Math.PI * hz / rate), y = new Float32Array(x.length); let p = 0; for (let i = 0; i < x.length; i++) { p = (1 - a) * x[i] + a * p; y[i] = p; } return y; }

// pitch track every `hop` samples on a 2x-decimated copy: { f0: Float32Array (0 = unvoiced), en: Float32Array }
function track(x, rate, hop) {
  const lp = lowpass(lowpass(x, rate, 2400), rate, 2400), d = new Float32Array(lp.length >> 1);
  for (let i = 0; i < d.length; i++) d[i] = lp[i * 2];
  const r2 = rate / 2, N = Math.round(r2 * 0.032), minL = Math.floor(r2 / 520), maxL = Math.ceil(r2 / 85);
  const frames = Math.ceil(x.length / hop), f0 = new Float32Array(frames), en = new Float32Array(frames), conf = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    const c = Math.round(f * hop / 2), s = c - (N >> 1);
    let e = 0; for (let i = 0; i < N; i++) { const k = s + i; const v = k >= 0 && k < d.length ? d[k] : 0; e += v * v; }
    let ex = 0; for (let i = Math.max(0, f * hop - hop); i < Math.min(x.length, f * hop + hop); i++) ex += x[i] * x[i];
    en[f] = ex / (2 * hop);
    if (e < 1e-6 * N) continue;
    let best = 0, bl = 0;
    for (let L = minL; L <= maxL; L++) {
      let a = 0, e1 = 0, e2 = 0;
      for (let i = 0; i < N; i++) { const k = s + i; if (k < 0 || k + L >= d.length) continue; const u = d[k], w = d[k + L]; a += u * w; e1 += u * u; e2 += w * w; }
      const cc = a / Math.sqrt(e1 * e2 + 1e-12); if (cc > best) { best = cc; bl = L; }
    }
    // prefer the shortest strong period, so we don't land an octave low
    for (let m = 2; m <= 3 && bl; m++) {
      const L = Math.round(bl / m); if (L < minL) break;
      let a = 0, e1 = 0, e2 = 0;
      for (let i = 0; i < N; i++) { const k = s + i; if (k < 0 || k + L >= d.length) continue; const u = d[k], w = d[k + L]; a += u * w; e1 += u * u; e2 += w * w; }
      if (a / Math.sqrt(e1 * e2 + 1e-12) > best * 0.9) bl = L;
    }
    conf[f] = best;
    if (best > 0.55 && bl) f0[f] = r2 / bl;
  }
  // clean up: drop lone voiced frames, fix octave slips against the local median
  const med = (a, i, w) => { const v = []; for (let k = i - w; k <= i + w; k++) if (a[k] > 0) v.push(a[k]); v.sort((p, q) => p - q); return v.length ? v[v.length >> 1] : 0; };
  const g = f0.slice();
  for (let f = 0; f < frames; f++) {
    if (!f0[f]) continue;
    const m = med(f0, f, 6); if (!m) continue;
    let v = f0[f]; while (v > m * 1.7) v /= 2; while (v < m / 1.7) v *= 2; g[f] = v;
    if (!(f0[f - 1] > 0) && !(f0[f + 1] > 0)) g[f] = 0;
  }
  return { f0: g, en };
}

// glottal-pulse marks through voiced stretches: one per period, on the strongest peak
function marks(x, rate, f0, hop) {
  const lp = lowpass(x, rate, 1000), out = [];
  let t = -1;
  for (let i = 0; i < x.length;) {
    const f = f0[Math.min(f0.length - 1, Math.floor(i / hop))];
    if (!f) { t = -1; i += hop >> 1; continue; }
    const T = rate / f;
    if (t < 0) { // first mark of a stretch: biggest peak within one period
      let b = i, bv = -1; for (let k = i; k < Math.min(x.length, i + T); k++) if (lp[k] > bv) { bv = lp[k]; b = k; }
      t = b; out.push({ t, T }); i = Math.round(t + T); continue;
    }
    const want = t + T, lo = Math.max(0, Math.round(want - T * 0.25)), hi = Math.min(x.length - 1, Math.round(want + T * 0.25));
    let b = Math.round(want), bv = -Infinity; for (let k = lo; k <= hi; k++) if (lp[k] > bv) { bv = lp[k]; b = k; }
    if (b >= x.length) break;
    t = b; out.push({ t, T }); i = t + 1;
    if (b <= out[out.length - 2]?.t) i = Math.round(want) + 1;
  }
  return out;
}

const SCALE = [0, 2, 4, 7, 9];                                   // major pentatonic: always sounds "sung"
const snapScale = s => { const o = Math.floor(s / 12), r = s - o * 12; let best = 0, bd = 99; for (const d of SCALE.concat(12)) { const dd = Math.abs(r - d); if (dd < bd) { bd = dd; best = d; } } return o * 12 + best; };

/**
 * samples: Float32Array (mono), rate: Hz
 * opts.amount 0..1 (how much Vocaloid), opts.pitch: overall pitch factor for her speaking note,
 * opts.formant: how much faster the player will play it (raises the voice's "size"); the notes here are set so
 * that after that speed-up they land where they should. opts.question: true if the sentence is a question.
 */
export function vocaloid(samples, rate, opts = {}) {
  const amount = Math.max(0, Math.min(1, +opts.amount || 0));
  const pitch = +opts.pitch || 1, formant = +opts.formant || 1;
  if (samples.length < rate * 0.12) return samples;
  const hop = Math.round(rate * 0.01), { f0, en } = track(samples, rate, hop), F = f0.length;
  const voiced = []; for (let f = 0; f < F; f++) if (f0[f]) voiced.push(f0[f]);
  if (voiced.length < 6) return samples;
  voiced.sort((a, b) => a - b);
  const base = voiced[voiced.length >> 1];                       // her normal speaking note
  // 1) syllables: voiced runs, split again at clear dips in loudness
  const sm = new Float32Array(F); for (let f = 0; f < F; f++) { let s = 0, n = 0; for (let k = f - 2; k <= f + 2; k++) if (k >= 0 && k < F) { s += en[k]; n++; } sm[f] = s / n; }
  const syl = []; let st = -1;
  for (let f = 0; f <= F; f++) {
    const v = f < F && f0[f] > 0;
    if (v && st < 0) st = f;
    if ((!v || f === F) && st >= 0) {
      // split long runs at energy valleys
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
  if (!syl.length) return samples;
  // 2) one note per syllable: speech movement exaggerated, snapped to the scale, placed around her new speaking note
  const notes = syl.map(([a, b]) => {
    const v = []; for (let f = a; f < b; f++) if (f0[f]) v.push(f0[f]); v.sort((p, q) => p - q);
    const rel = 12 * Math.log2(v[v.length >> 1] / base) * 1.5;
    return snapScale(Math.max(-9, Math.min(9, rel)));
  });
  if (opts.question) notes[notes.length - 1] = snapScale(notes[notes.length - 1] + 5);
  else if (notes.length > 2) notes[notes.length - 1] = snapScale(Math.min(notes[notes.length - 1], notes[notes.length - 2]) - 2);
  const target = new Float32Array(F);                            // final target Hz per frame (0 = keep original)
  const top = base * pitch / formant;                            // note 0, before the player's speed-up
  syl.forEach(([a, b], i) => {
    const hz = top * Math.pow(2, notes[i] / 12), prev = i && syl[i - 1][1] >= a - 4 ? top * Math.pow(2, notes[i - 1] / 12) : hz;
    for (let f = a; f < b; f++) {
      const ms = (f - a) * 10;
      let h = ms < 45 ? prev * Math.pow(hz / prev, (1 - Math.cos(Math.PI * ms / 45)) / 2) : hz;   // portamento
      const vibIn = Math.max(0, Math.min(1, (ms - 220) / 180));                                     // delayed vibrato
      if (vibIn) h *= Math.pow(2, 0.35 * vibIn * Math.sin(2 * Math.PI * 6 * ms / 1000) / 12);
      // blend: 0 = her own intonation (just pitched), 1 = full Vocaloid notes
      const own = f0[f] ? f0[f] * pitch / formant : h;
      target[f] = Math.exp(Math.log(own) * (1 - amount) + Math.log(h) * amount);
    }
  });
  // 3) TD-PSOLA: lay her own pitch periods out at the target spacing
  const mk = marks(samples, rate, f0, hop);
  if (mk.length < 4) return samples;
  const out = new Float32Array(samples.length), wsum = new Float32Array(samples.length), vmask = new Float32Array(samples.length);
  const tgtAt = i => target[Math.min(F - 1, Math.floor(i / hop))];
  let mi = 0;
  for (let t = mk[0].t; t < samples.length;) {
    const ht = tgtAt(t);
    while (mi < mk.length - 1 && Math.abs(mk[mi + 1].t - t) <= Math.abs(mk[mi].t - t)) mi++;
    const m = mk[mi];
    if (!ht || Math.abs(m.t - t) > m.T * 1.5) {                  // unvoiced here: jump to the next mark
      const nx = mk.find(q => q.t > t + 1); if (!nx) break; t = nx.t; continue;
    }
    const Ts = rate / ht, P = Math.round(m.T), sc = Math.min(1.6, Ts / m.T);
    for (let k = -P; k <= P; k++) {
      const si = m.t + k, oi = Math.round(t) + k; if (si < 0 || si >= samples.length || oi < 0 || oi >= out.length) continue;
      const w = 0.5 + 0.5 * Math.cos(Math.PI * k / (P + 1));
      out[oi] += samples[si] * w * sc; wsum[oi] += w * sc; vmask[oi] = 1;
    }
    t += Ts;
  }
  // 4) put it together: re-sung voice where voiced, her original elsewhere, with short crossfades
  const fadeN = Math.round(rate * 0.006), mask = new Float32Array(samples.length);
  let run = 0; for (let i = 0; i < samples.length; i++) { run = vmask[i] ? Math.min(fadeN, run + 1) : Math.max(0, run - 1); mask[i] = run / fadeN; }
  const res = new Float32Array(samples.length);
  // loudness match per 20 ms so PSOLA overlap never pumps the level
  const W = Math.round(rate * 0.02);
  for (let s0 = 0; s0 < samples.length; s0 += W) {
    let eo = 0, ep = 0; const e = Math.min(samples.length, s0 + W);
    for (let i = s0; i < e; i++) { eo += samples[i] * samples[i]; ep += out[i] * out[i]; }
    const g = ep > 1e-12 ? Math.min(3, Math.sqrt(eo / ep)) : 0;
    for (let i = s0; i < e; i++) res[i] = samples[i] * (1 - mask[i]) + out[i] * g * mask[i];
  }
  // 5) Vocaloid brightness/clearness: lift the treble a little
  const lo = lowpass(res, rate, 3000), bright = 0.55 * amount;
  let peak = 0; for (let i = 0; i < res.length; i++) { res[i] += bright * (res[i] - lo[i]); const a = Math.abs(res[i]); if (a > peak) peak = a; }
  if (peak > 0.97) { const s = 0.97 / peak; for (let i = 0; i < res.length; i++) res[i] *= s; }
  return res;
}
