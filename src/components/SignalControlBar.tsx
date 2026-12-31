import React, { useEffect, useRef, useState } from 'react';
import { Activity, Volume2, VolumeX, Waves } from 'lucide-react';
import type { CircuitComponent, TransientResult, WaveformType } from '../types/circuit';
import { formatEngineering } from '../lcsc/parser';
import { CircuitAudioMonitor } from '../engine/audioSynth';
import { type LiveSimStore, useOptionalLiveSnapshot } from '../sim/liveStore';
import { useI18n } from '../i18n';

interface SignalControlBarProps {
  vacComp: CircuitComponent;
  autoSweep: boolean;
  onToggleAutoSweep: () => void;
  onChangeFrequency: (freqHz: number) => void;
  onChangeWaveform: (waveform: WaveformType) => void;
  liveStore?: LiveSimStore;
  liveTranResult?: TransientResult | null;
}

const MIN_HZ = 50;
const MAX_HZ = 50000;
const LOG_MIN = Math.log10(MIN_HZ);
const LOG_MAX = Math.log10(MAX_HZ);

function freqToSlider(f: number): number {
  const clamped = Math.min(MAX_HZ, Math.max(MIN_HZ, f));
  return ((Math.log10(clamped) - LOG_MIN) / (LOG_MAX - LOG_MIN)) * 1000;
}

function sliderToFreq(val: number): number {
  const norm = Math.min(1, Math.max(0, val / 1000));
  const f = Math.pow(10, LOG_MIN + norm * (LOG_MAX - LOG_MIN));
  return f >= 1000 ? Math.round(f / 10) * 10 : Math.round(f);
}

const PRESETS: Array<{ label: string; hz: number; hint: string }> = [
  { label: '100Hz', hz: 100, hint: '通带' },
  { label: '1.6kHz', hz: 1590, hint: '截止' },
  { label: '10kHz', hz: 10000, hint: '阻带' },
];

const WAVEFORMS: Array<{ id: WaveformType; label: string }> = [
  { id: 'sine', label: '正弦' },
  { id: 'square', label: '方波' },
  { id: 'triangle', label: '三角' },
  { id: 'noisy_sine', label: '低+高频混合' },
];

