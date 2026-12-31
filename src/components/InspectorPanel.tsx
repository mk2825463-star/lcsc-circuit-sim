import React, { useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  ExternalLink,
  Flame,
  FlipHorizontal2,
  FlipVertical2,
  Loader2,
  RefreshCw,
  Sliders,
  ToggleLeft,
  ToggleRight,
  Zap,
} from 'lucide-react';
import type {
  CircuitComponent,
  CircuitDocument,
  ComponentParams,
  ComponentTelemetry,
  DCResult,
  LcscPart,
  ReadoutMode,
  SimConfig,
  WaveformType,
} from '../types/circuit';
import { formatEngineering, resolveMeterValue } from '../lcsc/parser';
import { getComponentPinSpecs, resolveDynamicIcPins } from '../data/pinouts';
import { flipHorizontalState, flipVerticalState, getDesignatorPrefix } from '../engine/pins';
import type { PinRole } from '../types/circuit';
import { type LiveSimStore, useOptionalMeterSnapshot } from '../sim/liveStore';
import {
  getTemplateDescription,
  getTemplateName,
  localizeManufacturer,
  localizePartName,
  useI18n,
} from '../i18n';

interface InspectorPanelProps {
  doc: CircuitDocument;
  selectedComponent: CircuitComponent | null;
  selectedCount?: number;
  liveStore?: LiveSimStore;
  dcResult?: DCResult | null;
  readoutMode?: ReadoutMode;
  onUpdateComponentParams: (compId: string, patch: Partial<ComponentParams>) => void;
  onUpdateComponentMeta: (compId: string, patch: Partial<CircuitComponent>) => void;
  onUpdateSimConfig: (patch: Partial<SimConfig>) => void;
}

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  doc,
  selectedComponent,
  selectedCount = 0,
  liveStore,
  dcResult: dcResultProp,
  readoutMode = 'stable',
  onUpdateComponentParams,
  onUpdateComponentMeta,
  onUpdateSimConfig,
}) => {
  const { locale } = useI18n();
  const isEn = locale === 'en';
  const storeMeter = useOptionalMeterSnapshot(liveStore);
  const dcResult = storeMeter ?? dcResultProp ?? null;
  const [fetchingDetail, setFetchingDetail] = useState(false);
  const [detailMsg, setDetailMsg] = useState<string | null>(null);
  const [fetchingAlt, setFetchingAlt] = useState(false);
  const [altItems, setAltItems] = useState<LcscPart[]>([]);
  const [altMsg, setAltMsg] = useState<string | null>(null);
  const [altNeedsAuth, setAltNeedsAuth] = useState(false);

  const handleFindAlternatives = async () => {
    if (!selectedComponent?.lcsc?.lcscCode || selectedComponent.lcsc.source === 'virtual') return;
    setFetchingAlt(true);
    setAltMsg(null);
    setAltNeedsAuth(false);
    setAltItems([]);
    try {
      const res = await fetch(`/api/lcsc/alternatives/${encodeURIComponent(selectedComponent.lcsc.lcscCode)}`);
      const data = await res.json();
      if (res.status === 401 || data?.needsAuth) {
        setAltNeedsAuth(true);
        setAltMsg('需先完成立创官方 OAuth 授权');
      } else if (data?.ok && Array.isArray(data.items) && data.items.length > 0) {
        setAltItems(data.items.slice(0, 6));
      } else {
        setAltMsg(data?.error || '未查询到替代料');
      }
    } catch {
      setAltMsg('查询替代料失败，请检查代理');
    } finally {
      setFetchingAlt(false);
    }
  };

  const handleReplaceWithAlt = (alt: LcscPart) => {
    if (!selectedComponent) return;
    onUpdateComponentMeta(selectedComponent.id, {
      lcsc: alt,
      type: alt.simType === selectedComponent.type ? selectedComponent.type : selectedComponent.type,
    });
    if (alt.simType === selectedComponent.type) {
      onUpdateComponentParams(selectedComponent.id, alt.defaultParams);
    }
    setAltItems([]);
    setAltMsg(`已替换为 ${alt.lcscCode} (${alt.mpn})`);
  };

  const handleRefreshLcscDetail = async () => {
    if (!selectedComponent?.lcsc?.lcscCode || selectedComponent.lcsc.source === 'virtual') return;
    setFetchingDetail(true);
    setDetailMsg(null);
    try {
      const res = await fetch(`/api/lcsc/part/${encodeURIComponent(selectedComponent.lcsc.lcscCode)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data?.ok && data.item) {
        onUpdateComponentMeta(selectedComponent.id, { lcsc: data.item });
        setDetailMsg('已同步立创官网实时库存/价格/规格书');
      } else {
        setDetailMsg('未查询到更多官网详情');
      }
    } catch {
      setDetailMsg('官网详情拉取失败，请检查代理');
    } finally {
      setFetchingDetail(false);
    }
  };

  if (!selectedComponent) {
    if (selectedCount > 1) {
      return (
        <aside
        data-allow-text-select="true"
        className="w-[310px] shrink-0 bg-[#111827] border-l border-slate-800 flex flex-col min-h-0 overflow-y-auto p-3 space-y-3 select-text"
      >
          <div className="flex items-center gap-1.5 text-white font-bold text-sm">
            <Sliders className="w-3.5 h-3.5 text-sky-400" />
            <span>{isEn ? 'Multiple Selection' : '已框选多个对象'}</span>
          </div>
          <div className="p-3 rounded-md bg-sky-500/10 border border-sky-500/30 space-y-2 text-xs text-slate-200 leading-relaxed">
            <div className="text-sm font-bold text-sky-300">
              {isEn ? `Selected ${selectedCount} items` : `共选中 ${selectedCount} 个元件 / 导线`}
            </div>
            <div>{isEn ? '• Drag any selected part to move together' : '• 直接拖动任意已选元件可批量平移'}</div>
            <div>• <kbd className="px-1 bg-slate-900 rounded">Ctrl+C</kbd> / <kbd className="px-1 bg-slate-900 rounded">Ctrl+V</kbd> {isEn ? 'Copy & paste' : '复制粘贴'}</div>
            <div>
              • <kbd className="px-1 bg-slate-900 rounded">Space</kbd> {isEn ? 'Rotate' : '旋转'} / <kbd className="px-1 bg-slate-900 rounded">F</kbd> {isEn ? 'Flip H' : '左右翻转'} / <kbd className="px-1 bg-slate-900 rounded">Shift+F</kbd> {isEn ? 'Flip V' : '上下翻转'} / <kbd className="px-1 bg-slate-900 rounded">Delete</kbd> {isEn ? 'Delete' : '删除'}
            </div>
          </div>
        </aside>
      );
    }
    return (
      <aside
        data-allow-text-select="true"
        className="w-[310px] shrink-0 bg-[#111827] border-l border-slate-800 flex flex-col min-h-0 overflow-y-auto p-3 space-y-3 select-text"
      >
        <div className="flex items-center gap-1.5 text-white font-bold text-sm">
          <Sliders className="w-3.5 h-3.5 text-sky-400" />
          <span>{isEn ? 'Circuit & Simulation' : '电路与仿真参数'}</span>
        </div>

        <div className="p-2.5 rounded-md bg-slate-900/80 border border-slate-800 space-y-1.5">
          <div className="text-sm font-bold text-white">{getTemplateName(doc.id, doc.name, locale)}</div>
          {doc.description && (
            <div className="text-xs text-slate-300 leading-relaxed">
              {getTemplateDescription(doc.id, doc.description, locale)}
            </div>
          )}
          <div className="grid grid-cols-2 gap-1.5 pt-1 text-[0.8125rem] font-sans">
            <div className="bg-slate-950 rounded px-2 py-1 border border-slate-800">
              <span className="text-slate-300">{isEn ? 'Components' : '元件数'}</span>
              <div className="text-sky-300 font-mono font-bold text-sm">{doc.components.length}</div>
            </div>
            <div className="bg-slate-950 rounded px-2 py-1 border border-slate-800">
              <span className="text-slate-300">{isEn ? 'Wires' : '连线数'}</span>
              <div className="text-emerald-300 font-mono font-bold text-sm">{doc.wires.length}</div>
            </div>
          </div>
        </div>

        <div className="p-2.5 rounded-md bg-slate-900/80 border border-slate-800 space-y-2.5">
          <div className="text-sm font-bold text-slate-100">{isEn ? 'Transient (Oscilloscope)' : '瞬态分析 (Oscilloscope)'}</div>
          <NumField
            label={isEn ? 'Duration (ms)' : '仿真时长 (ms)'}
            value={Number((doc.simConfig.tranStop * 1000).toFixed(4))}
            step={0.5}
            min={0.01}
            onChange={(v) => onUpdateSimConfig({ tranStop: v / 1000 })}
          />
          <NumField
            label={isEn ? 'Time Step (µs)' : '时间步长 (µs)'}
            value={Number((doc.simConfig.tranStep * 1e6).toFixed(4))}
            step={5}
            min={0.5}
            onChange={(v) => onUpdateSimConfig({ tranStep: v / 1e6 })}
          />
        </div>

        <div className="p-2.5 rounded-md bg-slate-900/80 border border-slate-800 space-y-2.5">
          <div className="text-sm font-bold text-slate-100">{isEn ? 'AC Sweep (Bode Plot)' : 'AC 扫频 (Bode Plot)'}</div>
          <UnitNumField
            label={isEn ? 'Start Frequency' : '起始频率'}
            value={doc.simConfig.acStartHz}
            units={FREQ_UNITS}
            min={0.1}
            resetKey={doc.id}
            onChange={(v) => onUpdateSimConfig({ acStartHz: v })}
          />
          <UnitNumField
            label={isEn ? 'Stop Frequency' : '截止频率'}
            value={doc.simConfig.acStopHz}
            units={FREQ_UNITS}
            min={10}
            resetKey={doc.id}
            onChange={(v) => onUpdateSimConfig({ acStopHz: v })}
          />
          <NumField
            label={isEn ? 'Points / Decade' : '每十倍频点数'}
            value={doc.simConfig.acPointsPerDec}
            step={5}
            min={5}
            onChange={(v) => onUpdateSimConfig({ acPointsPerDec: Math.round(v) })}
          />
        </div>

        <div className="p-2.5 rounded-md bg-sky-500/10 border border-sky-500/20 text-xs text-sky-100 space-y-1 leading-relaxed">
          <div className="font-semibold text-sky-300">{isEn ? 'Quick Shortcuts' : '快捷操作提示'}</div>
          <div>
            • <kbd className="px-1 bg-slate-900 rounded">W</kbd> {isEn ? 'Wire' : '连线'}，<kbd className="px-1 bg-slate-900 rounded">L</kbd> {isEn ? 'Net label' : '网络标签'}，<kbd className="px-1 bg-slate-900 rounded">Space</kbd> {isEn ? 'Rotate' : '旋转'}，<kbd className="px-1 bg-slate-900 rounded">F</kbd> {isEn ? 'Flip H' : '左右翻转'}
          </div>
          <div>{isEn ? '• Drag any label/value text freely (double-click to reset)' : '• 直接拖动元件位号/参数文字可自由挪动位置（双击复位）'}</div>
          <div>• {isEn ? 'Box-select to move or' : '左键框选支持批量拖动与'} <kbd className="px-1 bg-slate-900 rounded">Ctrl+C/V</kbd> {isEn ? 'copy/paste' : '复制粘贴'}</div>
          <div>{isEn ? '• Scroll to zoom, middle-drag / Alt+drag to pan' : '• 滚轮缩放，中键 / Alt+拖动平移画布'}</div>
        </div>
      </aside>
    );
  }

  const tel: ComponentTelemetry | undefined = dcResult?.components[selectedComponent.id];
  const lcsc = selectedComponent.lcsc;
  const p = selectedComponent.params;
  const isVirtual = !lcsc || lcsc.source === 'virtual';

  const powerPct = tel && tel.maxPowerW > 0 ? Math.min(100, (tel.power / tel.maxPowerW) * 100) : 0;

  return (
    <aside
      data-allow-text-select="true"
      className="w-[268px] shrink-0 bg-[#111827] border-l border-slate-800 flex flex-col min-h-0 overflow-y-auto p-3 space-y-3 select-text"
    >
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <Zap className="w-3.5 h-3.5 text-sky-400" />
          <span className="text-sm font-bold text-white">元件属性检查器</span>
        </div>
        <span className="text-xs font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
          {selectedComponent.type.toUpperCase()}
        </span>
      </div>

      {/* Designator */}
      {(() => {
        const desNorm = selectedComponent.designator.trim().toUpperCase();
        const isDupDes =
          desNorm.length > 0 &&
          doc.components.some(
            (c) => c.id !== selectedComponent.id && c.designator.trim().toUpperCase() === desNorm,
          );
        const fixDup = () => {
          const pfx = getDesignatorPrefix(selectedComponent.type);
          const used = new Set(
            doc.components
              .filter((c) => c.id !== selectedComponent.id)
              .map((c) => c.designator.trim().toUpperCase()),
          );
          let n = 1;
          while (used.has(`${pfx}${n}`.toUpperCase())) n++;
          onUpdateComponentMeta(selectedComponent.id, { designator: `${pfx}${n}` });
        };
        return (
          <div className="space-y-1">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[0.8125rem] font-sans text-slate-200 mb-1">{locale === 'en' ? 'Designator' : '位号'}</label>
                <input
                  type="text"
                  value={selectedComponent.designator}
                  onChange={(e) => onUpdateComponentMeta(selectedComponent.id, { designator: e.target.value })}
                  className={`w-full bg-slate-950 border rounded px-2 py-1 text-xs font-mono text-slate-100 focus:outline-none ${
                    isDupDes ? 'border-amber-500' : 'border-slate-700 focus:border-sky-500'
                  }`}
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">{locale === 'en' ? 'Rotation' : '旋转角度'}</label>
                <select
                  value={selectedComponent.rotation}
                  onChange={(e) =>
                    onUpdateComponentMeta(selectedComponent.id, {
                      rotation: Number(e.target.value) as CircuitComponent['rotation'],
                    })
                  }
                  className="w-full bg-slate-950 border border-slate-700 rounded px-2 py-1 text-xs font-mono text-slate-100 focus:outline-none focus:border-sky-500"
                >
                  <option value={0}>0°</option>
                  <option value={90}>90°</option>
                  <option value={180}>180°</option>
                  <option value={270}>270°</option>
                </select>
              </div>
            </div>
            {isDupDes && (
              <div className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-amber-950/60 border border-amber-500/40 text-[11px] text-amber-200">
                <span>{locale === 'en' ? 'Duplicate designator' : '位号重复，建议修改以免网表冲突'}</span>
                <button
                  type="button"
                  onClick={fixDup}
                  className="shrink-0 px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/50 text-amber-100 hover:bg-amber-500/35"
                >
                  {locale === 'en' ? 'Auto-fix' : '自动修正'}
                </button>
              </div>
            )}
          </div>
        );
      })()}
      {selectedComponent.type !== 'ground' && selectedComponent.type !== 'net_label' && selectedComponent.type !== 'probe' && (
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => {
              const next = flipHorizontalState(selectedComponent.rotation, selectedComponent.flipX);
              onUpdateComponentMeta(selectedComponent.id, {
                rotation: next.rotation,
                flipX: next.flipX,
              });
            }}
            className="flex items-center justify-center gap-1 py-1 px-2 rounded text-xs font-sans bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-700 transition-colors"
            title={isEn ? 'Flip horizontal (F)' : '左右翻转 (F)'}
          >
            <FlipHorizontal2 className="w-3.5 h-3.5 text-sky-400" />
            <span>{isEn ? 'Flip H' : '左右翻转'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const next = flipVerticalState(selectedComponent.rotation, selectedComponent.flipX);
              onUpdateComponentMeta(selectedComponent.id, {
                rotation: next.rotation,
                flipX: next.flipX,
              });
            }}
            className="flex items-center justify-center gap-1 py-1 px-2 rounded text-xs font-sans bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-700 transition-colors"
            title={isEn ? 'Flip vertical (Shift+F)' : '上下翻转 (Shift+F)'}
          >
            <FlipVertical2 className="w-3.5 h-3.5 text-sky-400" />
            <span>{isEn ? 'Flip V' : '上下翻转'}</span>
          </button>
        </div>
      )}
      {selectedComponent.type !== 'ground' && selectedComponent.type !== 'net_label' && selectedComponent.type !== 'probe' && (
        <div className="flex items-center justify-between gap-2 text-xs text-slate-300">
          <label className="flex items-center gap-1 cursor-pointer">
            <input
              type="checkbox"
              checked={!selectedComponent.hideDesignator}
              onChange={(e) =>
                onUpdateComponentMeta(selectedComponent.id, { hideDesignator: !e.target.checked })
              }
              className="accent-sky-400"
            />
            <span>{isEn ? 'Ref' : '位号'}</span>
          </label>
          <label className="flex items-center gap-1 cursor-pointer">
            <input
              type="checkbox"
              checked={!selectedComponent.hideValue}
              onChange={(e) =>
                onUpdateComponentMeta(selectedComponent.id, { hideValue: !e.target.checked })
              }
              className="accent-sky-400"
            />
            <span>{isEn ? 'Value' : '参数'}</span>
          </label>
          {!isVirtual && (
            <label className="flex items-center gap-1 cursor-pointer">
              <input
                type="checkbox"
                checked={!selectedComponent.hideLcsc}
                onChange={(e) =>
                  onUpdateComponentMeta(selectedComponent.id, { hideLcsc: !e.target.checked })
                }
                className="accent-sky-400"
              />
              <span>{isEn ? 'Code' : '料号'}</span>
            </label>
          )}
        </div>
      )}
      {(selectedComponent.labelOffset ||
        selectedComponent.designatorOffset ||
        selectedComponent.valueOffset ||
        selectedComponent.lcscOffset) && (
        <button
          onClick={() =>
            onUpdateComponentMeta(selectedComponent.id, {
              labelOffset: undefined,
              designatorOffset: undefined,
              valueOffset: undefined,
              lcscOffset: undefined,
            })
          }
          className="w-full py-1 px-2 rounded text-xs font-sans bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
        >
          {isEn ? 'Reset all label offsets' : '重置所有文字位置'}
        </button>
      )}

      {/* LCSC Metadata Card */}
      {lcsc && (
        <div className="p-2.5 rounded-md bg-slate-900/90 border border-slate-800 space-y-1.5">
          <div className="flex items-center justify-between gap-1">
            <span
              className={`font-mono text-xs font-bold px-1.5 py-0.5 rounded ${
                isVirtual ? 'bg-violet-500/20 text-violet-300' : 'bg-amber-500/15 text-amber-300'
              }`}
            >
              {isVirtual ? (isEn ? 'Virtual' : '虚拟仪表/源') : lcsc.lcscCode}
            </span>
            <span className="text-xs font-mono text-slate-400">{lcsc.package}</span>
          </div>
          <div className="text-sm font-bold text-white leading-snug">{localizePartName(lcsc, locale)}</div>
          <div className="text-[0.8125rem] text-slate-200 font-sans truncate">{lcsc.mpn} · {localizeManufacturer(lcsc.manufacturer, locale)}</div>
          {!isVirtual && (
            <div className="flex items-center justify-between pt-1 text-xs font-mono border-t border-slate-800">
              <span className="text-emerald-400">
                {isEn
                  ? `$${((lcsc.priceUsd ?? lcsc.priceCny / 7.2) < 0.01 ? (lcsc.priceUsd ?? lcsc.priceCny / 7.2).toFixed(4) : (lcsc.priceUsd ?? lcsc.priceCny / 7.2).toFixed(3))}`
                  : `单价 ¥${lcsc.priceCny < 0.01 ? lcsc.priceCny.toFixed(4) : lcsc.priceCny.toFixed(3)}`}
              </span>
              <span className="text-slate-200">{isEn ? 'Stock' : '库存'} {lcsc.stock.toLocaleString()}</span>
            </div>
          )}
          {!isVirtual && (
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center gap-2">
                {lcsc.lcscUrl && (
                  <a
                    href={lcsc.lcscUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs text-sky-400 hover:text-sky-300"
                  >
                    {isEn ? 'LCSC Page' : '立创商品页'} <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                )}
                {lcsc.mouserUrl && (
                  <a
                    href={lcsc.mouserUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs text-cyan-400 hover:text-cyan-300"
                  >
                    Mouser <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                )}
                {lcsc.datasheetUrl && (
                  <a
                    href={lcsc.datasheetUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs text-amber-400 hover:text-amber-300"
                  >
                    {isEn ? 'Datasheet PDF' : '数据手册 PDF'} <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                )}
              </div>
              <button
                onClick={handleRefreshLcscDetail}
                disabled={fetchingDetail}
                className="w-full flex items-center justify-center gap-1 px-2 py-1 rounded text-xs font-medium bg-slate-800 hover:bg-slate-700 text-sky-300 border border-slate-700 disabled:opacity-60"
              >
                {fetchingDetail ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <RefreshCw className="w-3 h-3" />
                )}
                <span>{isEn ? 'Fetch LCSC details / datasheet' : '获取立创官网实时详情/规格书'}</span>
              </button>
              {detailMsg && (
                <div className="text-xs text-emerald-400 leading-tight">{detailMsg}</div>
              )}

              <button
                onClick={handleFindAlternatives}
                disabled={fetchingAlt}
                className="w-full flex items-center justify-center gap-1.5 px-2 py-1 rounded text-xs font-sans font-medium bg-slate-800 hover:bg-slate-700 text-amber-200 border border-slate-600 disabled:opacity-60"
              >
                {fetchingAlt ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ArrowLeftRight className="w-3.5 h-3.5" />
                )}
                <span>{isEn ? 'Find Alternatives' : '查找立创替代料'}</span>
              </button>
              {altNeedsAuth && (
                <button
                  onClick={() => window.open('/api/lcsc/oauth/start', 'lcsc_oauth', 'width=560,height=680')}
                  className="w-full px-2 py-1 rounded text-xs font-sans bg-amber-500/20 text-amber-200 border border-amber-400/50 hover:bg-amber-500/30"
                >
                  {isEn ? 'Sign in to LCSC OAuth' : '去登录立创官方授权'}
                </button>
              )}
              {altMsg && (
                <div className="text-xs font-sans text-slate-200 leading-tight">{altMsg}</div>
              )}
              {altItems.length > 0 && (
                <div className="space-y-1.5 pt-1 max-h-48 overflow-y-auto">
                  {altItems.map((alt) => (
                    <div
                      key={alt.lcscCode}
                      className="p-2 rounded bg-slate-950 border border-slate-700 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-1 text-xs font-mono">
                        <span className="text-amber-300 font-bold">{alt.lcscCode}</span>
                        {alt.simScore !== undefined && (
                          <span className="text-emerald-300">相似 {alt.simScore}%</span>
                        )}
                      </div>
                      <div className="text-[0.8125rem] font-sans text-white truncate">{alt.mpn}</div>
                      <div className="flex items-center justify-between text-xs font-sans text-slate-200">
                        <span>{alt.package} · ¥{alt.priceCny.toFixed(3)}</span>
                        <button
                          onClick={() => handleReplaceWithAlt(alt)}
                          className="px-2 py-0.5 rounded bg-sky-500/25 text-sky-200 border border-sky-400/50 hover:bg-sky-500/40"
                        >
                          一键替换
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Editable Simulation Parameters */}
      <div className="p-2.5 rounded-md bg-slate-900/80 border border-slate-800 space-y-2.5">
        <div className="text-sm font-bold text-slate-100">仿真参数</div>

        {selectedComponent.type === 'resistor' && (
          <UnitNumField
            label={isEn ? 'Resistance' : '阻值'}
            value={p.resistance ?? 1000}
            units={RESISTANCE_UNITS}
            min={0.01}
            resetKey={selectedComponent.id}
            onChange={(v) => onUpdateComponentParams(selectedComponent.id, { resistance: v })}
          />
        )}

        {selectedComponent.type === 'potentiometer' && (
          <>
            <UnitNumField
              label={isEn ? 'Total Resistance' : '总阻值'}
              value={p.resistance ?? 10000}
              units={RESISTANCE_UNITS}
              min={10}
              resetKey={selectedComponent.id}
              onChange={(v) => onUpdateComponentParams(selectedComponent.id, { resistance: v })}
            />
            <div>
              <div className="flex justify-between text-[0.8125rem] font-sans text-slate-200 mb-1">
                <span>滑臂位置 (1→W)</span>
                <span className="font-mono text-sky-300 tabular-nums">
                  {Math.round((p.wiper ?? 0.5) * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.01}
                max={0.99}
                step={0.01}
                value={p.wiper ?? 0.5}
                onChange={(e) =>
                  onUpdateComponentParams(selectedComponent.id, { wiper: parseFloat(e.target.value) })
                }
                className="w-full eda-slider"
              />
            </div>
          </>
        )}

        {selectedComponent.type === 'capacitor' && (
          <>
            <UnitNumField
              label={isEn ? 'Capacitance' : '容值'}
              value={p.capacitance ?? 1e-7}
              units={CAP_UNITS}
              min={1e-12}
              resetKey={selectedComponent.id}
              onChange={(v) => onUpdateComponentParams(selectedComponent.id, { capacitance: v })}
            />
            <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(p.polarized)}
                onChange={(e) =>
                  onUpdateComponentParams(selectedComponent.id, { polarized: e.target.checked })
                }
                className="accent-amber-400"
              />
              <span>有极性（电解 / 钽电容，反接报警）</span>
            </label>
          </>
        )}

        {selectedComponent.type === 'inductor' && (
          <>
            <UnitNumField
              label={isEn ? 'Inductance' : '感值'}
              value={p.inductance ?? 1e-5}
              units={IND_UNITS}
              min={1e-9}
              resetKey={selectedComponent.id}
              onChange={(v) => onUpdateComponentParams(selectedComponent.id, { inductance: v })}
            />
            <NumField
              label={isEn ? 'Series DCR (Ω)' : '串联直流电阻 DCR (Ω)'}
              value={p.dcr ?? 0.15}
              step={0.05}
              min={0.001}
              onChange={(v) => onUpdateComponentParams(selectedComponent.id, { dcr: v })}
            />
          </>
        )}

        {selectedComponent.type === 'switch' && (
          <button
            onClick={() =>
              onUpdateComponentParams(selectedComponent.id, { closed: !p.closed })
            }
            className={`w-full flex items-center justify-between px-3 py-2 rounded border text-xs font-semibold transition-colors ${
              p.closed
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                : 'bg-amber-500/15 text-amber-300 border-amber-500/40'
            }`}
          >
            <span>开关状态: {p.closed ? '闭合 (ON)' : '断开 (OFF)'}</span>
            {p.closed ? <ToggleRight className="w-5 h-5" /> : <ToggleLeft className="w-5 h-5" />}
          </button>
        )}

        {selectedComponent.type === 'pushbutton' && (
          <div className="space-y-1.5 text-xs text-slate-300">
            <div>画布上按住按键即可导通，松开自动断开。</div>
            <button
              onClick={() =>
                onUpdateComponentParams(selectedComponent.id, { closed: !p.closed })
              }
              className={`w-full flex items-center justify-between px-3 py-1.5 rounded border text-xs font-semibold ${
                p.closed
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                  : 'bg-slate-950 text-slate-300 border-slate-700'
              }`}
            >
              <span>当前: {p.closed ? '保持按下' : '已松开'}</span>
              {p.closed ? <ToggleRight className="w-4 h-4" /> : <ToggleLeft className="w-4 h-4" />}
            </button>
          </div>
        )}

        {selectedComponent.type === 'buzzer' && (
          <NumField
            label={isEn ? 'Impedance (Ω)' : '等效阻抗 (Ω)'}
            value={p.resistance ?? 32}
            step={4}
            min={4}
            onChange={(v) => onUpdateComponentParams(selectedComponent.id, { resistance: v })}
          />
        )}

        {selectedComponent.type === 'relay' && (
          <>
            <div className="text-xs font-mono bg-slate-950 rounded px-2 py-1.5 border border-slate-800 flex justify-between">
              <span className="text-slate-400">触点状态:</span>
              <span className={tel?.relayClosed ? 'text-emerald-400 font-bold' : 'text-amber-400'}>
                {tel?.relayClosed ? '吸合导通 (ON)' : '释放断开 (OFF)'}
              </span>
            </div>
            <UnitNumField
              label={isEn ? 'Coil Resistance' : '线圈电阻'}
              value={p.coilResistance ?? 120}
              units={RESISTANCE_UNITS}
              min={10}
              resetKey={selectedComponent.id}
              onChange={(v) => onUpdateComponentParams(selectedComponent.id, { coilResistance: v })}
            />
            <NumField
              label={isEn ? 'Pull-in Voltage (V)' : '吸合电压阈值 (V)'}
              value={p.vPullIn ?? 3.5}
              step={0.2}
              min={0.5}
              onChange={(v) => onUpdateComponentParams(selectedComponent.id, { vPullIn: v })}
            />
          </>
        )}

        {selectedComponent.type === 'ne555' && (
          <div className="text-xs font-mono bg-slate-950 rounded px-2 py-1.5 border border-slate-800 space-y-0.5">
            <div className="flex justify-between">
              <span className="text-slate-400">Pin 3 (OUT):</span>
              <span className={tel?.ne555High ? 'text-amber-300 font-bold' : 'text-sky-300'}>
                {tel?.ne555High ? '高电平 (HIGH)' : '低电平 (LOW)'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Pin 5 (CTRL):</span>
              <span className="text-emerald-300">{tel ? `${(tel.pinVoltages[4] ?? 0).toFixed(2)}V` : '--'}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Pin 6 (THRES):</span>
              <span className="text-slate-200">{tel ? `${(tel.pinVoltages[5] ?? 0).toFixed(2)}V` : '--'}</span>
            </div>
          </div>
        )}

        {selectedComponent.type === 'net_label' && (
          <div>
            <label className="block text-xs text-slate-400 mb-1">网络名称（同名自动连通）</label>
            <input
              type="text"
              value={p.netName ?? selectedComponent.designator}
              onChange={(e) =>
                onUpdateComponentParams(selectedComponent.id, {
                  netName: e.target.value.toUpperCase(),
                })
              }
              className="w-full bg-slate-950 border border-slate-700 rounded px-2 py-1 text-xs font-mono text-cyan-300 focus:outline-none focus:border-sky-500"
            />
          </div>
        )}

        {(selectedComponent.type === 'current_probe' || selectedComponent.type === 'voltmeter') && (
          <div className="space-y-2">
            <div>
              <label className="block text-xs text-slate-400 mb-1">测量通道名称</label>
              <input
                type="text"
                value={p.probeName ?? selectedComponent.designator}
                onChange={(e) =>
                  onUpdateComponentParams(selectedComponent.id, { probeName: e.target.value })
                }
                className="w-full bg-slate-950 border border-slate-700 rounded px-2 py-1 text-xs font-mono text-slate-100 focus:outline-none focus:border-sky-500"
              />
            </div>
            {selectedComponent.type === 'current_probe' && (() => {
              const isLp = p.shuntMode === 'low_power';
              const iResolved = resolveMeterValue(tel?.current ?? 0, tel?.iStats, readoutMode);
              const absI = Math.abs(iResolved.value);
              const bat = doc.components.find((c) => c.type === 'battery');
              const batCap = bat?.params.capacityMah ?? 220;
              const batLabel = bat ? `${bat.designator} (${batCap}mAh)` : 'CR2032 (220mAh)';
              return (
                <>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">测量档位</label>
                    <div className="grid grid-cols-2 gap-1">
                      <button
                        type="button"
                        onClick={() => onUpdateComponentParams(selectedComponent.id, { shuntMode: 'standard' })}
                        className={`py-1 rounded text-[11px] font-mono border ${
                          !isLp
                            ? 'bg-rose-500/20 text-rose-200 border-rose-400/60 font-bold'
                            : 'bg-slate-950 text-slate-400 border-slate-800'
                        }`}
                      >
                        标准 (10mΩ)
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateComponentParams(selectedComponent.id, { shuntMode: 'low_power' })}
                        className={`py-1 rounded text-[11px] font-mono border ${
                          isLp
                            ? 'bg-teal-500/20 text-teal-200 border-teal-400/60 font-bold'
                            : 'bg-slate-950 text-slate-400 border-slate-800'
                        }`}
                      >
                        低功耗 (1Ω)
                      </button>
                    </div>
                  </div>
                  <div className="text-xs font-mono bg-slate-950 rounded px-2 py-1.5 border border-slate-800 space-y-1">
                    <div className="flex justify-between">
                      <span className="text-slate-400 font-sans">高精度读数:</span>
                      <span className="text-teal-300 font-bold tabular-nums">
                        {formatEngineering(iResolved.value, 'A', 4)}{iResolved.suffix}
                      </span>
                    </div>
                    {tel?.iStats?.isAc && (
                      <div className="text-[10px] text-slate-400 text-right tabular-nums">
                        Ipk {formatEngineering(tel.iStats.peak, 'A', 3)} · Avg {formatEngineering(tel.iStats.avg, 'A', 3)}
                      </div>
                    )}
                    <div className="flex justify-between">
                      <span className="text-slate-400 font-sans">按 {batLabel}:</span>
                      <span className="text-amber-300 tabular-nums">
                        {absI > 1e-10 ? formatBatteryLife(batCap, absI) : '∞ 待机'}
                      </span>
                    </div>
                  </div>
                </>
              );
            })()}
          </div>
        )}

        {selectedComponent.type === 'vdc' && (
          <NumField
            label={isEn ? 'DC Voltage (V)' : '直流电压 (V)'}
            value={p.voltage ?? 5}
            step={0.5}
            onChange={(v) => onUpdateComponentParams(selectedComponent.id, { voltage: v })}
          />
        )}

        {selectedComponent.type === 'battery' && (() => {
          const rInt = Math.max(1e-3, p.internalResistance ?? 0.25);
          const vOc = p.voltage ?? 1.5;
          const cap = Math.max(1, p.capacityMah ?? 2200);
          const vRes = resolveMeterValue(tel?.voltageDrop ?? vOc, tel?.vStats, readoutMode);
          const iRes = resolveMeterValue(tel?.current ?? 0, tel?.iStats, readoutMode);
          const iOut = Math.abs(iRes.value);
          return (
            <>
              <div>
                <label className="block text-xs text-slate-400 mb-1">常见电池预设</label>
                <div className="grid grid-cols-3 gap-1">
                  {[
                    { label: '1.5V AA', v: 1.5, r: 0.25, c: 2200, kind: 'aa' as const },
                    { label: 'CR2032', v: 3.0, r: 15, c: 220, kind: 'cr2032' as const },
                    { label: '3.7V 锂电', v: 3.7, r: 0.06, c: 2600, kind: 'liion' as const },
                    { label: '4.2V 满电', v: 4.2, r: 0.05, c: 2600, kind: 'liion' as const },
                    { label: '9V 叠层', v: 9.0, r: 1.5, c: 500, kind: '9v' as const },
                  ].map((pr) => (
                    <button
                      key={pr.label}
                      type="button"
                      onClick={() =>
                        onUpdateComponentParams(selectedComponent.id, {
                          voltage: pr.v,
                          internalResistance: pr.r,
                          capacityMah: pr.c,
                          batteryKind: pr.kind,
                        })
                      }
                      className="py-1 rounded text-[11px] bg-slate-950 text-emerald-300 border border-slate-700 hover:border-emerald-400/60"
                    >
                      {pr.label}
                    </button>
                  ))}
                </div>
              </div>
              <NumField
                label={isEn ? 'Open-Circuit V (V)' : '开路电压 (V)'}
                value={vOc}
                step={0.1}
                min={0.5}
                onChange={(v) => onUpdateComponentParams(selectedComponent.id, { voltage: v })}
              />
              <UnitNumField
                label={isEn ? 'Internal R (Rint)' : '电池内阻 Rint'}
                value={rInt}
                units={RESISTANCE_UNITS}
                min={0.001}
                resetKey={selectedComponent.id}
                onChange={(v) => onUpdateComponentParams(selectedComponent.id, { internalResistance: v })}
              />
              <NumField
                label={isEn ? 'Capacity (mAh)' : '标称容量 (mAh)'}
                value={cap}
                step={50}
                min={1}
                onChange={(v) => onUpdateComponentParams(selectedComponent.id, { capacityMah: v })}
              />
              <div className="text-xs font-mono bg-slate-950 rounded px-2 py-1.5 border border-slate-800 space-y-0.5">
                <div className="flex justify-between">
                  <span className="text-slate-400 font-sans">端电压:</span>
                  <span className="text-emerald-300 font-bold tabular-nums">
                    {vRes.value.toFixed(3)}V{vRes.suffix}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400 font-sans">放电电流:</span>
                  <span className="text-sky-300 tabular-nums">
                    {formatEngineering(iRes.value, 'A', 3)}{iRes.suffix}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400 font-sans">预计续航:</span>
                  <span className="text-amber-300 tabular-nums">
                    {iOut > 1e-10 ? formatBatteryLife(cap, iOut) : '∞ 空载'}
                  </span>
                </div>
              </div>
            </>
          );
        })()}

        {selectedComponent.type === 'piezo' && (
          <>
            <div>
              <label className="block text-xs text-slate-400 mb-1">激励模式</label>
              <div className="grid grid-cols-3 gap-1">
                {([
                  ['pulse', '周期敲击'],
                  ['tap', '手动敲击'],
                  ['sine', '微弱正弦'],
                ] as const).map(([m, label]) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => onUpdateComponentParams(selectedComponent.id, { piezoMode: m })}
                    className={`py-1 rounded text-[11px] border ${
                      (p.piezoMode ?? 'pulse') === m
                        ? 'bg-violet-500/25 text-violet-200 border-violet-400/60 font-bold'
                        : 'bg-slate-950 text-slate-400 border-slate-800'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                onUpdateComponentParams(selectedComponent.id, {
                  piezoTapSeq: (p.piezoTapSeq ?? 0) + 1,
                })
              }
              className="w-full py-1.5 rounded text-xs font-bold bg-amber-500/20 text-amber-200 border border-amber-400/60 hover:bg-amber-500/35 transition-colors"
            >
              敲击压电陶瓷片一次
            </button>
            <UnitNumField
              label={isEn ? 'Peak Amplitude' : '峰值幅度'}
              value={p.amplitude ?? 0.05}
              units={VOLTAGE_UNITS}
              min={0.0001}
              resetKey={selectedComponent.id}
              onChange={(v) => onUpdateComponentParams(selectedComponent.id, { amplitude: v })}
            />
            <UnitNumField
              label={isEn ? 'Resonant Freq' : '谐振频率'}
              value={p.frequency ?? 4000}
              units={FREQ_UNITS}
              min={10}
              resetKey={selectedComponent.id}
              onChange={(v) => onUpdateComponentParams(selectedComponent.id, { frequency: v })}
            />
            <UnitNumField
              label={isEn ? 'Shunt Cap Cp' : '等效电容 Cp'}
              value={p.capacitance ?? 22e-9}
              units={CAP_UNITS}
              min={1e-12}
              resetKey={selectedComponent.id}
              onChange={(v) => onUpdateComponentParams(selectedComponent.id, { capacitance: v })}
            />
            <UnitNumField
              label={isEn ? 'Series R (Rs)' : '串联阻抗 Rs'}
              value={p.internalResistance ?? 1000}
              units={RESISTANCE_UNITS}
              min={1}
              resetKey={selectedComponent.id}
              onChange={(v) => onUpdateComponentParams(selectedComponent.id, { internalResistance: v })}
            />
            <NumField
              label={isEn ? 'Decay τ (ms)' : '阻尼衰减时间 τ (ms)'}
              value={p.dampingMs ?? 0.8}
              step={0.1}
              min={0.05}
              onChange={(v) => onUpdateComponentParams(selectedComponent.id, { dampingMs: v })}
            />
          </>
        )}

        {selectedComponent.type === 'vac' && (
          <>
            <div>
              <label className="block text-xs text-slate-400 mb-1">波形类型</label>
              <select
                value={p.waveform ?? 'sine'}
                onChange={(e) =>
                  onUpdateComponentParams(selectedComponent.id, {
                    waveform: e.target.value as WaveformType,
                  })
                }
                className="w-full bg-slate-950 border border-slate-700 rounded px-2 py-1 text-xs text-slate-100 focus:outline-none focus:border-sky-500"
              >
                <option value="sine">正弦波 Sine</option>
                <option value="square">方波 Square</option>
                <option value="triangle">三角波 Triangle</option>
                <option value="noisy_sine">低频 + 高频混合波</option>
              </select>
            </div>
            <NumField
              label={isEn ? 'DC Offset (V)' : '直流偏置 (V)'}
              value={p.voltage ?? 0}
              step={0.5}
              onChange={(v) => onUpdateComponentParams(selectedComponent.id, { voltage: v })}
            />
            <NumField
              label={isEn ? 'Amplitude (Vpk)' : '峰值幅度 (Vpk)'}
              value={p.amplitude ?? 1}
              step={0.2}
              min={0}
              onChange={(v) => onUpdateComponentParams(selectedComponent.id, { amplitude: v })}
            />
            <div>
              <div className="flex justify-between text-[0.8125rem] font-sans text-slate-200 mb-1">
                <span>频率滑块 (50Hz~50kHz)</span>
                <span className="font-mono text-sky-300 tabular-nums">
                  {formatEngineering(p.frequency ?? 1000, 'Hz', 3)}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={1000}
                step={1}
                value={Math.round(
                  ((Math.log10(Math.min(50000, Math.max(50, p.frequency ?? 1000))) - Math.log10(50)) /
                    (Math.log10(50000) - Math.log10(50))) *
                    1000,
                )}
                onChange={(e) => {
                  const norm = Number(e.target.value) / 1000;
                  const f = Math.pow(10, Math.log10(50) + norm * (Math.log10(50000) - Math.log10(50)));
                  onUpdateComponentParams(selectedComponent.id, {
                    frequency: f >= 1000 ? Math.round(f / 10) * 10 : Math.round(f),
                  });
                }}
                className="w-full eda-slider"
              />
            </div>
            <UnitNumField
              label={isEn ? 'Frequency' : '频率'}
              value={p.frequency ?? 1000}
              units={FREQ_UNITS}
              min={1}
              resetKey={selectedComponent.id}
              onChange={(v) => onUpdateComponentParams(selectedComponent.id, { frequency: v })}
            />
            <NumField
              label={isEn ? 'AC Sweep Mag (V)' : 'AC 扫频幅值 (V)'}
              value={p.acMag ?? 1}
              step={0.1}
              min={0.01}
              onChange={(v) => onUpdateComponentParams(selectedComponent.id, { acMag: v })}
            />
          </>
        )}

        {selectedComponent.type === 'idc' && (
          <NumField
            label={isEn ? 'Current (mA)' : '电流 (mA)'}
            value={Number(((p.current ?? 0.01) * 1000).toPrecision(4))}
            step={1}
            onChange={(v) => onUpdateComponentParams(selectedComponent.id, { current: v / 1000 })}
          />
        )}

        {selectedComponent.type === 'zener' && (
          <NumField
            label={isEn ? 'Zener Vz (V)' : '稳压值 Vz (V)'}
            value={p.vz ?? 5.1}
            step={0.1}
            min={1.8}
            onChange={(v) => onUpdateComponentParams(selectedComponent.id, { vz: v })}
          />
        )}

        {selectedComponent.type === 'ldo' && (
          <>
            <NumField
              label={isEn ? 'Output Vout (V)' : '输出电压 (V)'}
              value={p.vOut ?? 3.3}
              step={0.1}
              min={0.8}
              onChange={(v) => onUpdateComponentParams(selectedComponent.id, { vOut: v })}
            />
            <NumField
              label={isEn ? 'Dropout Vdrop (V)' : '压差 Vdrop (V)'}
              value={p.vDrop ?? 1.1}
              step={0.05}
              min={0.05}
              onChange={(v) => onUpdateComponentParams(selectedComponent.id, { vDrop: v })}
            />
          </>
        )}

        {selectedComponent.type === 'dcdc' && (
          <>
            <div className="text-xs font-mono bg-slate-950 rounded px-2 py-1.5 border border-slate-800 space-y-0.5">
              <div className="flex justify-between">
                <span className="text-slate-400">EN 使能状态:</span>
                <span
                  className={
                    tel && (tel.pinVoltages[1] ?? 0) - (tel.pinVoltages[3] ?? 0) >= 1.0
                      ? 'text-emerald-400 font-bold'
                      : 'text-amber-400'
                  }
                >
                  {tel
                    ? (tel.pinVoltages[1] ?? 0) - (tel.pinVoltages[3] ?? 0) >= 1.0
                      ? '开启 (ON)'
                      : '关断 (OFF)'
                    : '--'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">输入 Vin:</span>
                <span className="text-amber-300 tabular-nums">
                  {tel ? `${((tel.pinVoltages[0] ?? 0) - (tel.pinVoltages[3] ?? 0)).toFixed(2)}V` : '--'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">输出 Vout:</span>
                <span className="text-sky-300 tabular-nums">
                  {tel ? `${((tel.pinVoltages[2] ?? 0) - (tel.pinVoltages[3] ?? 0)).toFixed(2)}V` : '--'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">转换效率 η:</span>
                <span className="text-emerald-300 tabular-nums">
                  {Math.round((p.efficiency ?? 0.9) * 100)}%
                </span>
              </div>
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">转换模式</label>
              <div className="grid grid-cols-2 gap-1">
                {(['buck', 'boost'] as const).map((m) => (
                  <button
                    key={m}
                    onClick={() => onUpdateComponentParams(selectedComponent.id, { dcdcMode: m })}
                    className={`py-1 rounded text-xs font-mono border ${
                      (p.dcdcMode ?? 'buck') === m
                        ? 'bg-amber-500/20 text-amber-300 border-amber-400/50 font-bold'
                        : 'bg-slate-950 text-slate-400 border-slate-800 hover:border-slate-600'
                    }`}
                  >
                    {m === 'buck' ? '降压 Buck' : '升压 Boost'}
                  </button>
                ))}
              </div>
            </div>
            <NumField
              label={isEn ? 'Target Vout (V)' : '目标输出电压 Vout (V)'}
              value={p.vOut ?? 5.0}
              step={0.1}
              min={0.6}
              onChange={(v) => onUpdateComponentParams(selectedComponent.id, { vOut: v })}
            />
            <div>
              <div className="flex justify-between text-xs text-slate-400 mb-1">
                <span>转换效率 η</span>
                <span className="font-mono text-emerald-300 tabular-nums">
                  {Math.round((p.efficiency ?? 0.9) * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={60}
                max={96}
                step={1}
                value={Math.round((p.efficiency ?? 0.9) * 100)}
                onChange={(e) =>
                  onUpdateComponentParams(selectedComponent.id, {
                    efficiency: parseInt(e.target.value, 10) / 100,
                  })
                }
                className="w-full eda-slider"
              />
            </div>
          </>
        )}

        {selectedComponent.type === 'ic_generic' && (
          <>
            <div className="text-xs font-mono bg-slate-950 rounded px-2 py-1.5 border border-slate-800 space-y-0.5">
              <div className="flex justify-between">
                <span className="text-slate-400">VCC 供电状态:</span>
                <span className={tel && tel.voltageDrop > 1.5 ? 'text-emerald-400 font-bold' : 'text-amber-400'}>
                  {tel && tel.voltageDrop > 1.5 ? `已上电 (${tel.voltageDrop.toFixed(2)}V)` : '未上电 (<1.5V)'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">IN 输入电平:</span>
                <span className="text-sky-300">
                  {tel ? `${(tel.pinVoltages[2] ?? 0).toFixed(2)}V` : '--'}
                </span>
              </div>
            </div>
            <NumField
              label={isEn ? 'Supply Current (mA)' : '工作电流 (mA)'}
              value={Number(((p.iSupply ?? 0.02) * 1000).toFixed(2))}
              step={5}
              min={0.1}
              onChange={(v) => onUpdateComponentParams(selectedComponent.id, { iSupply: v / 1000 })}
            />
            <div>
              <label className="block text-xs text-slate-400 mb-1">OUT 引脚输出模式</label>
              <div className="grid grid-cols-3 gap-1">
                {(['low', 'high', 'pwm'] as const).map((m) => (
                  <button
                    key={m}
                    onClick={() => onUpdateComponentParams(selectedComponent.id, { icOutMode: m })}
                    className={`py-1 rounded text-xs font-mono border ${
                      (p.icOutMode ?? 'pwm') === m
                        ? 'bg-sky-500/20 text-sky-300 border-sky-400/50 font-bold'
                        : 'bg-slate-950 text-slate-400 border-slate-800 hover:border-slate-600'
                    }`}
                  >
                    {m === 'low' ? '低电平' : m === 'high' ? '高电平' : 'PWM'}
                  </button>
                ))}
              </div>
            </div>
            {(p.icOutMode ?? 'pwm') === 'pwm' && (
              <>
                <UnitNumField
                  label={isEn ? 'PWM Frequency' : 'PWM 频率'}
                  value={p.icPwmFreq ?? 1000}
                  units={FREQ_UNITS}
                  min={1}
                  resetKey={selectedComponent.id}
                  onChange={(v) => onUpdateComponentParams(selectedComponent.id, { icPwmFreq: v })}
                />
                <div>
                  <div className="flex justify-between text-xs text-slate-400 mb-1">
                    <span>PWM 占空比</span>
                    <span className="font-mono text-sky-300 tabular-nums">
                      {Math.round((p.icPwmDuty ?? 0.5) * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.05}
                    max={0.95}
                    step={0.05}
                    value={p.icPwmDuty ?? 0.5}
                    onChange={(e) =>
                      onUpdateComponentParams(selectedComponent.id, {
                        icPwmDuty: parseFloat(e.target.value),
                      })
                    }
                    className="w-full eda-slider"
                  />
                </div>
              </>
            )}
          </>
        )}

        {(selectedComponent.type === 'nmos' || selectedComponent.type === 'pmos') && (
          <>
            <NumField
              label={isEn ? 'Threshold Vth (V)' : '开启阈值 Vth (V)'}
              value={p.vth ?? 1.2}
              step={0.1}
              min={0.3}
              onChange={(v) => onUpdateComponentParams(selectedComponent.id, { vth: v })}
            />
            <NumField
              label={isEn ? 'Transconductance Kp (A/V²)' : '跨导参数 Kp (A/V²)'}
              value={p.kp ?? 2.0}
              step={0.5}
              min={0.05}
              onChange={(v) => onUpdateComponentParams(selectedComponent.id, { kp: v })}
            />
          </>
        )}

        {(selectedComponent.type === 'npn' || selectedComponent.type === 'pnp') && (
          <NumField
            label={isEn ? 'Current Gain β (hFE)' : '电流放大倍数 β (hFE)'}
            value={p.beta ?? 160}
            step={10}
            min={10}
            onChange={(v) => onUpdateComponentParams(selectedComponent.id, { beta: v })}
          />
        )}

        {selectedComponent.type === 'opamp' && (
          <>
            <div className="text-xs font-mono bg-slate-950 rounded px-2 py-1.5 border border-slate-800 space-y-0.5">
              <div className="flex justify-between">
                <span className="text-slate-400 font-sans">供电轨 V+ / V−:</span>
                <span className="text-amber-300 tabular-nums">
                  {tel
                    ? `${(tel.pinVoltages[3] ?? p.vRailPos ?? 12).toFixed(2)}V / ${(tel.pinVoltages[4] ?? p.vRailNeg ?? -12).toFixed(2)}V`
                    : `${(p.vRailPos ?? 12).toFixed(1)}V / ${(p.vRailNeg ?? -12).toFixed(1)}V`}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400 font-sans">工作模式:</span>
                <span
                  className={
                    tel?.opampLatched !== undefined
                      ? 'text-amber-300 font-bold'
                      : 'text-sky-300'
                  }
                >
                  {tel?.opampLatched === true
                    ? '滞回锁存 HIGH'
                    : tel?.opampLatched === false
                      ? '滞回锁存 LOW'
                      : '线性 / 开环'}
                </span>
              </div>
            </div>
            <UnitNumField
              label={isEn ? 'GBW' : '增益带宽积 GBW'}
              value={p.gbw ?? 1e6}
              units={FREQ_UNITS}
              min={100}
              resetKey={selectedComponent.id}
              onChange={(v) => onUpdateComponentParams(selectedComponent.id, { gbw: v })}
            />
            <NumField
              label={isEn ? 'Default V+ (float) (V)' : '默认正轨 V+ (悬空时) (V)'}
              value={p.vRailPos ?? 12}
              step={1}
              onChange={(v) => onUpdateComponentParams(selectedComponent.id, { vRailPos: v })}
            />
            <NumField
              label={isEn ? 'Default V- (float) (V)' : '默认负轨 V- (悬空时) (V)'}
              value={p.vRailNeg ?? -12}
              step={1}
              onChange={(v) => onUpdateComponentParams(selectedComponent.id, { vRailNeg: v })}
            />
            <div>
              <label className="block text-xs text-slate-400 mb-1">输出摆幅特性预设</label>
              <div className="grid grid-cols-2 gap-1">
                <button
                  type="button"
                  onClick={() =>
                    onUpdateComponentParams(selectedComponent.id, {
                      vHeadroomPos: 0,
                      vHeadroomNeg: 0,
                      slewRateVus: 0,
                    })
                  }
                  className={`py-1 rounded text-[11px] border ${
                    (p.vHeadroomPos ?? 0) === 0
                      ? 'bg-sky-500/20 text-sky-200 border-sky-400/50 font-bold'
                      : 'bg-slate-950 text-slate-400 border-slate-800'
                  }`}
                >
                  轨到轨 (理想)
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateComponentParams(selectedComponent.id, {
                      vHeadroomPos: 1.5,
                      vHeadroomNeg: 0.05,
                      slewRateVus: 0.3,
                    })
                  }
                  className={`py-1 rounded text-[11px] border ${
                    (p.vHeadroomPos ?? 0) >= 1.0
                      ? 'bg-amber-500/20 text-amber-200 border-amber-400/50 font-bold'
                      : 'bg-slate-950 text-slate-400 border-slate-800'
                  }`}
                >
                  LM358 实物
                </button>
              </div>
            </div>
            <NumField
              label={isEn ? 'Headroom V+−Voh (V)' : '正轨压降 V+−Voh (V)'}
              value={p.vHeadroomPos ?? 0}
              step={0.1}
              min={0}
              onChange={(v) => onUpdateComponentParams(selectedComponent.id, { vHeadroomPos: v })}
            />
            <NumField
              label={isEn ? 'Slew Rate (V/µs, 0=unlim)' : '压摆率 Slew (V/µs, 0=不限)'}
              value={p.slewRateVus ?? 0}
              step={0.1}
              min={0}
              onChange={(v) => onUpdateComponentParams(selectedComponent.id, { slewRateVus: v })}
            />
            <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(p.requireSupply)}
                onChange={(e) =>
                  onUpdateComponentParams(selectedComponent.id, { requireSupply: e.target.checked })
                }
                className="accent-amber-400"
              />
              <span>强制外接 V+/V− 供电（禁用自动供电）</span>
            </label>
          </>
        )}

        {(selectedComponent.type === 'logic_not' ||
          selectedComponent.type === 'logic_buf' ||
          selectedComponent.type === 'logic_gate') && (
          <>
            <div className="text-xs font-mono bg-slate-950 rounded px-2 py-1.5 border border-slate-800 space-y-0.5">
              <div className="flex justify-between">
                <span className="text-slate-400">输出电平:</span>
                <span
                  className={
                    tel && tel.voltageDrop > (p.vHigh ?? 5) * 0.5
                      ? 'text-sky-300 font-bold'
                      : 'text-slate-300'
                  }
                >
                  {tel
                    ? tel.voltageDrop > (p.vHigh ?? 5) * 0.5
                      ? `HIGH (${tel.voltageDrop.toFixed(2)}V)`
                      : `LOW (${tel.voltageDrop.toFixed(2)}V)`
                    : '--'}
                </span>
              </div>
              {(selectedComponent.type === 'logic_not' || selectedComponent.type === 'logic_buf') && (
                <div className="flex justify-between">
                  <span className="text-slate-400">VCC 电源轨:</span>
                  <span className="text-amber-300 tabular-nums">
                    {tel ? `${(tel.pinVoltages[2] ?? p.vHigh ?? 5).toFixed(2)}V` : '--'}
                  </span>
                </div>
              )}
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">逻辑高电平 VOH</label>
              <div className="grid grid-cols-3 gap-1">
                {[1.8, 3.3, 5.0].map((vh) => (
                  <button
                    key={vh}
                    onClick={() => onUpdateComponentParams(selectedComponent.id, { vHigh: vh })}
                    className={`py-1 rounded text-xs font-mono border ${
                      Math.abs((p.vHigh ?? 5) - vh) < 0.05
                        ? 'bg-sky-500/20 text-sky-300 border-sky-400/50 font-bold'
                        : 'bg-slate-950 text-slate-400 border-slate-800'
                    }`}
                  >
                    {vh}V
                  </button>
                ))}
              </div>
            </div>
            {(selectedComponent.type === 'logic_not' || selectedComponent.type === 'logic_buf') && (
              <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer pt-0.5">
                <input
                  type="checkbox"
                  checked={Boolean(p.schmitt)}
                  onChange={(e) =>
                    onUpdateComponentParams(selectedComponent.id, { schmitt: e.target.checked })
                  }
                  className="accent-amber-400"
                />
                <span>施密特滞回触发 (Vt+ 65% / Vt− 35%)</span>
              </label>
            )}
            {selectedComponent.type === 'logic_gate' && (
              <div>
                <label className="block text-xs text-slate-400 mb-1">逻辑门类型</label>
                <div className="grid grid-cols-5 gap-1">
                  {(['and', 'nand', 'or', 'nor', 'xor'] as const).map((k) => (
                    <button
                      key={k}
                      onClick={() => onUpdateComponentParams(selectedComponent.id, { gateKind: k })}
                      className={`py-1 rounded text-[10px] font-mono uppercase border ${
                        (p.gateKind ?? 'nand') === k
                          ? 'bg-sky-500/20 text-sky-300 border-sky-400/50 font-bold'
                          : 'bg-slate-950 text-slate-400 border-slate-800'
                      }`}
                    >
                      {k}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        {selectedComponent.type === 'probe' && (
          <>
            <div>
              <label className="block text-xs text-slate-400 mb-1">探针名称</label>
              <input
                type="text"
                value={p.probeName ?? selectedComponent.designator}
                onChange={(e) =>
                  onUpdateComponentParams(selectedComponent.id, { probeName: e.target.value })
                }
                className="w-full bg-slate-950 border border-slate-700 rounded px-2 py-1 text-xs font-mono text-slate-100 focus:outline-none focus:border-sky-500"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">波形颜色</label>
              <div className="flex gap-1.5">
                {['#38bdf8', '#f59e0b', '#22c55e', '#f43f5e', '#a855f7', '#2dd4bf'].map((col) => (
                  <button
                    key={col}
                    onClick={() => onUpdateComponentParams(selectedComponent.id, { probeColor: col })}
                    className={`w-5 h-5 rounded-full border-2 ${
                      p.probeColor === col ? 'border-white scale-110' : 'border-transparent'
                    }`}
                    style={{ backgroundColor: col }}
                  />
                ))}
              </div>
            </div>
          </>
        )}
      </div>

      {/* Datasheet Pinout Reference Table (editable for dynamic multi-pin ICs) */}
      {(() => {
        const pinSpecs = getComponentPinSpecs(selectedComponent);
        if (pinSpecs.fullPinout.length === 0) return null;

        if (selectedComponent.type === 'ic_generic') {
          const dpins = resolveDynamicIcPins(selectedComponent);
          const hasCustom = Boolean(selectedComponent.customPins && selectedComponent.customPins.length > 0);
          const updatePin = (idx: number, patch: { name?: string; role?: PinRole }) => {
            const next = dpins.map((dp) => (dp.index === idx ? { ...dp, ...patch } : dp));
            onUpdateComponentMeta(selectedComponent.id, { customPins: next });
          };
          return (
            <div className="p-2.5 rounded-md bg-slate-900/80 border border-slate-800 space-y-1.5">
              <div className="flex items-center justify-between gap-1">
                <span className="text-sm font-bold text-slate-100">
                  芯片引脚 ({dpins.length}脚)
                </span>
                {hasCustom ? (
                  <button
                    onClick={() => onUpdateComponentMeta(selectedComponent.id, { customPins: undefined })}
                    className="text-[11px] px-1.5 py-0.5 rounded bg-slate-800 text-sky-300 border border-slate-700 hover:bg-slate-700"
                  >
                    恢复默认
                  </button>
                ) : pinSpecs.isSimplifiedModel ? (
                  <span className="text-[11px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                    可编辑
                  </span>
                ) : (
                  <span className="text-[11px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                    标准引脚
                  </span>
                )}
              </div>
              {pinSpecs.packageNote && (
                <div className="text-[11px] text-slate-300 leading-snug">{pinSpecs.packageNote}</div>
              )}
              <div className="max-h-52 overflow-y-auto rounded border border-slate-800 bg-slate-950">
                <table className="w-full text-[11px] font-mono">
                  <thead className="bg-slate-900 text-slate-400 sticky top-0">
                    <tr>
                      <th className="text-left px-1 py-1">脚</th>
                      <th className="text-left px-1 py-1">名称</th>
                      <th className="text-left px-1 py-1 font-sans">类型</th>
                      <th className="text-right px-1 py-1">V</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {dpins.map((dp) => {
                      const liveV = tel ? tel.pinVoltages[dp.index] : undefined;
                      return (
                        <tr key={dp.index} className="hover:bg-slate-900/60">
                          <td className="px-1 py-0.5 text-amber-300 font-bold">{dp.pinNumber}</td>
                          <td className="px-1 py-0.5">
                            <input
                              type="text"
                              value={dp.name}
                              onChange={(e) => updatePin(dp.index, { name: e.target.value })}
                              className="w-12 bg-slate-900 border border-slate-700/80 rounded px-1 py-0.5 text-[11px] font-mono text-sky-300 focus:outline-none focus:border-sky-400"
                            />
                          </td>
                          <td className="px-1 py-0.5">
                            <select
                              value={dp.role}
                              onChange={(e) => updatePin(dp.index, { role: e.target.value as PinRole })}
                              className="bg-slate-900 border border-slate-700/80 rounded px-0.5 py-0.5 text-[10px] font-sans text-slate-200 focus:outline-none"
                            >
                              <option value="vcc">VCC</option>
                              <option value="gnd">GND</option>
                              <option value="in">IN</option>
                              <option value="out">OUT</option>
                              <option value="inv_out">反相</option>
                              <option value="buf_out">缓冲</option>
                              <option value="io">IO</option>
                              <option value="nc">NC</option>
                              <option value="passive">无源</option>
                            </select>
                          </td>
                          <td className="px-1 py-0.5 text-right text-emerald-300 tabular-nums">
                            {liveV !== undefined ? liveV.toFixed(1) : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          );
        }

        return (
          <div className="p-2.5 rounded-md bg-slate-900/80 border border-slate-800 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-slate-100">封装引脚对照表</span>
              {pinSpecs.isSimplifiedModel && (
                <span className="text-[11px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                  简化模型
                </span>
              )}
            </div>
            {pinSpecs.packageNote && (
              <div className="text-[11px] text-slate-300 leading-snug">{pinSpecs.packageNote}</div>
            )}
            <div className="max-h-44 overflow-y-auto rounded border border-slate-800 bg-slate-950">
              <table className="w-full text-[11px] font-mono">
                <thead className="bg-slate-900 text-slate-400 sticky top-0">
                  <tr>
                    <th className="text-left px-1.5 py-1">脚位</th>
                    <th className="text-left px-1.5 py-1">名称</th>
                    <th className="text-left px-1.5 py-1 font-sans">功能</th>
                    <th className="text-right px-1.5 py-1">电压</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {pinSpecs.fullPinout.map((sp, i) => {
                    const liveV =
                      sp.simPinIndex !== undefined && tel ? tel.pinVoltages[sp.simPinIndex] : undefined;
                    return (
                      <tr key={`${sp.pinNumber}-${i}`} className="hover:bg-slate-900/60">
                        <td className="px-1.5 py-1 text-amber-300 font-bold">{sp.pinNumber}</td>
                        <td className="px-1.5 py-1 text-sky-300">{sp.pinName}</td>
                        <td className="px-1.5 py-1 text-slate-300 font-sans leading-tight">{sp.role}</td>
                        <td className="px-1.5 py-1 text-right text-emerald-300 tabular-nums">
                          {liveV !== undefined ? `${liveV.toFixed(2)}V` : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        );
      })()}

      {/* Live DC Telemetry */}
      {tel && (() => {
        const vRes = resolveMeterValue(tel.voltageDrop, tel.vStats, readoutMode);
        const iRes = resolveMeterValue(tel.current, tel.iStats, readoutMode);
        const pDisp = readoutMode === 'stable' && tel.pAvg !== undefined ? tel.pAvg : tel.power;
        const telPowerPct = tel.maxPowerW > 0 ? Math.min(100, (pDisp / tel.maxPowerW) * 100) : powerPct;
        return (
        <div
          className={`p-2.5 rounded-md border space-y-2 ${
            tel.overloaded
              ? 'bg-rose-950/40 border-rose-500/60'
              : 'bg-slate-900/80 border-slate-800'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-sm font-bold text-slate-100">
              {isEn ? 'Live Telemetry' : '实时工作点遥测'}
              {readoutMode === 'stable' && (tel.vStats?.isAc || tel.iStats?.isAc) && (
                <span className="ml-1.5 text-[10px] font-mono font-normal text-emerald-300">RMS</span>
              )}
              {readoutMode === 'peak' && (tel.vStats?.isAc || tel.iStats?.isAc) && (
                <span className="ml-1.5 text-[10px] font-mono font-normal text-amber-300">PEAK</span>
              )}
            </span>
            {tel.overloaded && (
              <span className="inline-flex items-center gap-0.5 text-xs font-bold text-rose-300">
                <Flame className="w-3 h-3" /> {isEn ? 'Overload' : '过载警告'}
              </span>
            )}
          </div>
          <div className="grid grid-cols-2 gap-1.5 text-[0.8125rem] font-sans tabular-nums">
            <div className="bg-slate-950 rounded px-2 py-1.5 border border-slate-800">
              <div className="text-[0.8125rem] font-sans text-slate-200">{isEn ? 'Vdrop / V' : '压降 / 电压'}</div>
              <div className="text-sky-300 font-mono font-bold text-sm">
                {formatEngineering(vRes.value, 'V')}{vRes.suffix}
              </div>
              {tel.vStats?.isAc && (
                <div className="text-[10px] font-mono text-slate-400 leading-tight mt-0.5">
                  Vpp {formatEngineering(tel.vStats.pp, 'V', 2)} · Avg {formatEngineering(tel.vStats.avg, 'V', 2)}
                </div>
              )}
            </div>
            <div className="bg-slate-950 rounded px-2 py-1.5 border border-slate-800">
              <div className="text-[0.8125rem] font-sans text-slate-200">{isEn ? 'Current' : '电流'}</div>
              <div className="text-emerald-300 font-mono font-bold text-sm">
                {formatEngineering(iRes.value, 'A')}{iRes.suffix}
              </div>
              {tel.iStats?.isAc && (
                <div className="text-[10px] font-mono text-slate-400 leading-tight mt-0.5">
                  Ipk {formatEngineering(tel.iStats.peak, 'A', 2)} · Avg {formatEngineering(tel.iStats.avg, 'A', 2)}
                </div>
              )}
            </div>
            <div className="bg-slate-950 rounded px-2.5 py-2 border border-slate-700 col-span-2">
              <div className="flex justify-between text-[0.8125rem] font-sans text-slate-200 mb-1">
                <span>
                  {readoutMode === 'stable' && tel.pAvg !== undefined
                    ? isEn ? 'Avg Power' : '平均耗散功率'
                    : isEn ? 'Power' : '耗散功率'}
                </span>
                <span className="font-mono text-white font-bold">
                  {formatEngineering(pDisp, 'W')}
                  {!isVirtual && ` / ${formatEngineering(tel.maxPowerW, 'W')}`}
                </span>
              </div>
              {!isVirtual && (
                <div className="h-1.5 bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all ${
                      tel.overloaded
                        ? 'bg-rose-500'
                        : telPowerPct > 70
                          ? 'bg-amber-400'
                          : 'bg-emerald-400'
                    }`}
                    style={{ width: `${telPowerPct}%` }}
                  />
                </div>
              )}
            </div>
            {!isVirtual && tel.soa && (
              <div
                className={`col-span-2 rounded px-2.5 py-2 border text-xs font-sans space-y-1 ${
                  tel.soa.status === 'overload'
                    ? 'bg-rose-950/50 border-rose-500/50 text-rose-200'
                    : tel.soa.status === 'warning'
                      ? 'bg-amber-950/40 border-amber-500/40 text-amber-200'
                      : 'bg-emerald-950/30 border-emerald-500/30 text-emerald-200'
                }`}
              >
                <div className="flex items-center justify-between font-semibold">
                  <span>
                    {isEn ? 'SOA: ' : 'SOA 安全区：'}
                    {tel.soa.status === 'overload'
                      ? isEn ? 'Overload' : '过载风险'
                      : tel.soa.status === 'warning'
                        ? isEn ? 'Warning' : '降额预警'
                        : isEn ? 'Safe' : '安全'}
                  </span>
                  <span className="font-mono">
                    P {tel.soa.powerPct}% · V {tel.soa.voltagePct}% · I {tel.soa.currentPct}%
                  </span>
                </div>
                <div className="leading-snug opacity-90">{tel.soa.recommendation}</div>
              </div>
            )}
          </div>
        </div>
        );
      })()}
    </aside>
  );
};

interface UnitOption {
  label: string;
  mult: number;
}

const RESISTANCE_UNITS: UnitOption[] = [
  { label: 'Ω', mult: 1 },
  { label: 'kΩ', mult: 1e3 },
  { label: 'MΩ', mult: 1e6 },
];

const FREQ_UNITS: UnitOption[] = [
  { label: 'Hz', mult: 1 },
  { label: 'kHz', mult: 1e3 },
  { label: 'MHz', mult: 1e6 },
];

const CAP_UNITS: UnitOption[] = [
  { label: 'pF', mult: 1e-12 },
  { label: 'nF', mult: 1e-9 },
  { label: 'µF', mult: 1e-6 },
  { label: 'mF', mult: 1e-3 },
];

const IND_UNITS: UnitOption[] = [
  { label: 'nH', mult: 1e-9 },
  { label: 'µH', mult: 1e-6 },
  { label: 'mH', mult: 1e-3 },
  { label: 'H', mult: 1 },
];

const VOLTAGE_UNITS: UnitOption[] = [
  { label: 'mV', mult: 1e-3 },
  { label: 'V', mult: 1 },
];

function formatBatteryLife(capacityMah: number, currentA: number): string {
  const ma = currentA * 1000;
  if (ma <= 1e-9) return '∞';
  const hours = capacityMah / ma;
  if (hours < 1) return `${Math.max(0.1, hours * 60).toFixed(1)} 分钟`;
  if (hours < 48) return `${hours.toFixed(1)} 小时`;
  const days = hours / 24;
  if (days < 365) return `${days.toFixed(1)} 天`;
  return `${(days / 365).toFixed(1)} 年`;
}

function cleanFloat(n: number): number {
  return Number(n.toPrecision(10));
}

function formatNumDraft(n: number): string {
  return Number.isFinite(n) ? String(cleanFloat(n)) : '0';
}

function smartUnitStep(v: number): number {
  const a = Math.abs(v);
  return a < 1 ? 0.1 : a < 10 ? 0.5 : a < 100 ? 1 : 10;
}

function pickBestUnitIdx(value: number, units: UnitOption[]): number {
  const abs = Math.abs(value);
  if (!Number.isFinite(abs) || abs === 0) return 0;
  for (let i = units.length - 1; i >= 0; i--) {
    if (abs >= units[i].mult * 0.999) return i;
  }
  return 0;
}

const UnitNumField: React.FC<{
  label: string;
  value: number;
  units: UnitOption[];
  min?: number;
  resetKey: string;
  onChange: (baseValue: number) => void;
}> = ({ label, value, units, min, resetKey, onChange }) => {
  const [unitIdx, setUnitIdx] = useState<number>(() => pickBestUnitIdx(value, units));
  const [focused, setFocused] = useState(false);

  const activeUnit = units[unitIdx] ?? units[0];
  const displayVal = Number.isFinite(value)
    ? cleanFloat(Number((value / activeUnit.mult).toPrecision(5)))
    : 0;
  const [draft, setDraft] = useState<string>(() => formatNumDraft(displayVal));

  useEffect(() => {
    const nextIdx = pickBestUnitIdx(value, units);
    const nextUnit = units[nextIdx] ?? units[0];
    setUnitIdx(nextIdx);
    const nextDisp = Number.isFinite(value)
      ? cleanFloat(Number((value / nextUnit.mult).toPrecision(5)))
      : 0;
    setDraft(formatNumDraft(nextDisp));
    // Re-pick unit cleanly only when switching component/document
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);

  useEffect(() => {
    if (!focused) {
      setDraft(formatNumDraft(displayVal));
    }
  }, [displayVal, focused]);

  const commitDraft = (rawStr: string) => {
    const trimmed = rawStr.trim();
    const parsed = Number(trimmed);
    if (trimmed !== '' && Number.isFinite(parsed)) {
      const base = parsed * activeUnit.mult;
      const clampedBase = min !== undefined ? Math.max(min, base) : base;
      const nextDisp = cleanFloat(clampedBase / activeUnit.mult);
      onChange(clampedBase);
      setDraft(formatNumDraft(nextDisp));
    } else {
      setDraft(formatNumDraft(displayVal));
    }
  };

  const stepBy = (dir: 1 | -1) => {
    const parsed = Number(draft.trim());
    const cur = Number.isFinite(parsed) && draft.trim() !== '' ? parsed : displayVal;
    const step = smartUnitStep(cur);
    const minDisp = min !== undefined ? min / activeUnit.mult : undefined;
    let nextDisp = cleanFloat(cur + dir * step);
    if (minDisp !== undefined && nextDisp < minDisp) nextDisp = cleanFloat(minDisp);
    const nextBase = nextDisp * activeUnit.mult;
    setDraft(formatNumDraft(nextDisp));
    onChange(min !== undefined ? Math.max(min, nextBase) : nextBase);
  };

  return (
    <div>
      <label className="block text-[0.8125rem] font-sans text-slate-200 mb-1">{label}</label>
      <div className="flex gap-1.5">
        <div className="flex-1 min-w-0 flex items-stretch bg-slate-950 border border-slate-700 rounded overflow-hidden focus-within:border-sky-500">
          <input
            type="text"
            inputMode="decimal"
            value={draft}
            onFocus={() => setFocused(true)}
            onChange={(e) => {
              const raw = e.target.value;
              setDraft(raw);
              const trimmed = raw.trim();
              if (
                trimmed === '' ||
                trimmed === '-' ||
                trimmed === '.' ||
                trimmed === '-.' ||
                trimmed.endsWith('.')
              ) {
                return;
              }
              const parsed = Number(trimmed);
              if (Number.isFinite(parsed)) {
                const base = parsed * activeUnit.mult;
                if (min === undefined || base >= min) {
                  onChange(cleanFloat(base));
                }
              }
            }}
            onBlur={() => {
              setFocused(false);
              commitDraft(draft);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                stepBy(1);
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                stepBy(-1);
              } else if (e.key === 'Enter') {
                commitDraft(draft);
              } else if (e.key === 'Escape') {
                setDraft(formatNumDraft(displayVal));
                (e.target as HTMLInputElement).blur();
              }
            }}
            className="flex-1 min-w-0 bg-transparent px-2 py-1 text-sm font-mono tabular-nums text-white focus:outline-none"
          />
          <div className="w-6 border-l border-slate-800 flex flex-col shrink-0">
            <button
              type="button"
              tabIndex={-1}
              title="增加"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => stepBy(1)}
              className="flex-1 flex items-center justify-center text-[9px] leading-none text-slate-400 hover:text-sky-300 hover:bg-slate-800/80 border-b border-slate-800 transition-colors"
            >
              ▲
            </button>
            <button
              type="button"
              tabIndex={-1}
              title="减小"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => stepBy(-1)}
              className="flex-1 flex items-center justify-center text-[9px] leading-none text-slate-400 hover:text-sky-300 hover:bg-slate-800/80 transition-colors"
            >
              ▼
            </button>
          </div>
        </div>
        <select
          value={unitIdx}
          onChange={(e) => {
            const nextIdx = Number(e.target.value);
            const nextUnit = units[nextIdx] ?? units[0];
            setUnitIdx(nextIdx);
            const parsed = Number(draft.trim());
            const num = Number.isFinite(parsed) && draft.trim() !== '' ? parsed : displayVal;
            const base = num * nextUnit.mult;
            const clampedBase = min !== undefined ? Math.max(min, base) : base;
            const nextDisp = cleanFloat(clampedBase / nextUnit.mult);
            setDraft(formatNumDraft(nextDisp));
            onChange(clampedBase);
          }}
          className="w-[62px] shrink-0 bg-slate-950 border border-slate-700 rounded px-1.5 py-1 text-xs font-mono text-sky-300 focus:outline-none focus:border-sky-500"
        >
          {units.map((u, idx) => (
            <option key={u.label} value={idx}>
              {u.label}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
};

const NumField: React.FC<{
  label: string;
  value: number;
  step?: number;
  min?: number;
  onChange: (val: number) => void;
}> = ({ label, value, step = 1, min, onChange }) => {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState<string>(() => formatNumDraft(value));

  useEffect(() => {
    if (!focused) {
      setDraft(formatNumDraft(value));
    }
  }, [value, focused]);

  const commitDraft = (rawStr: string) => {
    const trimmed = rawStr.trim();
    const parsed = Number(trimmed);
    if (trimmed !== '' && Number.isFinite(parsed)) {
      const clamped = cleanFloat(min !== undefined ? Math.max(min, parsed) : parsed);
      onChange(clamped);
      setDraft(formatNumDraft(clamped));
    } else {
      setDraft(formatNumDraft(value));
    }
  };

  const stepBy = (dir: 1 | -1) => {
    const parsed = Number(draft.trim());
    const cur = Number.isFinite(parsed) && draft.trim() !== '' ? parsed : value;
    let next = cleanFloat(cur + dir * step);
    if (min !== undefined && next < min) next = cleanFloat(min);
    setDraft(formatNumDraft(next));
    onChange(next);
  };

  return (
    <div>
      <label className="block text-[0.8125rem] font-sans text-slate-200 mb-1">{label}</label>
      <div className="flex items-stretch bg-slate-950 border border-slate-700 rounded overflow-hidden focus-within:border-sky-500">
        <input
          type="text"
          inputMode="decimal"
          value={draft}
          onFocus={() => setFocused(true)}
          onChange={(e) => {
            const raw = e.target.value;
            setDraft(raw);
            const trimmed = raw.trim();
            if (
              trimmed === '' ||
              trimmed === '-' ||
              trimmed === '.' ||
              trimmed === '-.' ||
              trimmed.endsWith('.')
            ) {
              return;
            }
            const parsed = Number(trimmed);
            if (Number.isFinite(parsed) && (min === undefined || parsed >= min)) {
              onChange(cleanFloat(parsed));
            }
          }}
          onBlur={() => {
            setFocused(false);
            commitDraft(draft);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp') {
              e.preventDefault();
              stepBy(1);
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              stepBy(-1);
            } else if (e.key === 'Enter') {
              commitDraft(draft);
            } else if (e.key === 'Escape') {
              setDraft(formatNumDraft(value));
              (e.target as HTMLInputElement).blur();
            }
          }}
          className="flex-1 min-w-0 bg-transparent px-2 py-1 text-sm font-mono tabular-nums text-white focus:outline-none"
        />
        <div className="w-6 border-l border-slate-800 flex flex-col shrink-0">
          <button
            type="button"
            tabIndex={-1}
            title="增加"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => stepBy(1)}
            className="flex-1 flex items-center justify-center text-[9px] leading-none text-slate-400 hover:text-sky-300 hover:bg-slate-800/80 border-b border-slate-800 transition-colors"
          >
            ▲
          </button>
          <button
            type="button"
            tabIndex={-1}
            title="减小"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => stepBy(-1)}
            className="flex-1 flex items-center justify-center text-[9px] leading-none text-slate-400 hover:text-sky-300 hover:bg-slate-800/80 transition-colors"
          >
            ▼
          </button>
        </div>
      </div>
    </div>
  );
};
