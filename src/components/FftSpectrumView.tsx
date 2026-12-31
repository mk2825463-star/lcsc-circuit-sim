import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { TransientResult } from '../types/circuit';
import { computeFFT } from '../engine/signalAnalysis';
import { formatEngineering } from '../lcsc/parser';
import { useI18n } from '../i18n';

interface FftSpectrumViewProps {
  result: TransientResult | null;
}

function useContainerSize(): [React.RefObject<HTMLDivElement>, { w: number; h: number }] {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 720, h: 200 });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      const nw = Math.max(200, Math.round(rect.width));
      const nh = Math.max(100, Math.round(rect.height));
      setSize((prev) => (prev.w === nw && prev.h === nh ? prev : { w: nw, h: nh }));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return [ref, size];
}

export const FftSpectrumView: React.FC<FftSpectrumViewProps> = ({ result }) => {
  const { locale } = useI18n();
  const isEn = locale === 'en';
  const [selectedName, setSelectedName] = useState<string>('');
  const [removeDc, setRemoveDc] = useState(true);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [chartRef, size] = useContainerSize();

  const trace = useMemo(() => {
    if (!result || !result.ok || result.traces.length === 0) return null;
    return (
      result.traces.find((t) => t.name === selectedName) ??
      result.traces.find((t) => t.name.toLowerCase() === 'vout') ??
      result.traces[0]
    );
  }, [result, selectedName]);

  const fft = useMemo(() => {
    if (!result || !trace) return null;
    return computeFFT(result.times, trace.values, removeDc);
  }, [result, trace, removeDc]);

  if (!result || !result.ok || !trace || !fft || fft.freqs.length < 4) {
    return (
      <div className="h-full flex items-center justify-center text-xs text-slate-500">
        {isEn
          ? 'Not enough waveform samples for FFT yet. Run transient simulation or wait for live samples.'
          : '暂无足够的波形采样用于 FFT 频谱分析，请先运行瞬态仿真或等待实时采样累积。'}
      </div>
    );
  }

  const padL = 58;
  const padR = 20;
  const padT = 16;
  const padB = 28;
  const width = size.w;
  const height = size.h;
  const plotW = Math.max(40, width - padL - padR);
  const plotH = Math.max(40, height - padT - padB);

  const fMax = fft.freqs[fft.freqs.length - 1] || 1;
  const dbMax = Math.max(10, Math.ceil((Math.max(...fft.magDb) + 5) / 10) * 10);
  const dbMin = Math.min(-60, dbMax - 80);

  const xOf = (f: number) => padL + (f / fMax) * plotW;
  const yOf = (db: number) => padT + (1 - (db - dbMin) / Math.max(1, dbMax - dbMin)) * plotH;

  const yTicks = 4;
  const xTicks = width > 800 ? 6 : 4;

  return (
    <div className="h-full flex min-h-0">
      <div
        ref={chartRef}
        className="relative flex-1 min-w-0 m-2 bg-[#090d16] border border-slate-800 rounded overflow-hidden select-none cursor-crosshair"
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const mx = e.clientX - rect.left;
          const norm = (mx - padL) / plotW;
          if (norm < 0 || norm > 1) {
            setHoverIdx(null);
            return;
          }
          const idx = Math.min(fft.freqs.length - 1, Math.max(0, Math.round(norm * (fft.freqs.length - 1))));
          setHoverIdx(idx);
        }}
        onMouseLeave={() => setHoverIdx(null)}
      >
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="block">
          {/* Y Grid */}
          {Array.from({ length: yTicks + 1 }, (_, i) => {
            const g = i / yTicks;
            const y = padT + g * plotH;
            const db = dbMax - g * (dbMax - dbMin);
            return (
              <g key={`fy-${i}`}>
                <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="#1e293b" strokeWidth={1} />
                <text x={padL - 8} y={y + 4} textAnchor="end" fontSize={12} fill="#cbd5e1" className="font-mono tabular-nums">
                  {db.toFixed(0)}dB
                </text>
              </g>
            );
          })}

          {/* X Grid */}
          {Array.from({ length: xTicks + 1 }, (_, i) => {
            const g = i / xTicks;
            const x = padL + g * plotW;
            const f = g * fMax;
            return (
              <g key={`fx-${i}`}>
                <line x1={x} y1={padT} x2={x} y2={height - padB} stroke="#1e293b" strokeWidth={1} />
                <text x={x} y={height - 9} textAnchor="middle" fontSize={12} fill="#cbd5e1" className="font-mono tabular-nums">
                  {formatEngineering(f, 'Hz', 2)}
                </text>
              </g>
            );
          })}

          {/* Spectrum Bars */}
          {fft.freqs.map((f, i) => {
            const x = xOf(f);
            const y = yOf(Math.max(dbMin, fft.magDb[i]));
            const h = Math.max(0, height - padB - y);
            const bw = Math.max(1.5, Math.min(8, plotW / fft.freqs.length - 0.5));
            const isHover = hoverIdx === i;
            return (
              <rect
                key={i}
                x={x - bw / 2}
                y={y}
                width={bw}
                height={h}
                fill={isHover ? '#fbbf24' : trace.color}
                opacity={isHover ? 1 : 0.78}
                rx={1}
              />
            );
          })}

          {/* Hover vertical cursor */}
          {hoverIdx !== null && fft.freqs[hoverIdx] !== undefined && (
            <line
              x1={xOf(fft.freqs[hoverIdx])}
              y1={padT}
              x2={xOf(fft.freqs[hoverIdx])}
              y2={height - padB}
              stroke="#e2e8f0"
              strokeWidth={1}
              strokeDasharray="3 3"
            />
          )}
        </svg>
      </div>

      {/* FFT Sidebar */}
      <div className="w-[236px] shrink-0 border-l border-slate-800 p-2 overflow-y-auto space-y-2 text-xs font-sans">
        <div className="flex flex-wrap gap-1">
          {result.traces.map((tr) => (
            <button
              key={tr.name}
              onClick={() => setSelectedName(tr.name)}
              className={`px-2 py-0.5 rounded font-mono border ${
                trace.name === tr.name
                  ? 'bg-sky-500/20 text-sky-200 border-sky-400/60 font-bold'
                  : 'bg-slate-900 text-slate-400 border-slate-700 hover:text-slate-200'
              }`}
            >
              {tr.name}
            </button>
          ))}
        </div>

        <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
          <input
            type="checkbox"
            checked={removeDc}
            onChange={(e) => setRemoveDc(e.target.checked)}
            className="accent-sky-400"
          />
          <span>{isEn ? 'DC Removal' : '去直流分量 (DC Removal)'}</span>
        </label>

        {hoverIdx !== null && fft.freqs[hoverIdx] !== undefined && (
          <div className="bg-slate-900 rounded px-2 py-1 border border-slate-700 font-mono text-amber-300">
            {formatEngineering(fft.freqs[hoverIdx], 'Hz', 3)} · {fft.magDb[hoverIdx].toFixed(1)} dB
          </div>
        )}

        <div className="p-2 rounded bg-slate-900 border border-slate-700/80 space-y-1 font-mono">
          <div className="flex justify-between">
            <span className="text-slate-400 font-sans">{isEn ? 'Fundamental f₁' : '基频 f₁'}</span>
            <span className="text-sky-300 font-bold">{formatEngineering(fft.fundamentalHz, 'Hz', 3)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-400 font-sans">{isEn ? 'Fund. Mag' : '基波幅值'}</span>
            <span className="text-emerald-300">{fft.fundamentalDb.toFixed(1)} dB</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-400 font-sans">{isEn ? 'THD' : 'THD 失真'}</span>
            <span className="text-amber-300 font-bold">{fft.thdPct.toFixed(1)}%</span>
          </div>
        </div>

        <div className="space-y-1">
          <div className="text-slate-400 font-semibold">{isEn ? 'Harmonics' : '各次谐波'}</div>
          {fft.harmonics.map((h) => (
            <div
              key={h.order}
              className="flex items-center justify-between px-2 py-1 rounded bg-slate-900/70 border border-slate-800 font-mono tabular-nums"
            >
              <span className="text-slate-300">H{h.order}</span>
              <span className="text-slate-400">{formatEngineering(h.freqHz, 'Hz', 2)}</span>
              <span className="text-cyan-300">{h.magDb.toFixed(1)}dB</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
