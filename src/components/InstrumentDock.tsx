import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  ClipboardCopy,
  Cpu,
  Download,
  FileCode2,
  Maximize2,
  Minimize2,
  PackageCheck,
  RotateCcw,
  ShoppingCart,
  SlidersHorizontal,
  Waves,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { ACResult, CircuitDocument, DCResult, TransientResult, TransientTrace } from '../types/circuit';
import { formatEngineering } from '../lcsc/parser';
import { generateSpiceNetlist } from '../engine/netlist';
import {
  applyTriggerWindow,
  computePhaseDiffDeg,
  computeRms,
  findTraceIntersections,
  interpolateTraceAt,
  type TraceIntersection,
} from '../engine/signalAnalysis';
import { FftSpectrumView } from './FftSpectrumView';
import { SweepAnalysisView } from './SweepAnalysisView';
import { type LiveSimStore, useOptionalLiveSnapshot } from '../sim/liveStore';
import { useBatchSim } from '../sim/useBatchSim';
import { useI18n } from '../i18n';

export type DockTab = 'tran' | 'fft' | 'ac' | 'sweep' | 'dc' | 'bom' | 'spice';

interface InstrumentDockProps {
  doc: CircuitDocument;
  liveStore?: LiveSimStore;
  dcResult?: DCResult | null;
  liveTranResult?: TransientResult | null;
  tranResult?: TransientResult | null;
  acResult?: ACResult | null;
  activeTab: DockTab;
  onChangeTab: (tab: DockTab) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onExportBom: () => void;
}

/**
 * Tracks actual CSS pixel size of a container via ResizeObserver so SVG charts
 * always render at 1:1 native pixel aspect ratio with zero font stretching.
 */
function useContainerSize(): [React.RefObject<HTMLDivElement>, { w: number; h: number }] {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 220 });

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

