// Live voice player (runs on the audio thread).
// Plays one sentence at a time and applies speed, pitch, voice size and the Vocaloid style *while she talks*,
// so moving a slider changes the voice within ~50 ms, mid-sentence, without generating the audio again.
// How: the sentence is cut into one-pulse grains (marks from vocal-fx.js) and laid back out at a new spacing
// (TD-PSOLA): spacing sets the pitch, how fast we walk through the sentence sets the speed, and reading each
// grain slightly faster makes the voice "smaller" (higher formants). Sounds without pitch use plain overlap-add.
/* global sampleRate, currentFrame */
const RING = 32768, MASK = RING - 1, AHEAD = 1024;

class MikuVoice extends AudioWorkletProcessor {
  constructor() {
    super();
    this.p = { speed: 1, pitch: 1, fx: 0, formant: 1 };
    this.clip = null; this.acc = new Float32Array(RING);
    this.lp = 0; this.lvl = 0; this.lvlN = 0; this.posN = 0;
    this.port.onmessage = ({ data: m }) => {
      if (m.type === 'params') Object.assign(this.p, m.params);
      else if (m.type === 'clip') this.start(m);
      else if (m.type === 'stop') this.finish(true);
    };
  }
  start(m) {
    const an = m.an, x = m.samples;
    this.acc.fill(0);
    this.clip = { id: m.id, x, an, synthSpeed: m.synthSpeed || 1, len: x.length, mi: 0, nm: an.marks.length >> 1 };
    this.out = 0;                                   // samples produced so far
    this.next = AHEAD;                              // output time of the next grain's centre
    this.aPos = Math.max(0, Math.min(1, m.startFrac || 0)) * x.length;   // where in the sentence we are
    this.lastGrainEnd = 0; this.ending = false;
  }
  finish(stopped) { if (!this.clip) return; const id = this.clip.id; this.clip = null; this.acc.fill(0); this.port.postMessage({ type: 'end', id, stopped: !!stopped }); }
  grain() {
    const c = this.clip, x = c.x, an = c.an, p = this.p;
    if (this.aPos >= c.len) { this.ending = true; return; }
    const stretch = Math.max(0.3, Math.min(3, p.speed / c.synthSpeed));
    const r = Math.max(0.7, Math.min(1.5, p.formant || 1));
    const f = Math.min(an.f0.length - 1, Math.floor(this.aPos / an.hop));
    const f0 = an.f0[f], nt = an.note[f];
    const shaped = Math.abs(p.pitch - 1) > 0.005 || p.fx > 0.005 || Math.abs(r - 1) > 0.005 || Math.abs(stretch - 1) > 0.005;
    let step;
    if (f0 > 0 && shaped && c.nm) {
      // nearest pulse mark to where we are in the sentence
      let mi = c.mi; const M = an.marks;
      while (mi < c.nm - 1 && Math.abs(M[(mi + 1) * 2] - this.aPos) <= Math.abs(M[mi * 2] - this.aPos)) mi++;
      while (mi > 0 && Math.abs(M[(mi - 1) * 2] - this.aPos) < Math.abs(M[mi * 2] - this.aPos)) mi--;
      c.mi = mi;
      const mt = M[mi * 2], Ta = M[mi * 2 + 1];
      if (Math.abs(mt - this.aPos) < Ta * 1.5) {
        const own = f0 * p.pitch;
        const tune = isNaN(nt) ? own : an.base * p.pitch * Math.pow(2, nt / 12);
        const hz = Math.exp(Math.log(own) * (1 - p.fx) + Math.log(tune) * p.fx);
        const Ts = Math.max(20, Math.min(600, sampleRate / hz));
        const Ho = Math.max(8, Math.round(Ta / r)), g = Math.min(1.4, Ts / Ho);
        this.put(mt, Ho, r, g);
        step = Ts;
      }
    }
    if (step === undefined) {                       // no pitch here (or nothing to change): plain overlap-add
      const H = 144;                                // 6 ms grains, 50% overlap: sums back to exactly the original
      this.put(this.aPos, H, shaped ? r : 1, 1);
      step = H;
    }
    this.next += step;
    this.aPos += step * stretch;
  }
  // add one Hann-windowed grain of the sentence (centred at analysis time `at`, read every `r` samples) at this.next
  put(at, H, r, g) {
    const x = this.clip.x, acc = this.acc, c0 = Math.round(this.next);
    for (let k = -H; k <= H; k++) {
      const si = at + k * r, i0 = Math.floor(si); if (i0 < 0 || i0 + 1 >= x.length) continue;
      const fr = si - i0, v = x[i0] + (x[i0 + 1] - x[i0]) * fr;
      const w = 0.5 + 0.5 * Math.cos(Math.PI * k / (H + 1));
      acc[(c0 + k) & MASK] += v * w * g;
    }
    this.lastGrainEnd = Math.max(this.lastGrainEnd, c0 + H);
  }
  process(_in, outputs) {
    const out = outputs[0][0]; if (!out) return true;
    const c = this.clip;
    if (!c) { out.fill(0); return true; }
    const bright = 0.5 * this.p.fx, k = Math.exp(-2 * Math.PI * 3000 / sampleRate);
    let sum = 0;
    for (let i = 0; i < out.length; i++) {
      while (!this.ending && this.next <= this.out + AHEAD) this.grain();
      const j = this.out & MASK; let s = this.acc[j]; this.acc[j] = 0;
      this.lp = (1 - k) * s + k * this.lp; s += bright * (s - this.lp);          // Vocaloid brightness
      out[i] = s > 0.98 ? 0.98 : s < -0.98 ? -0.98 : s; sum += s * s;
      this.out++;
    }
    for (let ch = 1; ch < outputs[0].length; ch++) outputs[0][ch].set(out);
    this.lvl += Math.sqrt(sum / out.length); this.lvlN++;
    if (this.lvlN >= 4) { this.port.postMessage({ type: 'level', v: this.lvl / this.lvlN, pos: Math.min(1, this.aPos / c.len) }); this.lvl = 0; this.lvlN = 0; }
    if (this.ending && this.out > this.lastGrainEnd) this.finish(false);
    return true;
  }
}
registerProcessor('miku-voice', MikuVoice);
