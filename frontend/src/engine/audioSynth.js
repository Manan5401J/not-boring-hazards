// ============================================================================
// (! Not Boring) Hazards — Web Audio Synth & Instant-Stop 2800Hz Morse SOS
// ============================================================================

class AudioSynth {
  constructor() {
    this.ctx = null;
    this.muted = true;
    this.sosOn = false;
    this.timer = null;
    this.sosGainNode = null;
    this.activeNodes = [];
  }

  ensure() {
    try {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) this.ctx = new AC();
      }
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  cityChime() {
    if (this.muted) return;
    const ctx = this.ensure();
    if (!ctx) return;
    try {
      const t = ctx.currentTime;
      [523.25, 659.25, 783.99].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, t + idx * 0.055);
        g.gain.setValueAtTime(0.0001, t + idx * 0.055);
        g.gain.linearRampToValueAtTime(0.04, t + idx * 0.055 + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, t + idx * 0.055 + 0.24);
        osc.connect(g);
        g.connect(ctx.destination);
        osc.start(t + idx * 0.055);
        osc.stop(t + idx * 0.055 + 0.26);
      });
    } catch {}
  }

  checkChime() {
    if (this.muted) return;
    const ctx = this.ensure();
    if (!ctx) return;
    try {
      const t = ctx.currentTime;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(698.46, t);
      osc.frequency.exponentialRampToValueAtTime(1046.5, t + 0.09);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.05, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.18);
    } catch {}
  }

  startSOS() {
    const ctx = this.ensure();
    if (!ctx) return;
    this.stopSOS();
    this.sosOn = true;
    this.activeNodes = [];
    const master = ctx.createGain();
    master.gain.setValueAtTime(1.0, ctx.currentTime);
    master.connect(ctx.destination);
    this.sosGainNode = master;

    const u = 0.11;
    const seq = [1, 1, 1, 1, 1, 3, 3, 1, 3, 1, 3, 3, 1, 1, 1, 1, 1, 7];
    const run = () => {
      if (!this.sosOn || !this.sosGainNode) return;
      let t = ctx.currentTime + 0.03;
      for (let i = 0; i < seq.length; i++) {
        const d = seq[i] * u;
        if (i % 2 === 0) {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(2800, t);
          g.gain.setValueAtTime(0.0001, t);
          g.gain.linearRampToValueAtTime(0.16, t + 0.008);
          g.gain.setValueAtTime(0.16, t + d - 0.008);
          g.gain.linearRampToValueAtTime(0.0001, t + d);
          osc.connect(g);
          g.connect(this.sosGainNode);
          osc.start(t);
          osc.stop(t + d + 0.01);
          this.activeNodes.push(osc);
          osc.onended = () => {
            this.activeNodes = this.activeNodes.filter(n => n !== osc);
          };
        }
        t += d;
      }
      this.timer = setTimeout(run, seq.reduce((a, b) => a + b, 0) * u * 1000);
    };
    run();
  }

  stopSOS() {
    this.sosOn = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const ctx = this.ctx;
    if (this.sosGainNode && ctx) {
      try {
        const now = ctx.currentTime;
        this.sosGainNode.gain.cancelScheduledValues(now);
        this.sosGainNode.gain.setValueAtTime(Math.max(0.0001, this.sosGainNode.gain.value), now);
        this.sosGainNode.gain.exponentialRampToValueAtTime(0.0001, now + 0.02);
      } catch {}
    }
    this.activeNodes.forEach(osc => {
      try { osc.stop(); } catch {}
      try { osc.disconnect(); } catch {}
    });
    this.activeNodes = [];
    if (this.sosGainNode) {
      const oldGain = this.sosGainNode;
      this.sosGainNode = null;
      setTimeout(() => {
        try { oldGain.disconnect(); } catch {}
      }, 35);
    }
  }
}

export const audioSynth = new AudioSynth();