export const InstrumentDock: React.FC<InstrumentDockProps> = ({
  doc,
  liveStore,
  dcResult: dcResultProp,
  liveTranResult: liveTranResultProp,
  tranResult: tranResultProp,
  acResult: acResultProp,
  activeTab,
  onChangeTab,
  collapsed,
  onToggleCollapse,
  onExportBom,
}) => {
  const { locale, t } = useI18n();
  const isEnGlobal = locale === 'en';
  const [copied, setCopied] = useState(false);
  const [scopeSource, setScopeSource] = useState<'live' | 'shot'>('live');
  const [ordering, setOrdering] = useState(false);
  const [orderMsg, setOrderMsg] = useState<string | null>(null);
  const [dockHeight, setDockHeight] = useState<number>(280);
  const [maximized, setMaximized] = useState<boolean>(false);
  const prevHeightRef = useRef<number>(280);

  const storeLive = useOptionalLiveSnapshot(liveStore);
  const dcResult = storeLive ? storeLive.dcSnapshot : (dcResultProp ?? null);
  const liveTranResult = storeLive ? storeLive.liveTranResult : (liveTranResultProp ?? null);

  const needTran =
    (!collapsed && (activeTab === 'tran' || activeTab === 'fft') && scopeSource === 'shot') ||
    doc.simConfig.mode === 'tran';
  const needAc = (!collapsed && activeTab === 'ac') || doc.simConfig.mode === 'ac';

  const batch = useBatchSim(doc, { needTran, needAc });
  const tranResult = tranResultProp ?? batch.tranResult;
  const acResult = acResultProp ?? batch.acResult;

  const handleResizeStart = useCallback(
    (e: React.MouseEvent) => {
      if (collapsed) return;
      e.preventDefault();
      const startY = e.clientY;
      const startH = maximized ? Math.round(window.innerHeight * 0.65) : dockHeight;
      setMaximized(false);

      const onMove = (ev: MouseEvent) => {
        const delta = startY - ev.clientY;
        const maxH = Math.max(240, Math.round(window.innerHeight * 0.78));
        const nextH = Math.min(maxH, Math.max(170, startH + delta));
        setDockHeight(nextH);
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [collapsed, dockHeight, maximized],
  );

  const toggleMaximize = useCallback(() => {
    if (collapsed) onToggleCollapse();
    setMaximized((prev) => {
      if (!prev) {
        prevHeightRef.current = dockHeight;
        return true;
      }
      setDockHeight(prevHeightRef.current);
      return false;
    });
  }, [collapsed, dockHeight, onToggleCollapse]);

  const spiceText = useMemo(() => {
    if (activeTab !== 'spice') return '';
    return generateSpiceNetlist(doc);
  }, [doc, activeTab]);

  const bomRows = useMemo(() => {
    const map = new Map<
      string,
      {
        lcscCode: string;
        mpn: string;
        name: string;
        pkg: string;
        unitPrice: number;
        qty: number;
        designators: string[];
        url?: string;
      }
    >();
    for (const c of doc.components) {
      if (!c.lcsc || c.lcsc.source === 'virtual') continue;
      const key = c.lcsc.lcscCode;
      const existing = map.get(key);
      if (existing) {
        existing.qty += 1;
        existing.designators.push(c.designator);
      } else {
        map.set(key, {
          lcscCode: c.lcsc.lcscCode,
          mpn: c.lcsc.mpn,
          name: c.lcsc.name,
          pkg: c.lcsc.package,
          unitPrice: c.lcsc.priceCny,
          qty: 1,
          designators: [c.designator],
          url: c.lcsc.lcscUrl,
        });
      }
    }
    return Array.from(map.values());
  }, [doc.components]);

  const totalCost = bomRows.reduce((s, r) => s + r.unitPrice * r.qty, 0);

  const tabs: Array<{ id: DockTab; label: string; icon: React.ReactNode }> = [
    { id: 'tran', label: t('dockTran'), icon: <Activity className="w-3.5 h-3.5" /> },
    { id: 'fft', label: t('dockFft'), icon: <Waves className="w-3.5 h-3.5" /> },
    { id: 'ac', label: t('dockAc'), icon: <Waves className="w-3.5 h-3.5" /> },
    { id: 'sweep', label: t('dockSweep'), icon: <SlidersHorizontal className="w-3.5 h-3.5" /> },
    { id: 'dc', label: t('dockDc'), icon: <Cpu className="w-3.5 h-3.5" /> },
    { id: 'bom', label: `${t('dockBom')} (${bomRows.length})`, icon: <PackageCheck className="w-3.5 h-3.5" /> },
    { id: 'spice', label: t('dockSpice'), icon: <FileCode2 className="w-3.5 h-3.5" /> },
  ];

  const handleCopySpice = async () => {
    try {
      await navigator.clipboard.writeText(spiceText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore
    }
  };

  const handlePreOrder = async () => {
    if (bomRows.length === 0) return;
    setOrdering(true);
    setOrderMsg(null);
    try {
      const res = await fetch('/api/lcsc/preorder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          products: bomRows.map((r) => ({ product_code: r.lcscCode, purchase_number: r.qty })),
        }),
      });
      const data = await res.json();
      if (res.status === 401 || data?.needsAuth) {
        setOrderMsg(isEnGlobal ? 'Please sign in to LCSC OAuth first' : '请先点击左侧「立创官方登录」完成授权');
        window.open('/api/lcsc/oauth/start', 'lcsc_oauth', 'width=560,height=680');
      } else if (data?.ok && data.pcUrl) {
        window.open(data.pcUrl, '_blank', 'noopener,noreferrer');
        setOrderMsg(isEnGlobal ? 'Opened LCSC pre-order page' : '已在新标签打开立创现货下单页');
      } else {
        setOrderMsg(data?.error || (isEnGlobal ? 'Failed to create order link' : '生成下单链接失败'));
      }
    } catch {
      setOrderMsg(isEnGlobal ? 'Order link failed; check proxy' : '下单链接生成失败，请检查代理');
    } finally {
      setOrdering(false);
    }
  };

  const handleDownloadSpice = () => {
    const blob = new Blob([spiceText], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${doc.id || 'circuit'}.cir`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const effectiveStyle: React.CSSProperties = collapsed
    ? { height: 36 }
    : maximized
      ? { height: '65vh' }
      : { height: dockHeight };

  return (
    <section
      style={effectiveStyle}
      className="relative shrink-0 bg-[#0f1623] border-t border-slate-800 flex flex-col"
    >
      {/* Top Drag-Resize Handle */}
      {!collapsed && (
        <div
          onMouseDown={handleResizeStart}
          title={isEnGlobal ? 'Drag to resize instrument dock' : '上下拖动调整仪器栏高度'}
          className="absolute -top-1 left-0 right-0 h-2 cursor-row-resize z-20 group flex items-center justify-center"
        >
          <div className="w-16 h-1 rounded-full bg-slate-700/0 group-hover:bg-sky-400/70 transition-colors" />
        </div>
      )}

      {/* Tab Bar */}
      <div className="h-9 shrink-0 px-2 flex items-center justify-between border-b border-slate-800/80 bg-[#111827]">
        <div className="flex items-center gap-1 overflow-x-auto">
          {tabs.map((t) => (
            <button
              key={t.id}
              onClick={() => {
                onChangeTab(t.id);
                if (collapsed) onToggleCollapse();
              }}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap transition-colors ${
                activeTab === t.id && !collapsed
                  ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {(activeTab === 'tran' || activeTab === 'ac') && !collapsed && (
            <span className="hidden lg:inline text-xs text-slate-300 mr-2">
              {isEnGlobal
                ? 'Scroll: Zoom X · Shift+Scroll: Zoom Y · Drag: Pan · Dbl-click: Reset'
                : '滚轮缩放时间/频率 · Shift+滚轮缩放幅值 · 拖动平移 · 双击还原'}
            </span>
          )}
          <button
            onClick={toggleMaximize}
            className="p-1 text-slate-400 hover:text-sky-300 rounded hover:bg-slate-800"
            title={maximized ? (isEnGlobal ? 'Restore height' : '还原高度') : (isEnGlobal ? 'Maximize dock' : '放大仪器栏')}
          >
            {maximized ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
          <button
            onClick={onToggleCollapse}
            className="p-1 text-slate-400 hover:text-slate-200 rounded hover:bg-slate-800"
            title={collapsed ? t('expandDock') : t('collapseDock')}
          >
            {collapsed ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Body */}
      {!collapsed && (
        <div className="flex-1 min-h-0 overflow-hidden">
          {activeTab === 'tran' && (
            <OscilloscopeView
              result={scopeSource === 'live' ? liveTranResult : tranResult}
              scopeSource={scopeSource}
              onChangeScopeSource={setScopeSource}
              busy={scopeSource === 'shot' && batch.tranBusy}
            />
          )}
          {activeTab === 'fft' && (
            <FftSpectrumView result={scopeSource === 'live' ? liveTranResult : tranResult} />
          )}
          {activeTab === 'ac' && <BodePlotView result={acResult} busy={batch.acBusy} />}
          {activeTab === 'sweep' && <SweepAnalysisView doc={doc} />}
          {activeTab === 'dc' && <DCOpView result={dcResult} />}
          {activeTab === 'bom' && (
            <div className="h-full flex flex-col p-2 min-h-0">
              <div className="flex items-center justify-between mb-1.5 text-xs">
                <div className="text-slate-300">
                  {t('bomCountPrefix')}{' '}
                  <span className="font-mono text-sky-300 font-bold">
                    {bomRows.reduce((s, r) => s + r.qty, 0)}
                  </span>{' '}
                  {t('bomCountSuffix')}
                  <span className="font-mono text-amber-300 font-bold ml-1">
                    {locale === 'en' ? `$${(totalCost / 7.2).toFixed(3)}` : `¥${totalCost.toFixed(3)}`}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {orderMsg && (
                    <span className="text-xs font-sans text-emerald-300">{orderMsg}</span>
                  )}
                  <button
                    onClick={handlePreOrder}
                    disabled={ordering || bomRows.length === 0}
                    className="flex items-center gap-1 px-2.5 py-1 rounded text-xs font-sans font-bold bg-emerald-500/20 text-emerald-200 border border-emerald-400/50 hover:bg-emerald-500/30 disabled:opacity-50"
                  >
                    <ShoppingCart className="w-3.5 h-3.5" /> {ordering ? t('bomOrdering') : t('bomOrderBtn')}
                  </button>
                  <button
                    onClick={onExportBom}
                    className="flex items-center gap-1 px-2.5 py-1 rounded text-xs font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/30 hover:bg-amber-500/25"
                  >
                    <Download className="w-3 h-3" /> {t('bomExportCsv')}
                  </button>
                </div>
              </div>
              <div className="flex-1 overflow-y-auto rounded border border-slate-800">
                <table className="w-full text-[0.8125rem] font-mono">
                  <thead className="bg-slate-900 text-slate-400 sticky top-0">
                    <tr>
                      <th className="text-left px-2.5 py-1.5">{locale === 'en' ? 'Part Code' : '立创编号'}</th>
                      <th className="text-left px-2.5 py-1.5">{locale === 'en' ? 'Ref' : '位号'}</th>
                      <th className="text-left px-2.5 py-1.5">{locale === 'en' ? 'MPN' : '型号'}</th>
                      <th className="text-left px-2.5 py-1.5">{locale === 'en' ? 'Package' : '封装'}</th>
                      <th className="text-right px-2.5 py-1.5">{locale === 'en' ? 'Qty' : '用量'}</th>
                      <th className="text-right px-2.5 py-1.5">{locale === 'en' ? 'Subtotal ($)' : '小计 (¥)'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80">
                    {bomRows.map((row) => (
                      <tr key={row.lcscCode} className="hover:bg-slate-800/40">
                        <td className="px-2.5 py-1.5 text-amber-300 font-bold">
                          {row.url ? (
                            <a href={row.url} target="_blank" rel="noreferrer" className="hover:underline">
                              {row.lcscCode}
                            </a>
                          ) : (
                            row.lcscCode
                          )}
                        </td>
                        <td className="px-2.5 py-1.5 text-slate-200">{row.designators.join(', ')}</td>
                        <td className="px-2.5 py-1.5 text-slate-300 font-sans">{row.mpn}</td>
                        <td className="px-2.5 py-1.5 text-slate-400">{row.pkg}</td>
                        <td className="px-2.5 py-1.5 text-right text-sky-300">{row.qty}</td>
                        <td className="px-2.5 py-1.5 text-right text-emerald-300 tabular-nums">
                          {(row.unitPrice * row.qty).toFixed(4)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {activeTab === 'spice' && (
            <div className="h-full flex flex-col p-2 min-h-0">
              <div className="flex items-center justify-end gap-2 mb-1.5">
                <button
                  onClick={handleCopySpice}
                  className="flex items-center gap-1 px-2 py-0.5 rounded text-xs bg-slate-800 text-slate-200 hover:bg-slate-700"
                >
                  <ClipboardCopy className="w-3 h-3" /> {copied ? (isEnGlobal ? 'Copied' : '已复制') : (isEnGlobal ? 'Copy Netlist' : '复制网表')}
                </button>
                <button
                  onClick={handleDownloadSpice}
                  className="flex items-center gap-1 px-2 py-0.5 rounded text-xs bg-sky-500/20 text-sky-300 border border-sky-500/30 hover:bg-sky-500/30"
                >
                  <Download className="w-3 h-3" /> {isEnGlobal ? 'Download .cir' : '下载 .cir'}
                </button>
              </div>
              <pre className="flex-1 overflow-auto bg-[#0b0f17] border border-slate-800 rounded p-2.5 text-xs font-mono text-cyan-200/90 leading-relaxed select-text">
                {spiceText}
              </pre>
            </div>
          )}
        </div>
      )}
    </section>
  );
};

/* =================== OSCILLOSCOPE =================== */
function computeTraceYRange(min: number, max: number): { min: number; max: number } {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: -1, max: 1 };
  const span = max - min;
  if (span < 1e-6) {
    const pad = Math.max(0.05, Math.abs(min) * 0.1 || 0.5);
    return { min: min - pad, max: max + pad };
  }
  const pad = span * 0.15;
  return { min: min - pad, max: max + pad };
}

function formatAxisVolt(v: number, span: number): string {
  if (Math.abs(v) < 0.1 && span < 0.2) {
    return formatEngineering(v, 'V', 3);
  }
  if (span < 0.02) return `${v.toFixed(4)}V`;
  if (span < 0.5) return `${v.toFixed(3)}V`;
  return `${v.toFixed(2)}V`;
}

const OscilloscopeView: React.FC<{
  result: TransientResult | null;
  scopeSource: 'live' | 'shot';
  onChangeScopeSource: (src: 'live' | 'shot') => void;
  busy?: boolean;
}> = ({ result, scopeSource, onChangeScopeSource, busy = false }) => {
  const { locale, t } = useI18n();
  const isEn = locale === 'en';
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [splitChannels, setSplitChannels] = useState<boolean>(false);
  const [acCoupling, setAcCoupling] = useState<boolean>(false);
  const [hoverT, setHoverT] = useState<number | null>(null);
  const [snappedHit, setSnappedHit] = useState<TraceIntersection | null>(null);
  const [pinned, setPinned] = useState<{ t: number; hit: TraceIntersection | null } | null>(null);
  const [chartRef, size] = useContainerSize();

  // Trigger state (Item 1)
  const [trigMode, setTrigMode] = useState<'auto' | 'rising' | 'falling'>('auto');
  const [trigCh, setTrigCh] = useState<string>('');
  const [trigLevel, setTrigLevel] = useState<number>(0);

  // Dual cursor state (Item 1)
  const [cursorsOn, setCursorsOn] = useState<boolean>(false);
  const [cursorNorm1, setCursorNorm1] = useState<number>(0.25);
  const [cursorNorm2, setCursorNorm2] = useState<number>(0.65);

  // Current trace & differential voltage state (Item 2)
  const [enabledCurrents, setEnabledCurrents] = useState<Set<string>>(new Set());
  const [diffA, setDiffA] = useState<string>('');
  const [diffB, setDiffB] = useState<string>('');

  // Interactive zoom/pan state:
  const [xZoom, setXZoom] = useState(1);
  const [xPanFromRight, setXPanFromRight] = useState(0);
  const [yRange, setYRange] = useState<{ min: number; max: number } | null>(null);

  const dragRef = useRef<{
    kind: 'pan' | 'c1' | 'c2';
    startX: number;
    startY: number;
    origPan: number;
    origYRange: { min: number; max: number };
    moved: boolean;
  } | null>(null);

  const padL = 62;
  const padR = enabledCurrents.size > 0 ? 58 : 18;
  const padT = 14;
  const padB = 28;
  const width = size.w;
  const height = size.h;
  const plotW = Math.max(40, width - padL - padR);
  const plotH = Math.max(40, height - padT - padB);

  const activeTrigCh = trigCh || result?.traces[0]?.name || '';
  const trigWindow = useMemo(() => {
    if (!result || !result.ok) {
      return { times: [], traces: [] as TransientTrace[], currentTraces: [] as TransientTrace[], triggered: false };
    }
    return applyTriggerWindow(
      result.times,
      result.traces,
      result.currentTraces ?? [],
      {
        enabled: trigMode !== 'auto',
        channelName: activeTrigCh,
        edge: trigMode === 'falling' ? 'falling' : 'rising',
        level: trigLevel,
      },
    );
  }, [result, trigMode, activeTrigCh, trigLevel]);

  const dispTimes = trigWindow.times;
  const dispVoltageTraces = useMemo(() => {
    const base = trigWindow.traces.slice();
    if (diffA && diffB && diffA !== diffB) {
      const ta = base.find((t) => t.name === diffA);
      const tb = base.find((t) => t.name === diffB);
      if (ta && tb) {
        const vals = ta.values.map((v, i) => v - (tb.values[i] ?? 0));
        let min = Infinity;
        let max = -Infinity;
        let sum = 0;
        for (const v of vals) {
          if (v < min) min = v;
          if (v > max) max = v;
          sum += v;
        }
        if (!Number.isFinite(min)) min = 0;
        if (!Number.isFinite(max)) max = 0;
        base.push({
          name: `ΔV(${diffA}-${diffB})`,
          color: '#e879f9',
          nodeId: -2,
          values: vals,
          stats: { min, max, vpp: max - min, avg: vals.length > 0 ? sum / vals.length : 0 },
          unit: 'V',
          rms: computeRms(vals),
        });
      }
    }
    return base;
  }, [trigWindow.traces, diffA, diffB]);

  const dispCurrentTraces = useMemo(
    () => trigWindow.currentTraces.filter((t) => enabledCurrents.has(t.name)),
    [trigWindow.currentTraces, enabledCurrents],
  );

  const tFullMin = dispTimes[0] ?? 0;
  const tFullMax = dispTimes[(dispTimes.length || 1) - 1] ?? 1;
  const tFullSpan = Math.max(1e-12, tFullMax - tFullMin);

  const visibleTraces = useMemo(
    () => dispVoltageTraces.filter((t) => !hidden.has(t.name)),
    [dispVoltageTraces, hidden],
  );

  // Apply AC coupling (DC removal) for visual inspection when toggled
  const plottedTraces = useMemo(() => {
    if (!acCoupling) return visibleTraces;
    return visibleTraces.map((tr) => {
      const dc = tr.stats.avg;
      const values = tr.values.map((v) => v - dc);
      return {
        ...tr,
        values,
        stats: {
          min: tr.stats.min - dc,
          max: tr.stats.max - dc,
          vpp: tr.stats.vpp,
          avg: 0,
        },
        rms: computeRms(values),
      };
    });
  }, [visibleTraces, acCoupling]);

  // Auto Y bounds from plotted voltage traces (supports millivolt small signals)
  const autoY = useMemo(() => {
    let min = Infinity;
    let max = -Infinity;
    const pool = plottedTraces.length > 0 ? plottedTraces : dispVoltageTraces;
    for (const tr of pool) {
      if (tr.stats.min < min) min = tr.stats.min;
      if (tr.stats.max > max) max = tr.stats.max;
    }
    return computeTraceYRange(min, max);
  }, [dispVoltageTraces, plottedTraces]);

  // Auto Y bounds for current traces (auto-ranges nA / µA / mA / A)
  const currentY = useMemo(() => {
    let min = Infinity;
    let max = -Infinity;
    for (const tr of dispCurrentTraces) {
      if (tr.stats.min < min) min = tr.stats.min;
      if (tr.stats.max > max) max = tr.stats.max;
    }
    if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: -0.01, max: 0.01 };
    const maxAbs = Math.max(Math.abs(min), Math.abs(max));
    if (Math.abs(max - min) < Math.max(1e-12, maxAbs * 0.02)) {
      const half = Math.max(1e-9, maxAbs * 0.25);
      return { min: min - half, max: max + half };
    }
    const pad = (max - min) * 0.14;
    return { min: min - pad, max: max + pad };
  }, [dispCurrentTraces]);

  const phaseDiffDeg = useMemo(() => {
    if (visibleTraces.length < 2) return null;
    return computePhaseDiffDeg(dispTimes, visibleTraces[0].values, visibleTraces[1].values);
  }, [dispTimes, visibleTraces]);

  const activeY = yRange ?? autoY;
  const tSpan = tFullSpan / xZoom;
  const maxPan = Math.max(0, tFullSpan - tSpan);
  const clampedPan = Math.min(maxPan, Math.max(0, xPanFromRight));
  const tMax = tFullMax - clampedPan;
  const tMin = tMax - tSpan;

  const resetZoom = useCallback(() => {
    setXZoom(1);
    setXPanFromRight(0);
    setYRange(null);
    setPinned(null);
  }, []);

  const useSplitLanes = splitChannels && plottedTraces.length > 1;
  const intersections = useMemo(
    () => (useSplitLanes ? [] : findTraceIntersections(dispTimes, plottedTraces, tMin, tMax)),
    [useSplitLanes, dispTimes, plottedTraces, tMin, tMax],
  );

  // Native non-passive wheel listener so page never scrolls
  const stateRef = useRef({ xZoom, tFullSpan, tSpan, clampedPan, activeY, plotW, plotH, padL, padT });
  stateRef.current = { xZoom, tFullSpan, tSpan, clampedPan, activeY, plotW, plotH, padL, padT };

  useEffect(() => {
    const el = chartRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const rect = el.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const st = stateRef.current;
      const factor = e.deltaY > 0 ? 1.18 : 1 / 1.18;

      if (e.shiftKey || mx < st.padL) {
        // Y-axis (voltage) zoom centered at cursor Y
        const normY = Math.min(1, Math.max(0, 1 - (my - st.padT) / st.plotH));
        const curSpan = st.activeY.max - st.activeY.min;
        const pivotV = st.activeY.min + normY * curSpan;
        const nextSpan = Math.min(500, Math.max(1e-4, curSpan * factor));
        setYRange({
          min: pivotV - normY * nextSpan,
          max: pivotV + (1 - normY) * nextSpan,
        });
      } else {
        // X-axis (time) zoom centered at cursor X
        const normX = Math.min(1, Math.max(0, (mx - st.padL) / st.plotW));
        const nextZoom = Math.min(20, Math.max(1, st.xZoom / factor));
        const nextSpan = st.tFullSpan / nextZoom;
        // Distance from right edge to pivot stays fixed relative to mouse X
        const pivotDistFromRight = st.clampedPan + (1 - normX) * st.tSpan;
        const nextPan = Math.max(
          0,
          Math.min(Math.max(0, st.tFullSpan - nextSpan), pivotDistFromRight - (1 - normX) * nextSpan),
        );
        setXZoom(nextZoom);
        setXPanFromRight(nextZoom <= 1.001 ? 0 : nextPan);
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [chartRef]);

  if (!result || !result.ok || result.traces.length === 0) {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
        <div>
          {busy
            ? t('scopeTranBusyMsg')
            : result?.error || t('scopeTranEmpty')}
        </div>
        <div className="flex gap-1">
          <button
            onClick={() => onChangeScopeSource('live')}
            className={`px-2 py-0.5 rounded text-xs border ${
              scopeSource === 'live'
                ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                : 'bg-slate-900 text-slate-400 border-slate-700'
            }`}
          >
            {isEn ? 'Live' : '实时滚动'}
          </button>
          <button
            onClick={() => onChangeScopeSource('shot')}
            className={`px-2 py-0.5 rounded text-xs border ${
              scopeSource === 'shot'
                ? 'bg-sky-500/20 text-sky-300 border-sky-500/40'
                : 'bg-slate-900 text-slate-400 border-slate-700'
            }`}
          >
            {t('scopeShot')}
          </button>
        </div>
      </div>
    );
  }

  const xOf = (t: number) => padL + ((t - tMin) / Math.max(1e-12, tMax - tMin)) * plotW;
  const yOf = (v: number) => padT + (1 - (v - activeY.min) / Math.max(1e-9, activeY.max - activeY.min)) * plotH;
  const yOfCur = (a: number) => padT + (1 - (a - currentY.min) / Math.max(1e-9, currentY.max - currentY.min)) * plotH;

  const toggleTrace = (name: string) => {
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const toggleCurrentTrace = (name: string) => {
    setEnabledCurrents((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const sampleAtNorm = (norm: number): { t: number } => {
    const t = tMin + Math.min(1, Math.max(0, norm)) * (tMax - tMin);
    return { t };
  };

  const c1Sample = sampleAtNorm(cursorNorm1);
  const c2Sample = sampleAtNorm(cursorNorm2);
  const cDt = Math.abs(c2Sample.t - c1Sample.t);
  const cFreq = cDt > 1e-12 ? 1 / cDt : 0;
  const primaryTrace = plottedTraces[0] ?? dispVoltageTraces[0];

  const laneGap = 6;
  const laneCount = useSplitLanes ? plottedTraces.length : 1;
  const laneH = (plotH - laneGap * (laneCount - 1)) / Math.max(1, laneCount);

  const inspectT = hoverT ?? pinned?.t ?? null;
  const inspectHit = hoverT !== null ? snappedHit : pinned?.hit ?? null;
  const inspectIsPinned = hoverT === null && pinned !== null;

  const yTickCount = height > 320 ? 6 : 4;
  const xTickCount = width > 900 ? 8 : 5;
  const isZoomed = xZoom > 1.02 || yRange !== null;

  const findNearestIntersection = (mx: number, my: number): TraceIntersection | null => {
    let best: TraceIntersection | null = null;
    let bestScore = Infinity;
    for (const ix of intersections) {
      const dx = Math.abs(xOf(ix.t) - mx);
      const dy = Math.abs(yOf(ix.v) - my);
      const dist = Math.hypot(dx, dy);
      if (dist <= 14 || (dx <= 8 && dy <= 28)) {
        const score = Math.min(dist, dx + dy * 0.25);
        if (score < bestScore) {
          bestScore = score;
          best = ix;
        }
      }
    }
    return best;
  };

  return (
    <div className="h-full flex min-h-0">
      {/* Main Chart */}
      <div
        ref={chartRef}
        className="relative flex-1 min-w-0 m-2 bg-[#090d16] border border-slate-800 rounded overflow-hidden select-none cursor-crosshair"
        onDoubleClick={resetZoom}
        onMouseDown={(e) => {
          if (e.button !== 0) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const mx = e.clientX - rect.left;
          if (cursorsOn) {
            const x1 = padL + cursorNorm1 * plotW;
            const x2 = padL + cursorNorm2 * plotW;
            if (Math.abs(mx - x1) < 10) {
              dragRef.current = { kind: 'c1', startX: e.clientX, startY: e.clientY, origPan: clampedPan, origYRange: { ...activeY }, moved: false };
              return;
            }
            if (Math.abs(mx - x2) < 10) {
              dragRef.current = { kind: 'c2', startX: e.clientX, startY: e.clientY, origPan: clampedPan, origYRange: { ...activeY }, moved: false };
              return;
            }
          }
          dragRef.current = {
            kind: 'pan',
            startX: e.clientX,
            startY: e.clientY,
            origPan: clampedPan,
            origYRange: { ...activeY },
            moved: false,
          };
        }}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const mx = e.clientX - rect.left;
          const my = e.clientY - rect.top;
          const drag = dragRef.current;
          if (drag && (Math.abs(e.clientX - drag.startX) > 2 || Math.abs(e.clientY - drag.startY) > 2)) {
            drag.moved = true;
          }
          if (drag?.kind === 'c1' || drag?.kind === 'c2') {
            let nextNorm = Math.min(1, Math.max(0, (mx - padL) / plotW));
            for (const ix of intersections) {
              if (Math.abs(xOf(ix.t) - mx) <= 8) {
                nextNorm = Math.min(1, Math.max(0, (ix.t - tMin) / Math.max(1e-12, tMax - tMin)));
                break;
              }
            }
            if (drag.kind === 'c1') setCursorNorm1(nextNorm);
            else setCursorNorm2(nextNorm);
            return;
          }
          if (drag && drag.kind === 'pan' && (xZoom > 1.02 || yRange !== null)) {
            const dx = e.clientX - drag.startX;
            const dy = e.clientY - drag.startY;
            if (Math.abs(dx) > 2 || Math.abs(dy) > 2) {
              const dtPan = (dx / plotW) * tSpan;
              setXPanFromRight(Math.max(0, Math.min(maxPan, drag.origPan + dtPan)));
              if (yRange !== null) {
                const dv = (dy / plotH) * (drag.origYRange.max - drag.origYRange.min);
                setYRange({ min: drag.origYRange.min + dv, max: drag.origYRange.max + dv });
              }
              return;
            }
          }
          const norm = (mx - padL) / plotW;
          if (norm < 0 || norm > 1) {
            setHoverT(null);
            setSnappedHit(null);
          } else {
            const hit = findNearestIntersection(mx, my);
            if (hit) {
              setHoverT(hit.t);
              setSnappedHit(hit);
            } else {
              setHoverT(tMin + norm * (tMax - tMin));
              setSnappedHit(null);
            }
          }
        }}
        onMouseUp={() => {
          const drag = dragRef.current;
          if (drag && drag.kind === 'pan' && !drag.moved && hoverT !== null) {
            if (pinned && snappedHit === null && !pinned.hit && Math.abs(pinned.t - hoverT) < tSpan * 0.02) {
              setPinned(null);
            } else if (
              pinned?.hit &&
              snappedHit &&
              pinned.hit.traceA === snappedHit.traceA &&
              pinned.hit.traceB === snappedHit.traceB &&
              Math.abs(pinned.hit.t - snappedHit.t) < tSpan * 0.01
            ) {
              setPinned(null);
            } else {
              setPinned({ t: hoverT, hit: snappedHit });
            }
          }
          dragRef.current = null;
        }}
        onMouseLeave={() => {
          dragRef.current = null;
          setHoverT(null);
          setSnappedHit(null);
        }}
      >
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="block">
          <defs>
            <clipPath id="osc-plot-clip">
              <rect x={padL} y={padT} width={plotW} height={plotH} />
            </clipPath>
          </defs>

          {/* Horizontal Y grid (shared axis or independent split lanes) */}
          {!useSplitLanes &&
            Array.from({ length: yTickCount + 1 }, (_, idx) => {
              const g = idx / yTickCount;
              const y = padT + g * plotH;
              const spanY = activeY.max - activeY.min;
              const v = activeY.max - g * spanY;
              const curA = currentY.max - g * (currentY.max - currentY.min);
              return (
                <g key={`hy-${idx}`}>
                  <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="#1e293b" strokeWidth={1} />
                  <text
                    x={padL - 8}
                    y={y + 4}
                    textAnchor="end"
                    fontSize={11.5}
                    fill="#cbd5e1"
                    className="font-mono tabular-nums"
                  >
                    {formatAxisVolt(v, spanY)}
                  </text>
                  {dispCurrentTraces.length > 0 && (
                    <text
                      x={width - padR + 6}
                      y={y + 4}
                      textAnchor="start"
                      fontSize={11}
                      fill="#fb7185"
                      className="font-mono tabular-nums"
                    >
                      {formatEngineering(curA, 'A', 3)}
                    </text>
                  )}
                </g>
              );
            })}

          {useSplitLanes &&
            plottedTraces.map((tr, laneIdx) => {
              const topY = padT + laneIdx * (laneH + laneGap);
              const midY = topY + laneH / 2;
              const botY = topY + laneH;
              const lr = computeTraceYRange(tr.stats.min, tr.stats.max);
              const spanL = lr.max - lr.min;
              return (
                <g key={`lane-grid-${tr.name}`}>
                  <rect
                    x={padL}
                    y={topY}
                    width={plotW}
                    height={laneH}
                    fill="rgba(15,23,42,0.45)"
                    stroke="#1e293b"
                    strokeWidth={1}
                  />
                  <line
                    x1={padL}
                    y1={midY}
                    x2={width - padR}
                    y2={midY}
                    stroke="#1e293b"
                    strokeWidth={1}
                    strokeDasharray="3 3"
                  />
                  <text
                    x={padL - 6}
                    y={topY + 10}
                    textAnchor="end"
                    fontSize={10}
                    fill={tr.color}
                    className="font-mono tabular-nums"
                  >
                    {formatAxisVolt(lr.max, spanL)}
                  </text>
                  <text
                    x={padL - 6}
                    y={botY - 2}
                    textAnchor="end"
                    fontSize={10}
                    fill={tr.color}
                    className="font-mono tabular-nums"
                    opacity={0.85}
                  >
                    {formatAxisVolt(lr.min, spanL)}
                  </text>
                  <text
                    x={padL + 6}
                    y={topY + 12}
                    fontSize={10}
                    fontWeight={600}
                    fill={tr.color}
                    className="font-mono"
                  >
                    {tr.name}
                    {acCoupling ? ' (AC)' : ''} · Vpp {formatEngineering(tr.stats.vpp, 'V', 2)}
                  </text>
                </g>
              );
            })}

          {/* 0V Highlight (shared mode only) */}
          {!useSplitLanes && activeY.min < 0 && activeY.max > 0 && (
            <line
              x1={padL}
              y1={yOf(0)}
              x2={width - padR}
              y2={yOf(0)}
              stroke="#334155"
              strokeWidth={1.2}
              strokeDasharray="4 4"
            />
          )}

          {/* Trigger Level Line (shared mode only) */}
          {!useSplitLanes && trigMode !== 'auto' && trigLevel >= activeY.min && trigLevel <= activeY.max && (
            <line
              x1={padL}
              y1={yOf(trigLevel)}
              x2={width - padR}
              y2={yOf(trigLevel)}
              stroke="#fbbf24"
              strokeWidth={1}
              strokeDasharray="6 4"
              opacity={0.75}
            />
          )}

          {/* Vertical X grid */}
          {Array.from({ length: xTickCount + 1 }, (_, idx) => {
            const g = idx / xTickCount;
            const x = padL + g * plotW;
            const t = tMin + g * (tMax - tMin);
            return (
              <g key={`vx-${idx}`}>
                <line x1={x} y1={padT} x2={x} y2={height - padB} stroke="#1e293b" strokeWidth={1} />
                <text
                  x={x}
                  y={height - 9}
                  textAnchor="middle"
                  fontSize={12}
                  fill="#cbd5e1"
                  className="font-mono tabular-nums"
                >
                  {formatEngineering(t, 's', 3)}
                </text>
              </g>
            );
          })}

          {/* Clipped traces */}
          <g clipPath="url(#osc-plot-clip)">
            {plottedTraces.map((tr, laneIdx) => {
              const yMap = useSplitLanes
                ? (() => {
                    const topY = padT + laneIdx * (laneH + laneGap);
                    const lr = computeTraceYRange(tr.stats.min, tr.stats.max);
                    const denom = Math.max(1e-9, lr.max - lr.min);
                    return (v: number) => topY + (1 - (v - lr.min) / denom) * laneH;
                  })()
                : yOf;
              const pts = tr.values
                .map((v, i) => `${xOf(dispTimes[i]).toFixed(1)},${yMap(v).toFixed(1)}`)
                .join(' ');
              return (
                <polyline
                  key={tr.name}
                  points={pts}
                  fill="none"
                  stroke={tr.color}
                  strokeWidth={2}
                  strokeLinejoin="round"
                />
              );
            })}

            {dispCurrentTraces.map((tr) => {
              const pts = tr.values
                .map((v, i) => `${xOf(dispTimes[i]).toFixed(1)},${yOfCur(v).toFixed(1)}`)
                .join(' ');
              return (
                <polyline
                  key={`cur-${tr.name}`}
                  points={pts}
                  fill="none"
                  stroke={tr.color}
                  strokeWidth={1.8}
                  strokeDasharray="5 3"
                  strokeLinejoin="round"
                />
              );
            })}

            {cursorsOn && (
              <g>
                <line
                  x1={padL + cursorNorm1 * plotW}
                  y1={padT}
                  x2={padL + cursorNorm1 * plotW}
                  y2={height - padB}
                  stroke="#facc15"
                  strokeWidth={1.4}
                />
                <text x={padL + cursorNorm1 * plotW + 4} y={padT + 12} fontSize={11} fill="#facc15" className="font-mono font-bold">
                  T1
                </text>
                <line
                  x1={padL + cursorNorm2 * plotW}
                  y1={padT}
                  x2={padL + cursorNorm2 * plotW}
                  y2={height - padB}
                  stroke="#22d3ee"
                  strokeWidth={1.4}
                />
                <text x={padL + cursorNorm2 * plotW + 4} y={padT + 12} fontSize={11} fill="#22d3ee" className="font-mono font-bold">
                  T2
                </text>
              </g>
            )}

            {/* Subtle hints at exact waveform intersections while hovering or pinned */}
            {(hoverT !== null || pinned !== null) &&
              intersections.map((ix, idx) => (
                <circle
                  key={`ix-${idx}`}
                  cx={xOf(ix.t)}
                  cy={yOf(ix.v)}
                  r={3}
                  fill="#090d16"
                  stroke="#fbbf24"
                  strokeWidth={1.2}
                  opacity={0.75}
                />
              ))}

            {inspectT !== null && (
              <g>
                <line
                  x1={xOf(inspectT)}
                  y1={padT}
                  x2={xOf(inspectT)}
                  y2={height - padB}
                  stroke={inspectHit ? '#facc15' : '#cbd5e1'}
                  strokeWidth={inspectHit ? 1.3 : 1}
                  strokeDasharray="3 3"
                />
                {plottedTraces.map((tr, laneIdx) => {
                  const yMap = useSplitLanes
                    ? (() => {
                        const topY = padT + laneIdx * (laneH + laneGap);
                        const lr = computeTraceYRange(tr.stats.min, tr.stats.max);
                        const denom = Math.max(1e-9, lr.max - lr.min);
                        return (v: number) => topY + (1 - (v - lr.min) / denom) * laneH;
                      })()
                    : yOf;
                  return (
                    <circle
                      key={tr.name}
                      cx={xOf(inspectT)}
                      cy={yMap(interpolateTraceAt(dispTimes, tr.values, inspectT))}
                      r={4}
                      fill={tr.color}
                      stroke="#090d16"
                      strokeWidth={1.5}
                    />
                  );
                })}
                {inspectHit && (
                  <circle
                    cx={xOf(inspectHit.t)}
                    cy={yOf(inspectHit.v)}
                    r={7}
                    fill="none"
                    stroke="#facc15"
                    strokeWidth={2}
                  />
                )}
              </g>
            )}
          </g>
        </svg>

        {/* Exact Intersection Readout Pill */}
        {inspectHit && (
          <div className="absolute top-2 left-16 flex items-center gap-2 bg-slate-900/95 border border-yellow-400/70 rounded px-2.5 py-1 text-xs font-mono text-yellow-200 pointer-events-none">
            <span className="font-sans font-semibold">
              {isEn ? 'Intersect' : '交点'} {inspectHit.traceA} × {inspectHit.traceB}
            </span>
            <span>t = {formatEngineering(inspectHit.t, 's', 4)}</span>
            <span className="text-emerald-300 font-bold">V = {inspectHit.v.toFixed(3)}V</span>
            {inspectIsPinned && <span className="text-[11px] text-slate-300 font-sans">{isEn ? 'Pinned (click to unpin)' : '已锁定(点击取消)'}</span>}
          </div>
        )}

        {/* Cursor Readout Pill */}
        {cursorsOn && primaryTrace && (
          <div className="absolute bottom-8 left-16 flex flex-wrap items-center gap-2.5 bg-slate-900/95 border border-slate-700 rounded px-2.5 py-1 text-xs font-mono pointer-events-none">
            <span className="text-yellow-300">Δt {formatEngineering(cDt, 's', 3)}</span>
            <span className="text-cyan-300">f {cFreq > 0 ? formatEngineering(cFreq, 'Hz', 3) : '--'}</span>
            <span className="text-slate-200">
              ΔV{' '}
              {Math.abs(
                interpolateTraceAt(dispTimes, primaryTrace.values, c2Sample.t) -
                  interpolateTraceAt(dispTimes, primaryTrace.values, c1Sample.t),
              ).toFixed(3)}
              V
            </span>
            {phaseDiffDeg !== null && (
              <span className="text-amber-300">Δφ {phaseDiffDeg.toFixed(1)}°</span>
            )}
          </div>
        )}

        {/* Compact Zoom & Trigger Status Overlay */}
        <div
          className="absolute top-2 right-2 flex items-center gap-1 bg-slate-900/90 border border-slate-700/80 rounded px-1 py-0.5 text-xs font-mono"
          onMouseDown={(e) => e.stopPropagation()}
        >
          {trigMode !== 'auto' && (
            <span className={`px-1.5 rounded text-[11px] ${trigWindow.triggered ? 'text-emerald-300' : 'text-amber-300'}`}>
              {trigWindow.triggered ? 'TRIG\'D' : 'WAIT'}
            </span>
          )}
          <button
            onClick={() => {
              setSplitChannels((v) => !v);
              setYRange(null);
            }}
            className={`px-1.5 py-0.5 rounded text-[11px] border ${
              splitChannels ? 'bg-emerald-500/25 text-emerald-200 border-emerald-400/50' : 'text-slate-400 border-transparent hover:text-slate-100'
            }`}
            title={isEn ? 'Independent auto-scaling Y axis per channel' : '每个通道独立纵轴自动缩放（小信号不再被大信号压扁）'}
          >
            {isEn ? 'Split Y' : '独立纵轴'}
          </button>
          <button
            onClick={() => {
              setAcCoupling((v) => !v);
              setYRange(null);
            }}
            className={`px-1.5 py-0.5 rounded text-[11px] border ${
              acCoupling ? 'bg-amber-500/25 text-amber-200 border-amber-400/50' : 'text-slate-400 border-transparent hover:text-slate-100'
            }`}
            title={isEn ? 'AC coupling: remove DC offset' : 'AC耦合：去掉直流偏置，只看交流起伏'}
          >
            {isEn ? 'AC' : 'AC耦合'}
          </button>
          <button
            onClick={() => setCursorsOn((v) => !v)}
            className={`px-1.5 py-0.5 rounded text-[11px] border ${
              cursorsOn ? 'bg-cyan-500/25 text-cyan-200 border-cyan-400/50' : 'text-slate-400 border-transparent hover:text-slate-100'
            }`}
            title={isEn ? 'Toggle T1/T2 measurement cursors' : '开启/关闭 T1/T2 测量游标'}
          >
            {isEn ? 'Cursors' : '游标'}
          </button>
          <button
            onClick={() => setXZoom((z) => Math.max(1, z / 1.4))}
            className="p-0.5 text-slate-400 hover:text-slate-100"
            title={isEn ? 'Zoom out X' : '横向缩小'}
          >
            <ZoomOut className="w-3 h-3" />
          </button>
          <span className="text-sky-300 tabular-nums px-0.5">{xZoom.toFixed(1)}x</span>
          <button
            onClick={() => setXZoom((z) => Math.min(20, z * 1.4))}
            className="p-0.5 text-slate-400 hover:text-slate-100"
            title={isEn ? 'Zoom in X' : '横向放大'}
          >
            <ZoomIn className="w-3 h-3" />
          </button>
          {isZoomed && (
            <button
              onClick={resetZoom}
              className="p-0.5 text-amber-300 hover:text-amber-200 border-l border-slate-700 pl-1 ml-0.5"
              title={isEn ? 'Reset zoom' : '还原缩放'}
            >
              <RotateCcw className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {/* Side Channel Measurements & Controls */}
      <div className="w-[244px] shrink-0 border-l border-slate-800 p-2 overflow-y-auto space-y-1.5">
        <div className="flex gap-1 bg-slate-900 p-0.5 rounded border border-slate-800">
          <button
            onClick={() => onChangeScopeSource('live')}
            className={`flex-1 py-1 rounded text-xs font-medium transition-colors ${
              scopeSource === 'live'
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/35'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            {t('scopeLive')}
          </button>
          <button
            onClick={() => onChangeScopeSource('shot')}
            className={`flex-1 py-1 rounded text-xs font-medium transition-colors ${
              scopeSource === 'shot'
                ? 'bg-sky-500/20 text-sky-300 border border-sky-500/35'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            {busy && scopeSource === 'shot' ? t('scopeBusy') : t('scopeShot')}
          </button>
        </div>

        {/* Trigger Controls */}
        <div className="p-1.5 rounded bg-slate-900 border border-slate-800 space-y-1 text-xs">
          <div className="flex items-center justify-between gap-1">
            <span className="text-slate-400 shrink-0">{isEn ? 'Trig' : '触发'}</span>
            <div className="flex gap-0.5">
              {(['auto', 'rising', 'falling'] as const).map((m) => (
                <button
                  key={m}
                  onClick={() => setTrigMode(m)}
                  className={`px-1.5 py-0.5 rounded text-[11px] border ${
                    trigMode === m
                      ? 'bg-amber-500/20 text-amber-200 border-amber-400/50'
                      : 'text-slate-400 border-transparent hover:text-slate-200'
                  }`}
                >
                  {m === 'auto'
                    ? isEn ? 'Auto' : '自动'
                    : m === 'rising'
                      ? isEn ? 'Rise↗' : '上升↗'
                      : isEn ? 'Fall↘' : '下降↘'}
                </button>
              ))}
            </div>
          </div>
          {trigMode !== 'auto' && (
            <div className="flex items-center gap-1">
              <select
                value={activeTrigCh}
                onChange={(e) => setTrigCh(e.target.value)}
                className="flex-1 bg-slate-950 border border-slate-700 rounded px-1 py-0.5 text-[11px] font-mono text-slate-200"
              >
                {result.traces.map((tr) => (
                  <option key={tr.name} value={tr.name}>{tr.name}</option>
                ))}
              </select>
              <input
                type="number"
                step={0.2}
                value={trigLevel}
                onChange={(e) => setTrigLevel(parseFloat(e.target.value) || 0)}
                className="w-14 bg-slate-950 border border-slate-700 rounded px-1 py-0.5 text-[11px] font-mono text-amber-300"
                title={isEn ? 'Trigger level (V)' : '触发电平 (V)'}
              />
            </div>
          )}
        </div>

        {/* Differential Probe Pair Selector */}
        {result.traces.length >= 2 && (
          <div className="flex items-center gap-1 bg-slate-900 border border-slate-800 rounded px-1.5 py-1 text-[11px]">
            <span className="text-fuchsia-300 shrink-0">{isEn ? 'Diff' : '差分'}</span>
            <select
              value={diffA}
              onChange={(e) => setDiffA(e.target.value)}
              className="flex-1 min-w-0 bg-slate-950 border border-slate-700 rounded px-1 py-0.5 font-mono text-slate-200"
            >
              <option value="">{isEn ? 'None' : '无'}</option>
              {result.traces.map((tr) => (
                <option key={tr.name} value={tr.name}>{tr.name}</option>
              ))}
            </select>
            <span className="text-slate-500">−</span>
            <select
              value={diffB}
              onChange={(e) => setDiffB(e.target.value)}
              className="flex-1 min-w-0 bg-slate-950 border border-slate-700 rounded px-1 py-0.5 font-mono text-slate-200"
            >
              <option value="">{isEn ? 'None' : '无'}</option>
              {result.traces.map((tr) => (
                <option key={tr.name} value={tr.name}>{tr.name}</option>
              ))}
            </select>
          </div>
        )}

        {inspectT !== null && (
          <div className="text-xs font-mono text-sky-300 bg-slate-900 rounded px-2 py-1 border border-slate-800 flex items-center justify-between">
            <span>t = {formatEngineering(inspectT, 's', 4)}</span>
            {inspectHit && <span className="text-yellow-300 text-[11px]">{isEn ? 'Cross' : '交点'}</span>}
          </div>
        )}
        {dispVoltageTraces.map((tr) => {
          const isHidden = hidden.has(tr.name);
          const rms = tr.rms ?? computeRms(tr.values);
          return (
            <button
              key={tr.name}
              onClick={() => toggleTrace(tr.name)}
              className={`w-full text-left p-2 rounded border text-xs font-mono transition-opacity ${
                isHidden ? 'opacity-40 bg-slate-900/40 border-slate-800' : 'bg-slate-900 border-slate-700/80'
              }`}
            >
              <div className="flex items-center justify-between mb-1">
                <span className="flex items-center gap-1.5 font-bold" style={{ color: tr.color }}>
                  <span className="w-3 h-1 rounded" style={{ backgroundColor: tr.color }} />
                  {tr.name}
                </span>
                {inspectT !== null && (
                  <span className="text-slate-100 tabular-nums">
                    {interpolateTraceAt(dispTimes, tr.values, inspectT).toFixed(3)}V
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 text-[11px] text-slate-400 tabular-nums">
                <span>Max: {tr.stats.max.toFixed(2)}V</span>
                <span>Min: {tr.stats.min.toFixed(2)}V</span>
                <span>Vpp: {tr.stats.vpp.toFixed(2)}V</span>
                <span>RMS: {rms.toFixed(2)}V</span>
              </div>
            </button>
          );
        })}

        {/* Branch Current Trace Chips */}
        {trigWindow.currentTraces.length > 0 && (
          <div className="pt-1 space-y-1">
            <div className="text-[11px] text-slate-400 font-sans">
              {isEn ? 'Current Traces (dashed · auto nA/µA/mA/A)' : '电流波形 (虚线 · 自动量程 nA/µA/mA/A)'}
            </div>
            <div className="flex flex-wrap gap-1">
              {trigWindow.currentTraces.map((tr) => {
                const active = enabledCurrents.has(tr.name);
                return (
                  <button
                    key={tr.name}
                    onClick={() => toggleCurrentTrace(tr.name)}
                    className={`px-1.5 py-0.5 rounded text-[11px] font-mono border ${
                      active
                        ? 'bg-rose-500/20 text-rose-200 border-rose-400/60 font-bold'
                        : 'bg-slate-900 text-slate-400 border-slate-700 hover:text-slate-200'
                    }`}
                  >
                    {tr.name}
                    {active ? ` (${formatEngineering(tr.stats.avg, 'A', 3)})` : ''}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

/* =================== BODE PLOT =================== */
function generateLogTicks(logMin: number, logMax: number): number[] {
  const span = logMax - logMin;
  const ticks: number[] = [];
  const dStart = Math.floor(logMin);
  const dEnd = Math.ceil(logMax);
  const mults = span < 1.2 ? [1, 1.5, 2, 3, 5, 7] : span < 2.6 ? [1, 2, 5] : [1];
  for (let d = dStart; d <= dEnd; d++) {
    for (const m of mults) {
      const f = m * Math.pow(10, d);
      const lf = Math.log10(f);
      if (lf >= logMin - 0.001 && lf <= logMax + 0.001) {
        ticks.push(f);
      }
    }
  }
  return ticks;
}

const BodePlotView: React.FC<{ result: ACResult | null; busy?: boolean }> = ({
  result,
  busy = false,
}) => {
  const { locale, t } = useI18n();
  const isEn = locale === 'en';
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [chartRef, size] = useContainerSize();

  const fullLogMin = result && result.frequencies.length > 0 ? Math.log10(result.frequencies[0]) : 1;
  const fullLogMax =
    result && result.frequencies.length > 0
      ? Math.log10(result.frequencies[result.frequencies.length - 1])
      : 6;

  const autoMag = useMemo(() => {
    let magMin = Infinity;
    let magMax = -Infinity;
    if (result) {
      for (const tr of result.traces) {
        for (const v of tr.magDb) {
          if (v > -100) {
            if (v < magMin) magMin = v;
            if (v > magMax) magMax = v;
          }
        }
      }
    }
    if (!Number.isFinite(magMin) || !Number.isFinite(magMax)) {
      return { min: -40, max: 20 };
    }
    magMin = Math.floor((magMin - 5) / 10) * 10;
    magMax = Math.ceil((magMax + 5) / 10) * 10;
    if (magMax - magMin < 20) magMax = magMin + 20;
    return { min: magMin, max: magMax };
  }, [result]);

  const [logRange, setLogRange] = useState<{ min: number; max: number } | null>(null);
  const [magRange, setMagRange] = useState<{ min: number; max: number } | null>(null);

  // Reset zoom when frequency sweep bounds change completely
  useEffect(() => {
    setLogRange(null);
    setMagRange(null);
  }, [fullLogMin, fullLogMax]);

  const dragRef = useRef<{
    startX: number;
    startY: number;
    origLog: { min: number; max: number };
    origMag: { min: number; max: number };
  } | null>(null);

  const padL = 62;
  const padR = 54;
  const padT = 16;
  const padB = 28;
  const width = size.w;
  const height = size.h;
  const plotW = Math.max(40, width - padL - padR);
  const plotH = Math.max(40, height - padT - padB);

  const activeLog = logRange ?? { min: fullLogMin, max: fullLogMax };
  const activeMag = magRange ?? autoMag;

  const resetZoom = useCallback(() => {
    setLogRange(null);
    setMagRange(null);
  }, []);

  const stateRef = useRef({ activeLog, activeMag, fullLogMin, fullLogMax, plotW, plotH, padL, padT });
  stateRef.current = { activeLog, activeMag, fullLogMin, fullLogMax, plotW, plotH, padL, padT };

  useEffect(() => {
    const el = chartRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const rect = el.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const st = stateRef.current;
      const factor = e.deltaY > 0 ? 1.2 : 1 / 1.2;

      if (e.shiftKey || mx < st.padL) {
        // Y-axis (dB) zoom
        const normY = Math.min(1, Math.max(0, 1 - (my - st.padT) / st.plotH));
        const curSpan = st.activeMag.max - st.activeMag.min;
        const pivotDb = st.activeMag.min + normY * curSpan;
        const nextSpan = Math.min(200, Math.max(4, curSpan * factor));
        setMagRange({
          min: pivotDb - normY * nextSpan,
          max: pivotDb + (1 - normY) * nextSpan,
        });
      } else {
        // X-axis (log frequency) zoom centered at mouse X
        const normX = Math.min(1, Math.max(0, (mx - st.padL) / st.plotW));
        const fullSpan = Math.max(0.5, st.fullLogMax - st.fullLogMin);
        const curSpan = st.activeLog.max - st.activeLog.min;
        const pivotLog = st.activeLog.min + normX * curSpan;
        const nextSpan = Math.min(fullSpan, Math.max(0.25, curSpan * factor));
        let nMin = pivotLog - normX * nextSpan;
        let nMax = pivotLog + (1 - normX) * nextSpan;
        if (nMin < st.fullLogMin) {
          nMin = st.fullLogMin;
          nMax = nMin + nextSpan;
        }
        if (nMax > st.fullLogMax) {
          nMax = st.fullLogMax;
          nMin = Math.max(st.fullLogMin, nMax - nextSpan);
        }
        if (nextSpan >= fullSpan * 0.995) {
          setLogRange(null);
        } else {
          setLogRange({ min: nMin, max: nMax });
        }
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [chartRef]);

  if (!result || !result.ok || result.frequencies.length === 0) {
    return (
      <div className="h-full flex items-center justify-center text-xs text-slate-500">
        {busy ? t('scopeAcBusyMsg') : result?.error || t('scopeAcEmpty')}
      </div>
    );
  }

  const xOfF = (f: number) =>
    padL + ((Math.log10(f) - activeLog.min) / Math.max(1e-6, activeLog.max - activeLog.min)) * plotW;
  const yOfMag = (db: number) =>
    padT + (1 - (db - activeMag.min) / Math.max(1e-6, activeMag.max - activeMag.min)) * plotH;
  const yOfPhase = (deg: number) => padT + (1 - (deg + 180) / 360) * plotH;

  const freqTicks = generateLogTicks(activeLog.min, activeLog.max);
  const yTickCount = height > 320 ? 6 : 4;
  const xZoomRatio = (fullLogMax - fullLogMin) / Math.max(0.01, activeLog.max - activeLog.min);
  const isZoomed = logRange !== null || magRange !== null;

  return (
    <div className="h-full flex min-h-0">
      <div
        ref={chartRef}
        className="relative flex-1 min-w-0 m-2 bg-[#090d16] border border-slate-800 rounded overflow-hidden select-none cursor-crosshair"
        onDoubleClick={resetZoom}
        onMouseDown={(e) => {
          if (e.button !== 0) return;
          dragRef.current = {
            startX: e.clientX,
            startY: e.clientY,
            origLog: { ...activeLog },
            origMag: { ...activeMag },
          };
        }}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const mx = e.clientX - rect.left;
          const drag = dragRef.current;
          if (drag && isZoomed) {
            const dx = e.clientX - drag.startX;
            const dy = e.clientY - drag.startY;
            if (Math.abs(dx) > 2 || Math.abs(dy) > 2) {
              if (logRange !== null) {
                const span = drag.origLog.max - drag.origLog.min;
                const dLog = -(dx / plotW) * span;
                const nMin = Math.max(fullLogMin, Math.min(fullLogMax - span, drag.origLog.min + dLog));
                setLogRange({ min: nMin, max: nMin + span });
              }
              if (magRange !== null) {
                const span = drag.origMag.max - drag.origMag.min;
                const dDb = (dy / plotH) * span;
                setMagRange({ min: drag.origMag.min + dDb, max: drag.origMag.max + dDb });
              }
              return;
            }
          }
          const norm = (mx - padL) / plotW;
          if (norm < 0 || norm > 1) {
            setHoverIdx(null);
          } else {
            const targetLog = activeLog.min + norm * (activeLog.max - activeLog.min);
            let best = 0;
            let bestErr = Infinity;
            for (let i = 0; i < result.frequencies.length; i++) {
              const err = Math.abs(Math.log10(result.frequencies[i]) - targetLog);
              if (err < bestErr) {
                bestErr = err;
                best = i;
              }
            }
            setHoverIdx(best);
          }
        }}
        onMouseUp={() => {
          dragRef.current = null;
        }}
        onMouseLeave={() => {
          dragRef.current = null;
          setHoverIdx(null);
        }}
      >
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="block">
          <defs>
            <clipPath id="bode-plot-clip">
              <rect x={padL} y={padT} width={plotW} height={plotH} />
            </clipPath>
          </defs>

          {/* Horizontal grid (dB & Phase) */}
          {Array.from({ length: yTickCount + 1 }, (_, idx) => {
            const g = idx / yTickCount;
            const y = padT + g * plotH;
            const db = activeMag.max - g * (activeMag.max - activeMag.min);
            const ph = 180 - g * 360;
            return (
              <g key={`bg-${idx}`}>
                <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="#1e293b" strokeWidth={1} />
                <text
                  x={padL - 8}
                  y={y + 4}
                  textAnchor="end"
                  fontSize={12}
                  fill="#38bdf8"
                  className="font-mono tabular-nums"
                >
                  {db.toFixed(activeMag.max - activeMag.min < 20 ? 1 : 0)}dB
                </text>
                <text
                  x={width - padR + 8}
                  y={y + 4}
                  textAnchor="start"
                  fontSize={12}
                  fill="#cbd5e1"
                  className="font-mono tabular-nums"
                >
                  {ph.toFixed(0)}°
                </text>
              </g>
            );
          })}

          {/* Frequency vertical grid */}
          {freqTicks.map((f) => {
            const x = xOfF(f);
            if (x < padL - 2 || x > width - padR + 2) return null;
            return (
              <g key={`ft-${f}`}>
                <line x1={x} y1={padT} x2={x} y2={height - padB} stroke="#1e293b" strokeWidth={1} />
                <text
                  x={x}
                  y={height - 9}
                  textAnchor="middle"
                  fontSize={12}
                  fill="#cbd5e1"
                  className="font-mono tabular-nums"
                >
                  {formatEngineering(f, 'Hz', 2)}
                </text>
              </g>
            );
          })}

          {/* Clipped Bode Curves */}
          <g clipPath="url(#bode-plot-clip)">
            {result.traces.map((tr) => {
              const magPts = tr.magDb
                .map((v, i) => `${xOfF(result.frequencies[i]).toFixed(1)},${yOfMag(v).toFixed(1)}`)
                .join(' ');
              const phPts = tr.phaseDeg
                .map((v, i) => `${xOfF(result.frequencies[i]).toFixed(1)},${yOfPhase(v).toFixed(1)}`)
                .join(' ');
              return (
                <g key={tr.name}>
                  <polyline
                    points={phPts}
                    fill="none"
                    stroke={tr.color}
                    strokeWidth={1.4}
                    strokeDasharray="5 4"
                    opacity={0.6}
                  />
                  <polyline points={magPts} fill="none" stroke={tr.color} strokeWidth={2.2} />
                  {tr.cutoffHz !== undefined && (
                    <g>
                      <line
                        x1={xOfF(tr.cutoffHz)}
                        y1={padT}
                        x2={xOfF(tr.cutoffHz)}
                        y2={height - padB}
                        stroke="#f59e0b"
                        strokeWidth={1.2}
                        strokeDasharray="4 3"
                      />
                      <text
                        x={xOfF(tr.cutoffHz) + 6}
                        y={padT + 14}
                        fontSize={12}
                        fontWeight={600}
                        fill="#fbbf24"
                        className="font-mono"
                      >
                        fc={formatEngineering(tr.cutoffHz, 'Hz', 3)}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}

            {hoverIdx !== null && (
              <line
                x1={xOfF(result.frequencies[hoverIdx])}
                y1={padT}
                x2={xOfF(result.frequencies[hoverIdx])}
                y2={height - padB}
                stroke="#e2e8f0"
                strokeWidth={1}
                strokeDasharray="3 3"
              />
            )}
          </g>
        </svg>

        {/* Compact Zoom Controls Overlay */}
        <div
          className="absolute top-2 right-14 flex items-center gap-1 bg-slate-900/90 border border-slate-700/80 rounded px-1 py-0.5 text-xs font-mono"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <button
            onClick={() => {
              const mid = (activeLog.min + activeLog.max) / 2;
              const fullSpan = Math.max(0.5, fullLogMax - fullLogMin);
              const nextSpan = Math.min(fullSpan, (activeLog.max - activeLog.min) * 1.4);
              if (nextSpan >= fullSpan * 0.995) setLogRange(null);
              else {
                const nMin = Math.max(fullLogMin, Math.min(fullLogMax - nextSpan, mid - nextSpan / 2));
                setLogRange({ min: nMin, max: nMin + nextSpan });
              }
            }}
            className="p-0.5 text-slate-400 hover:text-slate-100"
            title={isEn ? 'Zoom out frequency' : '频率轴缩小'}
          >
            <ZoomOut className="w-3 h-3" />
          </button>
          <span className="text-sky-300 tabular-nums px-0.5">{xZoomRatio.toFixed(1)}x</span>
          <button
            onClick={() => {
              const mid = (activeLog.min + activeLog.max) / 2;
              const nextSpan = Math.max(0.25, (activeLog.max - activeLog.min) / 1.4);
              const nMin = Math.max(fullLogMin, Math.min(fullLogMax - nextSpan, mid - nextSpan / 2));
              setLogRange({ min: nMin, max: nMin + nextSpan });
            }}
            className="p-0.5 text-slate-400 hover:text-slate-100"
            title={isEn ? 'Zoom in frequency' : '频率轴放大'}
          >
            <ZoomIn className="w-3 h-3" />
          </button>
          {isZoomed && (
            <button
              onClick={resetZoom}
              className="p-0.5 text-amber-300 hover:text-amber-200 border-l border-slate-700 pl-1 ml-0.5"
              title={isEn ? 'Reset zoom' : '还原缩放'}
            >
              <RotateCcw className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {/* Info sidebar */}
      <div className="w-[240px] shrink-0 border-l border-slate-800 p-2 overflow-y-auto space-y-1.5 text-[0.8125rem] font-sans">
        <div className="text-slate-400 text-xs">{isEn ? 'Solid: Gain (dB) · Dashed: Phase (°)' : '实线: 增益(dB) · 虚线: 相位(°)'}</div>
        {hoverIdx !== null && (
          <div className="bg-slate-900 rounded px-2 py-1 border border-slate-800 text-sky-300">
            f = {formatEngineering(result.frequencies[hoverIdx], 'Hz', 3)}
          </div>
        )}
        {result.traces.map((tr) => (
          <div key={tr.name} className="p-2 rounded bg-slate-900 border border-slate-700/80 space-y-0.5">
            <div className="font-bold" style={{ color: tr.color }}>
              {tr.name}
            </div>
            <div className="text-slate-200">{isEn ? 'Low-freq Gain' : '低频增益'}: {tr.lowFreqGainDb.toFixed(2)} dB</div>
            {tr.cutoffHz !== undefined && (
              <div className="text-amber-300">{isEn ? '-3dB Cutoff' : '-3dB 截止'}: {formatEngineering(tr.cutoffHz, 'Hz', 3)}</div>
            )}
            {hoverIdx !== null && (
              <div className="text-slate-200">
                {tr.magDb[hoverIdx]?.toFixed(2)} dB / {tr.phaseDeg[hoverIdx]?.toFixed(1)}°
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};

/* =================== DC OP TABLE =================== */
const DCOpView: React.FC<{ result: DCResult | null }> = ({ result }) => {
  const { locale } = useI18n();
  const isEn = locale === 'en';
  if (!result || !result.ok) {
    return (
      <div className="h-full flex items-center justify-center text-xs text-slate-500">
        {result?.error || (isEn ? 'No DC operating point data.' : '暂无直流工作点数据。')}
      </div>
    );
  }
  const rows = Object.values(result.components);
  const probeEntries = Object.entries(result.probeVoltages);
  const safeCount = rows.filter((r) => !r.soa || r.soa.status === 'safe').length;
  const warnCount = rows.filter((r) => r.soa?.status === 'warning').length;
  const overCount = rows.filter((r) => r.overloaded || r.soa?.status === 'overload').length;

  return (
    <div className="h-full flex gap-2 p-2 min-h-0">
      <div className="w-[196px] shrink-0 bg-[#0b0f17] border border-slate-800 rounded p-2 overflow-y-auto space-y-1.5">
        <div className="text-xs font-semibold text-slate-300 mb-1">{isEn ? 'Probe Node Voltages' : '探针节点电位'}</div>
        {probeEntries.length === 0 ? (
          <div className="text-xs text-slate-500">{isEn ? 'No probes placed' : '未放置探针'}</div>
        ) : (
          probeEntries.map(([name, v]) => (
            <div
              key={name}
              className="flex items-center justify-between text-xs font-mono bg-slate-900/70 px-2 py-1 rounded"
            >
              <span className="text-sky-300">{name}</span>
              <span className="text-slate-100 tabular-nums">{v.toFixed(3)} V</span>
            </div>
          ))
        )}
        <div className="pt-2 border-t border-slate-800 space-y-1 text-xs font-sans">
          <div className="font-semibold text-slate-300">{isEn ? 'SOA Health Check' : 'SOA 降额体检'}</div>
          <div className="flex justify-between">
            <span className="text-emerald-400">{isEn ? 'Safe' : '安全'} {safeCount}</span>
            <span className="text-amber-300">{isEn ? 'Warn' : '预警'} {warnCount}</span>
            <span className="text-rose-400">{isEn ? 'Over' : '过载'} {overCount}</span>
          </div>
        </div>
        <div className="pt-1 text-xs text-slate-500 font-mono">
          {isEn ? 'Iters' : '迭代'}: {result.iterations} · {result.converged ? (isEn ? 'Converged' : '已收敛') : (isEn ? 'Approx' : '近似')}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto rounded border border-slate-800">
        <table className="w-full text-[0.8125rem] font-mono">
          <thead className="bg-slate-900 text-slate-400 sticky top-0">
            <tr>
              <th className="text-left px-2.5 py-1.5">{isEn ? 'Ref' : '位号'}</th>
              <th className="text-left px-2.5 py-1.5">{isEn ? 'Type' : '类型'}</th>
              <th className="text-right px-2.5 py-1.5">{isEn ? 'Vdrop' : '压降'}</th>
              <th className="text-right px-2.5 py-1.5">{isEn ? 'Current' : '电流'}</th>
              <th className="text-right px-2.5 py-1.5">{isEn ? 'Power' : '耗散功率'}</th>
              <th className="text-right px-2.5 py-1.5">{isEn ? 'Derate%' : '降额%'}</th>
              <th className="text-center px-2.5 py-1.5">{isEn ? 'Status / Advice' : '状态 / 建议'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/80">
            {rows.map((r) => (
              <tr key={r.id} className="hover:bg-slate-800/40">
                <td className="px-2.5 py-1.5 text-slate-100 font-semibold">{r.designator}</td>
                <td className="px-2.5 py-1.5 text-slate-400">{r.type}</td>
                <td className="px-2.5 py-1.5 text-right text-sky-300 tabular-nums">
                  {formatEngineering(r.voltageDrop, 'V')}
                </td>
                <td className="px-2.5 py-1.5 text-right text-emerald-300 tabular-nums">
                  {formatEngineering(r.current, 'A')}
                </td>
                <td className="px-2.5 py-1.5 text-right text-amber-300 tabular-nums">
                  {formatEngineering(r.power, 'W')}
                </td>
                <td className="px-2.5 py-1.5 text-right tabular-nums text-slate-200">
                  {r.soa ? `${r.soa.worstPct}%` : '--'}
                </td>
                <td className="px-2.5 py-1.5 text-center" title={r.soa?.recommendation}>
                  {r.overloaded || r.soa?.status === 'overload' ? (
                    <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 text-xs font-bold">
                      {isEn ? 'Overload' : '过载'}
                    </span>
                  ) : r.soa?.status === 'warning' ? (
                    <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-xs font-bold">
                      {isEn ? 'Warn' : '预警'}
                    </span>
                  ) : (
                    <span className="text-emerald-400/80 text-xs">{isEn ? 'Safe' : '安全'}</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
