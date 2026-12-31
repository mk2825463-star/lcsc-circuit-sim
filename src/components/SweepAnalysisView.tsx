import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Play } from 'lucide-react';
import type { CircuitDocument } from '../types/circuit';
import {
  getSweepableParams,
  runParameterSweep,
  runToleranceAnalysis,
  type SweepParamKey,
  type SweepResult,
} from '../engine/sweep';
import { formatEngineering } from '../lcsc/parser';
import { useI18n } from '../i18n';

interface SweepAnalysisViewProps {
  doc: CircuitDocument;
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

export const SweepAnalysisView: React.FC<SweepAnalysisViewProps> = ({ doc }) => {
  const { locale } = useI18n();
  const isEn = locale === 'en';
  const candidates = useMemo(
    () => doc.components.filter((c) => getSweepableParams(c).length > 0),
    [doc.components],
  );
  const probeNames = useMemo(
    () => doc.components.filter((c) => c.type === 'probe').map((c) => c.params.probeName || c.designator),
    [doc.components],
  );

  const [compId, setCompId] = useState<string>(candidates[0]?.id ?? '');
  const [paramKey, setParamKey] = useState<SweepParamKey>('resistance');
  const [analysis, setAnalysis] = useState<'ac' | 'tran'>('ac');
  const [mode, setMode] = useState<'sweep' | 'tolerance'>('sweep');
  const [tolerancePct, setTolerancePct] = useState<number>(5);
  const [probeName, setProbeName] = useState<string>(probeNames[probeNames.length - 1] ?? '');
  const [result, setResult] = useState<SweepResult | null>(null);
  const [chartRef, size] = useContainerSize();

  const activeComp = useMemo(
    () => candidates.find((c) => c.id === compId) ?? candidates[0] ?? null,
    [candidates, compId],
  );
  const paramInfos = useMemo(
    () => (activeComp ? getSweepableParams(activeComp) : []),
    [activeComp],
  );

  useEffect(() => {
    if (activeComp && activeComp.id !== compId) {
      setCompId(activeComp.id);
    }
    if (paramInfos.length > 0 && !paramInfos.some((p) => p.key === paramKey)) {
      setParamKey(paramInfos[0].key);
    }
  }, [activeComp, compId, paramInfos, paramKey]);

  const handleRun = () => {
    if (!activeComp) return;
    const pInfo = paramInfos.find((p) => p.key === paramKey) ?? paramInfos[0];
    if (!pInfo) return;
    if (mode === 'tolerance') {
      setResult(
        runToleranceAnalysis(doc, {
          compId: activeComp.id,
          paramKey: pInfo.key,
          tolerancePct,
          analysis,
          targetProbeName: probeName || undefined,
        }),
      );
    } else {
      setResult(
        runParameterSweep(doc, {
          compId: activeComp.id,
          paramKey: pInfo.key,
          values: pInfo.presets,
          analysis,
          targetProbeName: probeName || undefined,
        }),
      );
    }
  };

  const padL = 62;
  const padR = 18;
  const padT = 16;
  const padB = 28;
  const width = size.w;
  const height = size.h;
  const plotW = Math.max(40, width - padL - padR);
  const plotH = Math.max(40, height - padT - padB);

  const bounds = useMemo(() => {
    if (!result || !result.ok || result.curves.length === 0) return null;
    let xMin = Infinity;
    let xMax = -Infinity;
    let yMin = Infinity;
    let yMax = -Infinity;
    for (const c of result.curves) {
      for (const x of c.xs) {
        const tx = result.analysis === 'ac' ? Math.log10(Math.max(1e-3, x)) : x;
        if (tx < xMin) xMin = tx;
        if (tx > xMax) xMax = tx;
      }
      for (const y of c.ys) {
        if (y > -110 && y < yMin) yMin = y;
        if (y > yMax) yMax = y;
      }
    }
    if (!Number.isFinite(yMin) || !Number.isFinite(yMax) || yMax - yMin < 0.1) {
      yMin = -1;
      yMax = 1;
    } else {
      const p = (yMax - yMin) * 0.1;
      yMin -= p;
      yMax += p;
    }
    return { xMin, xMax: Math.max(xMin + 1e-9, xMax), yMin, yMax };
  }, [result]);

  return (
    <div className="h-full flex min-h-0">
      {/* Main Chart */}
      <div
        ref={chartRef}
        className="relative flex-1 min-w-0 m-2 bg-[#090d16] border border-slate-800 rounded overflow-hidden select-none"
      >
        {!result || !result.ok || !bounds ? (
          <div className="h-full flex items-center justify-center text-xs text-slate-400">
            {result?.error ||
              (isEn
                ? 'Pick a component and analysis type on the right, then click Run to overlay curves.'
                : '在右侧选择元器件与分析类型，点击「执行扫描」叠画对比曲线')}
          </div>
        ) : (
          <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="block">
            {(() => {
              const xOf = (x: number) => {
                const tx = result.analysis === 'ac' ? Math.log10(Math.max(1e-3, x)) : x;
                return padL + ((tx - bounds.xMin) / (bounds.xMax - bounds.xMin)) * plotW;
              };
              const yOf = (y: number) =>
                padT + (1 - (y - bounds.yMin) / Math.max(1e-9, bounds.yMax - bounds.yMin)) * plotH;

              let envelopePath = '';
              if (result.envelope && result.envelope.xs.length > 1) {
                const top = result.envelope.xs.map((x, i) => `${xOf(x).toFixed(1)},${yOf(result.envelope!.maxYs[i]).toFixed(1)}`);
                const bot = result.envelope.xs
                  .slice()
                  .reverse()
                  .map((x, i) => {
                    const origIdx = result.envelope!.xs.length - 1 - i;
                    return `${xOf(x).toFixed(1)},${yOf(result.envelope!.minYs[origIdx]).toFixed(1)}`;
                  });
                envelopePath = `M ${top.join(' L ')} L ${bot.join(' L ')} Z`;
              }

              return (
                <>
                  {/* Y Grid */}
                  {Array.from({ length: 5 }, (_, i) => {
                    const g = i / 4;
                    const y = padT + g * plotH;
                    const val = bounds.yMax - g * (bounds.yMax - bounds.yMin);
                    return (
                      <g key={`sy-${i}`}>
                        <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="#1e293b" strokeWidth={1} />
                        <text x={padL - 8} y={y + 4} textAnchor="end" fontSize={12} fill="#cbd5e1" className="font-mono tabular-nums">
                          {val.toFixed(result.analysis === 'ac' ? 0 : 2)}{result.yLabel}
                        </text>
                      </g>
                    );
                  })}

                  {/* X Grid */}
                  {Array.from({ length: 6 }, (_, i) => {
                    const g = i / 5;
                    const x = padL + g * plotW;
                    const rawTx = bounds.xMin + g * (bounds.xMax - bounds.xMin);
                    const realX = result.analysis === 'ac' ? Math.pow(10, rawTx) : rawTx;
                    return (
                      <g key={`sx-${i}`}>
                        <line x1={x} y1={padT} x2={x} y2={height - padB} stroke="#1e293b" strokeWidth={1} />
                        <text x={x} y={height - 9} textAnchor="middle" fontSize={12} fill="#cbd5e1" className="font-mono tabular-nums">
                          {formatEngineering(realX, result.xLabel, 2)}
                        </text>
                      </g>
                    );
                  })}

                  {/* Envelope Band (Tolerance Analysis) */}
                  {envelopePath && <path d={envelopePath} fill="#38bdf8" opacity={0.14} />}

                  {/* Overlay Curves */}
                  {result.curves.map((c) => {
                    const pts = c.xs
                      .map((x, i) => `${xOf(x).toFixed(1)},${yOf(c.ys[i]).toFixed(1)}`)
                      .join(' ');
                    return (
                      <polyline
                        key={c.label}
                        points={pts}
                        fill="none"
                        stroke={c.color}
                        strokeWidth={2}
                        strokeLinejoin="round"
                      />
                    );
                  })}
                </>
              );
            })()}
          </svg>
        )}
      </div>

      {/* Controls Sidebar */}
      <div className="w-[248px] shrink-0 border-l border-slate-800 p-2 overflow-y-auto space-y-2 text-xs font-sans">
        <div className="flex gap-1 bg-slate-900 p-0.5 rounded border border-slate-800">
          <button
            onClick={() => setMode('sweep')}
            className={`flex-1 py-1 rounded ${mode === 'sweep' ? 'bg-sky-500/20 text-sky-200 font-semibold' : 'text-slate-400'}`}
          >
            {isEn ? 'Param Sweep' : '参数扫描'}
          </button>
          <button
            onClick={() => setMode('tolerance')}
            className={`flex-1 py-1 rounded ${mode === 'tolerance' ? 'bg-amber-500/20 text-amber-200 font-semibold' : 'text-slate-400'}`}
          >
            {isEn ? 'Tolerance' : '容差包络'}
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <select
            value={activeComp?.id ?? ''}
            onChange={(e) => setCompId(e.target.value)}
            className="bg-slate-950 border border-slate-700 rounded px-1.5 py-1 text-slate-100 font-mono"
          >
            {candidates.map((c) => (
              <option key={c.id} value={c.id}>
                {c.designator} ({c.type})
              </option>
            ))}
          </select>
          <select
            value={analysis}
            onChange={(e) => setAnalysis(e.target.value as 'ac' | 'tran')}
            className="bg-slate-950 border border-slate-700 rounded px-1.5 py-1 text-slate-100"
          >
            <option value="ac">{isEn ? 'AC Bode' : 'AC 波特图'}</option>
            <option value="tran">{isEn ? 'Transient' : '瞬态波形'}</option>
          </select>
        </div>

        {probeNames.length > 0 && (
          <select
            value={probeName}
            onChange={(e) => setProbeName(e.target.value)}
            className="w-full bg-slate-950 border border-slate-700 rounded px-1.5 py-1 text-slate-100 font-mono"
          >
            {probeNames.map((n) => (
              <option key={n} value={n}>
                {isEn ? 'Probe' : '观测探针'}: {n}
              </option>
            ))}
          </select>
        )}

        {mode === 'tolerance' && (
          <div className="flex items-center gap-1">
            {[1, 5, 10, 20].map((tol) => (
              <button
                key={tol}
                onClick={() => setTolerancePct(tol)}
                className={`flex-1 py-1 rounded font-mono border ${
                  tolerancePct === tol
                    ? 'bg-amber-500/20 text-amber-200 border-amber-400/50 font-bold'
                    : 'bg-slate-900 text-slate-400 border-slate-700'
                }`}
              >
                ±{tol}%
              </button>
            ))}
          </div>
        )}

        <button
          onClick={handleRun}
          disabled={!activeComp}
          className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded bg-sky-500/25 hover:bg-sky-500/35 border border-sky-400/60 text-sky-100 font-semibold disabled:opacity-40"
        >
          <Play className="w-3.5 h-3.5" />
          <span>{mode === 'sweep' ? (isEn ? 'Run Sweep' : '执行参数扫描') : (isEn ? 'Run Tolerance' : '运行容差分析')}</span>
        </button>

        {result?.ok && (
          <div className="space-y-1 pt-1">
            {result.curves.map((c) => (
              <div
                key={c.label}
                className="flex items-center justify-between gap-1 px-2 py-1 rounded bg-slate-900 border border-slate-800 font-mono text-[11px]"
              >
                <span className="flex items-center gap-1.5 truncate" style={{ color: c.color }}>
                  <span className="w-2.5 h-1 rounded shrink-0" style={{ backgroundColor: c.color }} />
                  {c.label}
                </span>
                <span className="text-slate-300 shrink-0 tabular-nums">
                  {result.analysis === 'ac'
                    ? c.cutoffHz
                      ? `fc ${formatEngineering(c.cutoffHz, 'Hz', 2)}`
                      : `${(c.lowFreqGainDb ?? 0).toFixed(1)}dB`
                    : `Vpp ${(c.vpp ?? 0).toFixed(2)}V`}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
