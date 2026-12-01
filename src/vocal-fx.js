// "Vocaloid" effect for the built-in voice.
// The speech is re-sung with a synthetic buzz whose pitch snaps to exact musical notes (hard autotune):
// the pitch moves in steps instead of gliding, which gives the choppy, robotic singing-synth sound.
// How: every 30 ms the voice's tone colour is measured (LPC), its pitch is found and rounded to the nearest
// semitone, and a fresh pulse train at that note is passed through the same tone colour. Breathy and
// hissing sounds ("s", "f", "h") use noise instead. The result is blended with the original by `amount`.

function lpc(x, order) {
  const n = x.length, r = new Float64Array(order + 1);
  for (let k = 0; k <= order; k++) { let s = 0; for (let i = k; i < n; i++) s += x[i] * x[i - k]; r[k] = s; }
  if (r[0] <= 1e-9) return null;
  r[0] *= 1.0001;                                    // a touch of white-noise correction keeps the filter stable
  const a = new Float64Array(order + 1); a[0] = 1; let err = r[0];
  const tmp = new Float64Array(order + 1);
  for (let i = 1; i <= order; i++) {
    let acc = r[i]; for (let j = 1; j < i; j++) acc += a[j] * r[i - j];
    const k = -acc / err;
    tmp.set(a); for (let j = 1; j < i; j++) a[j] = tmp[j] + k * tmp[i - j];
    a[i] = k; err *= 1 - k * k; if (err <= 0) return null;
  }
  return { a, err };
}

// pitch of one stretch of audio (Hz) and how sure we are (0..1)
function pitchOf(x, rate, lo = 110, hi = 650) {
  const n = x.length, minL = Math.floor(rate / hi), maxL = Math.min(n - 2, Math.ceil(rate / lo));
  let e0 = 0; for (let i = 0; i < n; i++) e0 += x[i] * x[i];
  if (e0 < 1e-7) return { f0: 0, c: 0 };
  let best = 0, bestL = 0;
  for (let L = minL; L <= maxL; L++) {
    let s = 0, e1 = 0, e2 = 0;
    for (let i = 0; i + L < n; i++) { s += x[i] * x[i + L]; e1 += x[i] * x[i]; e2 += x[i + L] * x[i + L]; }
    const c = s / Math.sqrt(e1 * e2 + 1e-12);
    if (c > best) { best = c; bestL = L; }
  }
  // prefer the shortest strong period (avoids landing an octave low)
  for (let m = 2; m <= 4 && bestL; m++) {
    const L = Math.round(bestL / m); if (L < minL) break;
    let s = 0, e1 = 0, e2 = 0;
    for (let i = 0; i + L < n; i++) { s += x[i] * x[i + L]; e1 += x[i] * x[i]; e2 += x[i + L] * x[i + L]; }
    const c = s / Math.sqrt(e1 * e2 + 1e-12);
    if (c > best * 0.92) { bestL = L; best = Math.max(best, c); }
  }
  return bestL ? { f0: rate / bestL, c: best } : { f0: 0, c: 0 };
}

export function vocaloid(samples, rate, amount = 0.7) {
  amount = Math.max(0, Math.min(1, amount));
  if (!amount || samples.length < rate * 0.05) return samples;
  const N = Math.round(rate * 0.03) & ~1, H = N / 2, order = Math.min(24, Math.round(rate / 1000) + 4);
  const win = new Float32Array(N); for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
  const frames = Math.ceil(samples.length / H) + 1;
  // 1) per frame: voiced?, pitch snapped to a semitone, with a little hold so notes don't flicker
  const note = new Float32Array(frames);
  let held = 0;
  for (let f = 0; f < frames; f++) {
    const s = f * H - H, seg = new Float32Array(N);
    for (let i = 0; i < N; i++) { const k = s + i; seg[i] = k >= 0 && k < samples.length ? samples[k] : 0; }
    let e = 0; for (let i = 0; i < N; i++) e += seg[i] * seg[i]; e /= N;
    const p = e > 1e-5 ? pitchOf(seg, rate) : { f0: 0, c: 0 };
    if (p.c > 0.5 && p.f0) {
      const m = 69 + 12 * Math.log2(p.f0 / 440);
      const oct = held && (Math.abs(m - held - 12) < 1 || Math.abs(m - held + 12) < 1);   // a sudden octave jump is a mis-read: ignore it
      if (!oct && (!held || Math.abs(m - held) > 0.75)) held = Math.round(m);            // snap, and stay on the note until it really moves
      note[f] = 440 * Math.pow(2, (held - 69) / 12);
    } else { note[f] = 0; if (e < 1e-6) held = 0; }
  }
  // 2) one continuous excitation: a soft pulse train on the snapped notes, noise where unvoiced
  const exc = new Float32Array(samples.length);
  let ph = 0, lp = 0, seed = 12345;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff * 2 - 1; };
  for (let i = 0; i < samples.length; i++) {
    const f0 = note[Math.min(frames - 1, Math.floor((i + H) / H))];
    let v;
    if (f0) {
      const T = rate / f0; ph += 1 / T;
      if (ph >= 1) { ph -= 1; v = Math.sqrt(T); } else v = 0;   // unit power per sample
    } else { v = rnd() * 1.7; ph = 0; }
    lp = lp * 0.35 + v * 0.65; exc[i] = lp;                       // round off the harshest edge of the buzz
  }
  // 3) per frame: measure the tone colour of the real voice and pour the excitation through it (overlap-add)
  const out = new Float32Array(samples.length);
  const seg = new Float64Array(N), y = new Float64Array(N);
  for (let f = 0; f < frames; f++) {
    const s = f * H - H;
    for (let i = 0; i < N; i++) { const k = s + i; seg[i] = (k >= 0 && k < samples.length ? samples[k] : 0) * win[i]; }
    const L = lpc(seg, order); if (!L) continue;
    const g = Math.sqrt(L.err / N) * 1.6;
    for (let i = 0; i < N; i++) {
      const k = s + i; let acc = (k >= 0 && k < samples.length ? exc[k] : 0) * g;
      for (let j = 1; j <= order && j <= i; j++) acc -= L.a[j] * y[i - j];
      y[i] = acc;
    }
    for (let i = 0; i < N; i++) { const k = s + i; if (k >= 0 && k < samples.length) out[k] += y[i] * win[i]; }
  }
  // 4) match loudness to the original, blend, and keep it out of clipping
  let ed = 0, ew = 0; for (let i = 0; i < samples.length; i++) { ed += samples[i] * samples[i]; ew += out[i] * out[i]; }
  const k = ew > 0 ? Math.sqrt(ed / ew) : 0;
  const res = new Float32Array(samples.length); let peak = 0;
  for (let i = 0; i < samples.length; i++) { const v = samples[i] * (1 - amount) + out[i] * k * amount; res[i] = v; const a = Math.abs(v); if (a > peak) peak = a; }
  if (peak > 0.98) { const s = 0.98 / peak; for (let i = 0; i < res.length; i++) res[i] *= s; }
  return res;
}
