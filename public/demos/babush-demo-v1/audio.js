// Procedural score + voice clips. All music is synthesised with WebAudio, no assets.
// Moods: title, street, loop, samosbor, montage, finale.

const N = (name) => {
  const m = /^([A-G])(#|b)?(-?\d)$/.exec(name);
  const semis = { C: -9, D: -7, E: -5, F: -4, G: -2, A: 0, B: 2 }[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
  return 440 * Math.pow(2, (semis + (parseInt(m[3]) - 4) * 12) / 12);
};
const chord = (s) => s.split(' ').map(N);

// D minor, Soviet-courtyard melancholy
const STREET = [chord('D3 F3 A3 D4'), chord('Bb2 D3 F3 Bb3'), chord('G2 Bb2 D3 G3'), chord('A2 C#3 E3 A3')];
const STREET_BASS = ['D2', 'Bb1', 'G1', 'A1'].map(N);
const MELODY = [ // [beat in 8-beat phrase, note] per chord
  [[0, 'A4'], [2, 'F4'], [3, 'E4'], [4, 'D4'], [6, 'E4']],
  [[0, 'F4'], [2, 'D4'], [4, 'Bb3'], [5, 'C4'], [6, 'D4']],
  [[0, 'G4'], [1, 'F4'], [2, 'D4'], [4, 'Bb3'], [6, 'A3']],
  [[0, 'E4'], [2, 'C#4'], [4, 'A3'], [6, 'E4'], [7, 'G4']],
];
// finale: major, anthem-like swell
const FINALE = [chord('D3 F#3 A3 D4'), chord('G2 B2 D3 G3'), chord('B2 D3 F#3 B3'), chord('A2 C#3 E3 A3'), chord('G2 B2 D3 G3'), chord('A2 C#3 E3 A3'), chord('D3 F#3 A3 D4'), chord('D3 F#3 A3 D4')];

export class Score {
  constructor() {
    const ctx = (this.ctx = new (window.AudioContext || window.webkitAudioContext)());
    this.master = ctx.createGain(); this.master.gain.value = 0.9;
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 4; comp.attack.value = 0.005; comp.release.value = 0.2;
    this.master.connect(comp).connect(ctx.destination);
    this.music = ctx.createGain(); this.music.gain.value = 0.8; this.music.connect(this.master);
    this.voice = ctx.createGain(); this.voice.gain.value = 1.0; this.voice.connect(this.master);
    this.reverb = ctx.createConvolver(); this.reverb.buffer = this.impulse(3.2);
    const rv = ctx.createGain(); rv.gain.value = 0.55; this.reverb.connect(rv).connect(this.music);
    this.noiseBuf = this.noise(4);
    this.mood = 'street'; this.beat = 0; this.next = 0; this.clips = []; this.current = null;
    this.ambience();
    this.siren = this.makeSiren();
  }

  impulse(sec) {
    const { ctx } = this, len = ctx.sampleRate * sec, b = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6); }
    return b;
  }
  noise(sec) {
    const { ctx } = this, b = ctx.createBuffer(1, ctx.sampleRate * sec, ctx.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }
  env(g, t, a, peak, hold, rel) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + a);
    g.gain.setValueAtTime(peak, t + a + hold);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + hold + rel);
  }
  out(node, wet = 0.3) {
    node.connect(this.music);
    if (wet) { const s = this.ctx.createGain(); s.gain.value = wet; node.connect(s).connect(this.reverb); }
  }

  // wind + tape hiss, always on
  ambience() {
    const { ctx } = this;
    const src = ctx.createBufferSource(); src.buffer = this.noiseBuf; src.loop = true;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 500; bp.Q.value = 0.7;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.07; const lg = ctx.createGain(); lg.gain.value = 300; lfo.connect(lg).connect(bp.frequency); lfo.start();
    const g = ctx.createGain(); g.gain.value = 0.05;
    src.connect(bp).connect(g).connect(this.music); src.start();
    this.windGain = g;
  }
  makeSiren() {
    const { ctx } = this;
    const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = 600;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.35; const lg = ctx.createGain(); lg.gain.value = 260; lfo.connect(lg).connect(o.frequency);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1800;
    const g = ctx.createGain(); g.gain.value = 0;
    o.connect(lp).connect(g); this.out(g, 0.6); o.start(); lfo.start();
    return g;
  }

  pad(freqs, t, dur, vol = 0.05, cutoff = 900, type = 'sawtooth') {
    const { ctx } = this;
    const g = ctx.createGain(); const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = cutoff; lp.Q.value = 0.8;
    lp.connect(g); this.out(g, 0.5);
    this.env(g, t, Math.min(1.5, dur * 0.4), vol, dur * 0.4, Math.max(1.2, dur * 0.5));
    for (const f of freqs) for (const d of [-7, 0, 7]) {
      const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; o.detune.value = d + (this.mood === 'loop' ? Math.sin(t) * 40 : 0);
      o.connect(lp); o.start(t); o.stop(t + dur * 1.4 + 2);
    }
  }
  choir(freqs, t, dur, vol = 0.05) {
    const { ctx } = this;
    const g = ctx.createGain(); this.out(g, 0.8);
    this.env(g, t, 2.0, vol, dur * 0.5, dur * 0.6);
    for (const [fc, q, a] of [[730, 6, 1], [1090, 7, 0.6], [2440, 8, 0.25]]) {
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = fc; bp.Q.value = q;
      const bg = ctx.createGain(); bg.gain.value = a * 3; bp.connect(bg).connect(g);
      for (const f of freqs) for (const d of [-9, 0, 11]) {
        const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = d;
        const vib = ctx.createOscillator(); vib.frequency.value = 5 + Math.random(); const vg = ctx.createGain(); vg.gain.value = 4; vib.connect(vg).connect(o.detune);
        o.connect(bp); o.start(t); vib.start(t); o.stop(t + dur * 1.2 + 3); vib.stop(t + dur * 1.2 + 3);
      }
    }
  }
  bass(f, t, dur, vol = 0.12, dist = false) {
    const { ctx } = this;
    const o = ctx.createOscillator(); o.type = dist ? 'sawtooth' : 'triangle'; o.frequency.value = f;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = dist ? 700 : 300;
    const g = ctx.createGain(); this.env(g, t, 0.02, vol, dur * 0.6, dur * 0.5);
    o.connect(lp).connect(g); this.out(g, 0.1); o.start(t); o.stop(t + dur * 1.3 + 0.1);
  }
  bell(f, t, vol = 0.06, decay = 2.6) {
    const { ctx } = this;
    for (const [m, a] of [[1, 1], [2.76, 0.4], [5.4, 0.15]]) {
      const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = f * m;
      const g = ctx.createGain(); this.env(g, t, 0.005, vol * a, 0, decay / m);
      o.connect(g); this.out(g, 0.7); o.start(t); o.stop(t + decay + 0.2);
    }
  }
  kick(t, vol = 0.5) {
    const { ctx } = this;
    const o = ctx.createOscillator(); o.frequency.setValueAtTime(130, t); o.frequency.exponentialRampToValueAtTime(38, t + 0.18);
    const g = ctx.createGain(); this.env(g, t, 0.003, vol, 0.04, 0.3);
    o.connect(g); this.out(g, 0.05); o.start(t); o.stop(t + 0.5);
  }
  hit(t, vol, hp, dur) {
    const { ctx } = this;
    const s = ctx.createBufferSource(); s.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = hp;
    const g = ctx.createGain(); this.env(g, t, 0.002, vol, 0.01, dur);
    s.connect(f).connect(g); this.out(g, 0.2); s.start(t, Math.random() * 3); s.stop(t + dur + 0.1);
  }
  // shout accent: sub drop + noise crack
  boom(t = this.ctx.currentTime, vol = 0.55) {
    const { ctx } = this;
    const o = ctx.createOscillator(); o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(30, t + 0.9);
    const g = ctx.createGain(); this.env(g, t, 0.005, vol, 0.1, 1.2);
    o.connect(g); this.out(g, 0.4); o.start(t); o.stop(t + 1.6);
    this.hit(t, 0.18, 1500, 0.5);
  }

  setMood(m) {
    if (m === this.mood) return;
    const t = this.ctx.currentTime;
    this.mood = m;
    this.siren.gain.setTargetAtTime(m === 'samosbor' ? 0.05 : 0, t, 0.4);
    this.windGain.gain.setTargetAtTime(m === 'samosbor' ? 0.12 : m === 'finale' ? 0.03 : 0.05, t, 1);
    if (m === 'title' || m === 'finale' || m === 'samosbor') this.boom(t + 0.05, 0.6);
    this.next = t + 0.1; this.beat = 0;
  }

  // lookahead sequencer
  tick() {
    const { ctx } = this;
    const ahead = ctx.currentTime + 0.2;
    if (this.next < ctx.currentTime) this.next = ctx.currentTime + 0.05;
    while (this.next < ahead) {
      const m = this.mood, b = this.beat, t = this.next;
      let spb = 60 / 76;
      if (m === 'street' || m === 'title' || m === 'loop') {
        const ci = Math.floor(b / 8) % 4, pb = b % 8;
        if (pb === 0) { this.pad(STREET[ci], t, spb * 8, 0.035, m === 'loop' ? 600 : 1000); this.bass(STREET_BASS[ci], t, spb * 4, 0.09); }
        if (pb === 4) this.bass(STREET_BASS[ci], t, spb * 4, 0.07);
        for (const [beat, note] of MELODY[ci]) if (beat === pb) this.bell(N(note) * (m === 'loop' ? 1.5 : 1), t, m === 'loop' ? 0.03 : 0.045);
        if (m === 'loop' && pb % 2 === 1) this.bell(N('D6') * (1 + (b % 3) * 0.06), t, 0.012, 4);
      } else if (m === 'samosbor') {
        spb = 60 / 60;
        if (b % 4 === 0) this.pad(chord('D1 G#1 D2'), t, spb * 4, 0.06, 300);
        this.kick(t, 0.35); this.kick(t + 0.22, 0.2); // heartbeat
      } else if (m === 'montage') {
        spb = 60 / 132;
        this.kick(t, 0.55);
        if (b % 2 === 1) this.hit(t, 0.22, 1200, 0.18);
        this.hit(t + spb / 2, 0.05, 7000, 0.04); this.hit(t, 0.04, 7000, 0.03);
        const root = [N('D2'), N('D2'), N('F2'), N('C2')][Math.floor(b / 8) % 4];
        this.bass(root, t, spb * 0.45, 0.11, true); this.bass(root, t + spb / 2, spb * 0.4, 0.09, true);
        if (b % 8 === 0) this.pad([root * 2, root * 2.38, root * 3], t, spb * 6, 0.04, 1400);
      } else if (m === 'finale') {
        spb = 60 / 64;
        if (b % 4 === 0) {
          const ci = Math.floor(b / 4) % FINALE.length, c = FINALE[ci];
          const swell = Math.min(1, 0.45 + b / 40);
          this.choir(c.slice(1), t, spb * 4, 0.05 * swell);
          this.pad(c, t, spb * 4, 0.03 * swell, 1600);
          this.bass(c[0] / 2, t, spb * 4, 0.12 * swell);
          this.bell(c[3] * 2, t, 0.035);
          if (ci === 0 && b > 0) this.boom(t, 0.4);
        }
      }
      this.next += spb; this.beat++;
    }
  }

  // ---------- voice ----------
  async loadVoice(manifest) {
    this.clips = await Promise.all(manifest.map(async (c) => {
      try { const r = await fetch(c.file); return await this.ctx.decodeAudioData(await r.arrayBuffer()); } catch { return null; }
    }));
  }
  playClip(i) {
    this.stopClip();
    const buf = this.clips[i]; if (!buf) return;
    const { ctx } = this, t = ctx.currentTime;
    const s = ctx.createBufferSource(); s.buffer = buf; s.connect(this.voice); s.start(t);
    this.music.gain.cancelScheduledValues(t);
    this.music.gain.setTargetAtTime(0.38, t, 0.08);
    this.music.gain.setTargetAtTime(0.8, t + buf.duration, 0.4);
    this.current = s;
  }
  stopClip() { if (this.current) { try { this.current.stop(); } catch { } this.current = null; } }
}