export const SignalControlBar: React.FC<SignalControlBarProps> = ({
  vacComp,
  autoSweep,
  onToggleAutoSweep,
  onChangeFrequency,
  onChangeWaveform,
  liveStore,
  liveTranResult: liveTranResultProp,
}) => {
  const { locale, t } = useI18n();
  const storeLive = useOptionalLiveSnapshot(liveStore);
  const waveLabels: Record<WaveformType, string> = {
    sine: t('waveSine'),
    square: t('waveSquare'),
    triangle: t('waveTriangle'),
    noisy_sine: t('waveNoisy'),
  };
  const liveTranResult = storeLive ? storeLive.liveTranResult : (liveTranResultProp ?? null);
  const freq = vacComp.params.frequency ?? 1000;
  const waveform: WaveformType = vacComp.params.waveform ?? 'sine';
  const [audioOn, setAudioOn] = useState(false);
  const [audioTarget, setAudioTarget] = useState<'vout' | 'vin'>('vout');
  const audioRef = useRef<CircuitAudioMonitor | null>(null);

  useEffect(() => {
    return () => {
      audioRef.current?.stop();
    };
  }, []);

  // Compute live Vout/Vin amplitude ratio when both traces exist
  let ratioNum = 1;
  let ratioText: string | null = null;
  if (liveTranResult?.ok) {
    const tIn = liveTranResult.traces.find((t) => t.name.toLowerCase() === 'vin');
    const tOut = liveTranResult.traces.find((t) => t.name.toLowerCase() === 'vout');
    if (tIn && tOut && tIn.stats.vpp > 0.1) {
      ratioNum = Math.min(2, Math.max(0.02, tOut.stats.vpp / tIn.stats.vpp));
      const pct = Math.min(999, ratioNum * 100);
      ratioText = `${pct.toFixed(0)}%`;
    }
  }

  useEffect(() => {
    if (!audioOn) return;
    if (!audioRef.current) audioRef.current = new CircuitAudioMonitor();
    const gain = audioTarget === 'vin' ? 0.85 : Math.min(1, ratioNum);
    const hfRatio = audioTarget === 'vin' ? 0.42 : Math.max(0, Math.min(0.42, (ratioNum - 0.5) * 0.8));
    audioRef.current.update({ freqHz: freq, waveform, gainRatio: gain, hfRatio });
  }, [audioOn, audioTarget, freq, waveform, ratioNum]);

  const toggleAudio = () => {
    if (!audioRef.current) audioRef.current = new CircuitAudioMonitor();
    if (audioOn) {
      audioRef.current.stop();
      setAudioOn(false);
    } else {
      const gain = audioTarget === 'vin' ? 0.85 : Math.min(1, ratioNum);
      const ok = audioRef.current.start({ freqHz: freq, waveform, gainRatio: gain, hfRatio: 0.35 });
      if (ok) setAudioOn(true);
    }
  };

  return (
    <div
      className="absolute top-2.5 left-1/2 -translate-x-1/2 z-10 max-w-[94%] px-3 py-1.5 rounded-lg bg-[#0f172a]/95 border border-slate-600 shadow-xl flex flex-wrap items-center gap-2.5 text-xs"
      onMouseDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      {/* Badge + Frequency Readout */}
      <div className="flex items-center gap-1.5 shrink-0">
        <Waves className="w-4 h-4 text-sky-400" />
        <span className="font-mono text-slate-300">{vacComp.designator}</span>
        <span className="font-mono font-bold text-sky-300 tabular-nums min-w-[66px]">
          {formatEngineering(freq, 'Hz', 3)}
        </span>
      </div>

      {/* Log Frequency Slider */}
      <input
        type="range"
        min={0}
        max={1000}
        step={1}
        value={freqToSlider(freq)}
        onChange={(e) => onChangeFrequency(sliderToFreq(Number(e.target.value)))}
        className="w-28 sm:w-36 eda-slider"
        title="对数频率调节 (50Hz ~ 50kHz)"
      />

      {/* Presets */}
      <div className="flex items-center gap-1">
        {PRESETS.map((p) => {
          const active = Math.abs(freq - p.hz) / p.hz < 0.08;
          return (
            <button
              key={p.label}
              onClick={() => onChangeFrequency(p.hz)}
              title={`${p.hint} (${p.label})`}
              className={`px-2 py-0.5 rounded text-xs font-mono border transition-colors ${
                active
                  ? 'bg-sky-500/25 text-sky-200 border-sky-400/60'
                  : 'bg-slate-900 text-slate-300 border-slate-700 hover:text-white hover:border-slate-500'
              }`}
            >
              {p.label}
            </button>
          );
        })}
      </div>

      <div className="h-4 w-px bg-slate-700 hidden sm:block" />

      {/* Waveform Selector */}
      <div className="flex items-center bg-slate-900 rounded p-0.5 border border-slate-700 gap-0.5">
        {WAVEFORMS.map((w) => (
          <button
            key={w.id}
            onClick={() => onChangeWaveform(w.id)}
            className={`px-2 py-0.5 rounded text-xs font-sans transition-colors ${
              waveform === w.id
                ? 'bg-amber-500/25 text-amber-200 font-semibold'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            {waveLabels[w.id]}
          </button>
        ))}
      </div>

      {/* Auto Sweep Toggle */}
      <button
        onClick={onToggleAutoSweep}
        className={`flex items-center gap-1 px-2.5 py-0.5 rounded text-xs font-sans font-semibold border transition-colors ${
          autoSweep
            ? 'bg-emerald-500/25 text-emerald-200 border-emerald-400/60'
            : 'bg-slate-900 text-slate-200 border-slate-600 hover:border-sky-400 hover:text-sky-200'
        }`}
        title={t('sweepTitle')}
      >
        <Activity className="w-3.5 h-3.5" />
        <span>{autoSweep ? t('sweepActive') : t('sweep')}</span>
      </button>

      {/* Safe Web Audio Filter Audition */}
      <div className="flex items-center gap-0.5">
        <button
          onClick={toggleAudio}
          className={`flex items-center gap-1 px-2 py-0.5 rounded text-xs font-sans border transition-colors ${
            audioOn
              ? 'bg-violet-500/25 text-violet-200 border-violet-400/60 font-semibold'
              : 'bg-slate-900 text-slate-300 border-slate-700 hover:text-white'
          }`}
          title={locale === 'en' ? 'Audition filtered audio (muted by default, safely limited)' : '开启浏览器声音实时试听滤波前后变化（默认静音，已限幅保护听力）'}
        >
          {audioOn ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
          <span>{audioOn ? (locale === 'en' ? 'Mute' : '静音') : (locale === 'en' ? 'Audio' : '试听')}</span>
        </button>
        {audioOn && (
          <button
            onClick={() => setAudioTarget((t) => (t === 'vout' ? 'vin' : 'vout'))}
            className="px-1.5 py-0.5 rounded text-xs font-mono bg-slate-900 border border-violet-400/50 text-violet-200 hover:bg-violet-500/20"
            title="点击切换监听 Vin（滤波前）或 Vout（滤波后）"
          >
            {audioTarget === 'vout' ? 'Vout' : 'Vin'}
          </button>
        )}
      </div>

      {/* Live Vout/Vin Ratio */}
      {ratioText && (
        <div
          className="hidden md:flex items-center gap-1.5 px-2 py-0.5 rounded bg-slate-900 border border-slate-700 font-mono text-xs tabular-nums"
          title="当前滚动窗口内 Vout/Vin 峰峰值比例"
        >
          <span className="text-slate-400">Vout/Vin</span>
          <span className="text-cyan-300 font-bold">{ratioText}</span>
        </div>
      )}
    </div>
  );
};
