import type { WaveformType } from '../types/circuit';

const MAX_SAFE_GAIN = 0.12;

export interface AudioMonitorParams {
  freqHz: number;
  waveform: WaveformType;
  /** Relative gain 0..1 computed from circuit Vout/Vin ratio */
  gainRatio: number;
  /** When monitoring noisy_sine through a filter, controls high-frequency buzz attenuation */
  hfRatio?: number;
}

/**
 * Safe Web Audio synthesizer for auditioning signal attenuation across RC/RLC/OpAmp filters.
 * Hard-caps output gain well below clipping and ramps smoothly to prevent clicks or pops.
 */
export class CircuitAudioMonitor {
  private ctx: AudioContext | null = null;
  private oscMain: OscillatorNode | null = null;
  private oscHf: OscillatorNode | null = null;
  private mainGain: GainNode | null = null;
  private hfGain: GainNode | null = null;
  private masterGain: GainNode | null = null;
  private active = false;

  isActive(): boolean {
    return this.active;
  }

  start(initial: AudioMonitorParams): boolean {
    if (this.active) {
      this.update(initial);
      return true;
    }
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return false;
      const ctx = new AudioCtx();
      const master = ctx.createGain();
      master.gain.setValueAtTime(0.0001, ctx.currentTime);
      master.connect(ctx.destination);

      const mainG = ctx.createGain();
      mainG.gain.setValueAtTime(1, ctx.currentTime);
      mainG.connect(master);

      const hfG = ctx.createGain();
      hfG.gain.setValueAtTime(0, ctx.currentTime);
      hfG.connect(master);

      const osc1 = ctx.createOscillator();
      osc1.connect(mainG);

      const osc2 = ctx.createOscillator();
      osc2.type = 'sine';
      osc2.connect(hfG);

      osc1.start();
      osc2.start();

      this.ctx = ctx;
      this.oscMain = osc1;
      this.oscHf = osc2;
      this.mainGain = mainG;
      this.hfGain = hfG;
      this.masterGain = master;
      this.active = true;

      this.update(initial);
      return true;
    } catch {
      this.stop();
      return false;
    }
  }

  update(params: AudioMonitorParams): void {
    if (!this.active || !this.ctx || !this.oscMain || !this.oscHf || !this.mainGain || !this.hfGain || !this.masterGain) {
      return;
    }
    const now = this.ctx.currentTime;
    const clampedFreq = Math.min(4000, Math.max(80, params.freqHz));
    const safeGain = Math.min(MAX_SAFE_GAIN, Math.max(0.002, params.gainRatio * MAX_SAFE_GAIN));

    if (params.waveform === 'noisy_sine') {
      this.oscMain.type = 'sine';
      this.oscMain.frequency.setTargetAtTime(clampedFreq, now, 0.03);
      this.oscHf.frequency.setTargetAtTime(Math.min(12000, clampedFreq * 4.5), now, 0.03);
      this.mainGain.gain.setTargetAtTime(0.75, now, 0.03);
      this.hfGain.gain.setTargetAtTime(Math.max(0, Math.min(0.45, params.hfRatio ?? 0.35)), now, 0.03);
    } else {
      this.oscMain.type = params.waveform === 'square' ? 'square' : params.waveform === 'triangle' ? 'triangle' : 'sine';
      this.oscMain.frequency.setTargetAtTime(clampedFreq, now, 0.03);
      this.mainGain.gain.setTargetAtTime(1.0, now, 0.03);
      this.hfGain.gain.setTargetAtTime(0, now, 0.03);
    }
    this.masterGain.gain.setTargetAtTime(safeGain, now, 0.03);
  }

  stop(): void {
    if (this.ctx) {
      const ctx = this.ctx;
      try {
        if (this.masterGain) {
          this.masterGain.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.015);
        }
        setTimeout(() => {
          try {
            this.oscMain?.stop();
            this.oscHf?.stop();
            ctx.close();
          } catch {
            // ignore
          }
        }, 60);
      } catch {
        // ignore
      }
    }
    this.ctx = null;
    this.oscMain = null;
    this.oscHf = null;
    this.mainGain = null;
    this.hfGain = null;
    this.masterGain = null;
    this.active = false;
  }
}
