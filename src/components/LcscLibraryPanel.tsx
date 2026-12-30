import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Globe, HardDrive, Loader2, LogIn, LogOut, Search, ShieldCheck, Sparkles, X } from 'lucide-react';
import type { LcscPart } from '../types/circuit';
import { searchBuiltinCatalog } from '../data/lcscCatalog';
import { formatComponentValue } from '../lcsc/parser';
import { SymbolGraphic } from './symbols';

interface LcscLibraryPanelProps {
  placingPart: LcscPart | null;
  onStartPlace: (part: LcscPart) => void;
  onCancelPlace: () => void;
}

const CATEGORIES = [
  { id: 'all', label: '全部' },
  { id: 'mcu', label: 'MCU/芯片' },
  { id: 'passive', label: '阻容感' },
  { id: 'diode', label: '二极管/LED' },
  { id: 'transistor', label: '晶体管' },
  { id: 'ic', label: '电源/运放' },
  { id: 'electromechanical', label: '开关/电位器' },
  { id: 'source', label: '源与仪表' },
];

const QUICK_TAGS = ['STM32', 'ESP32', 'CH340', 'AMS1117', '10k电阻', '100nF电容', 'C8734'];

function formatStockLabel(part: LcscPart): string {
  if (part.stockStatus) return part.stockStatus;
  if (!part.stock || part.stock <= 0) return '待补货';
  if (part.stock >= 10000) return `库存 ${(part.stock / 10000).toFixed(1)}万`;
  return `库存 ${part.stock.toLocaleString()}`;
}

export const LcscLibraryPanel: React.FC<LcscLibraryPanelProps> = React.memo(({
  placingPart,
  onStartPlace,
  onCancelPlace,
}) => {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [onlineItems, setOnlineItems] = useState<LcscPart[]>([]);
  const [loading, setLoading] = useState(false);
  const [sourceStatus, setSourceStatus] = useState<'builtin' | 'live' | 'official' | 'fallback'>('builtin');
  const [apiNotice, setApiNotice] = useState<string | null>(null);
  const [translatedQuery, setTranslatedQuery] = useState<string | null>(null);
  const [proxyConnected, setProxyConnected] = useState<boolean>(false);
  const [oauthAuthorized, setOauthAuthorized] = useState<boolean>(false);
  const abortRef = useRef<AbortController | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const queryRef = useRef(query);
  queryRef.current = query;
  const catRef = useRef(category);
  catRef.current = category;

  const refreshAuthStatus = useCallback(() => {
    fetch('/api/health')
      .then((r) => r.json())
      .then((d) => {
        if (d?.ok) setProxyConnected(true);
        setOauthAuthorized(Boolean(d?.oauth?.authorized));
      })
      .catch(() => {
        setProxyConnected(false);
        setOauthAuthorized(false);
      });
  }, []);

  useEffect(() => {
    refreshAuthStatus();
  }, [refreshAuthStatus]);

  const builtinItems = useMemo(() => searchBuiltinCatalog(query, category), [query, category]);

  const executeOnlineSearch = useCallback(async (rawQuery: string, activeCategory: string) => {
    const q = rawQuery.trim();
    abortRef.current?.abort();

    if (!q || activeCategory === 'source') {
      setOnlineItems([]);
      setSourceStatus('builtin');
      setApiNotice(null);
      setTranslatedQuery(null);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setApiNotice(null);
    setTranslatedQuery(null);

    try {
      const res = await fetch(
        `/api/lcsc/search?q=${encodeURIComponent(q)}&category=${encodeURIComponent(activeCategory)}&limit=40`,
        { signal: controller.signal },
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data?.translatedQuery) {
        setTranslatedQuery(String(data.translatedQuery));
      }
      if (data?.ok && Array.isArray(data.items) && data.items.length > 0 && (data.source === 'official' || data.source === 'live')) {
        setOnlineItems(data.items);
        setSourceStatus(data.source === 'official' ? 'official' : 'live');
      } else {
        setOnlineItems([]);
        setSourceStatus('fallback');
        if (data?.notice) setApiNotice('在线接口暂不可达，已使用内置立创库');
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setOnlineItems([]);
        setSourceStatus('fallback');
        setApiNotice('本地代理未连接，已切换至内置立创库');
      }
    } finally {
      if (abortRef.current === controller) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const clearPoll = () => {
      if (pollTimerRef.current !== null) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type === 'lcsc-oauth-success') {
        clearPoll();
        refreshAuthStatus();
        if (queryRef.current.trim()) {
          executeOnlineSearch(queryRef.current, catRef.current);
        }
      }
    };
    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        refreshAuthStatus();
      }
    };
    window.addEventListener('message', onMessage);
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      clearPoll();
      window.removeEventListener('message', onMessage);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [refreshAuthStatus, executeOnlineSearch]);

  const handleOpenOAuth = () => {
    window.open('/api/lcsc/oauth/start', 'lcsc_oauth', 'width=560,height=680');
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    let ticks = 0;
    pollTimerRef.current = window.setInterval(async () => {
      ticks += 1;
      if (ticks > 60) {
        if (pollTimerRef.current !== null) {
          window.clearInterval(pollTimerRef.current);
          pollTimerRef.current = null;
        }
        return;
      }
      try {
        const res = await fetch('/api/lcsc/oauth/status');
        if (!res.ok) return;
        const d = await res.json();
        if (d?.authorized) {
          if (pollTimerRef.current !== null) {
            window.clearInterval(pollTimerRef.current);
            pollTimerRef.current = null;
          }
          refreshAuthStatus();
          if (queryRef.current.trim()) {
            executeOnlineSearch(queryRef.current, catRef.current);
          }
        }
      } catch {
        // ignore transient poll errors
      }
    }, 2000);
  };

  const handleLogoutOAuth = async () => {
    await fetch('/api/lcsc/oauth/logout', { method: 'POST' }).catch(() => {});
    refreshAuthStatus();
    if (queryRef.current.trim()) {
      executeOnlineSearch(queryRef.current, catRef.current);
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      executeOnlineSearch(query, category);
    }, 300);

    return () => {
      clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [query, category, executeOnlineSearch]);

  const handleQueryChange = (value: string) => {
    setQuery(value);
    // Reset category when starting a keyword search so a stale pill doesn't silently hide results
    if (value.trim() && category !== 'all') {
      setCategory('all');
    }
  };

  // Merge built-in matches first, then deduplicated online matches
  const displayItems = useMemo(() => {
    const seen = new Set<string>();
    const out: LcscPart[] = [];
    for (const p of builtinItems) {
      seen.add(p.lcscCode.toUpperCase());
      out.push(p);
    }
    for (const p of onlineItems) {
      const code = p.lcscCode.toUpperCase();
      if (!seen.has(code)) {
        seen.add(code);
        out.push(p);
      }
    }
    return out;
  }, [builtinItems, onlineItems]);

  return (
    <aside className="w-[324px] shrink-0 bg-[#111827] border-r border-slate-800 flex flex-col min-h-0">
      {/* Header */}
      <div className="px-3 pt-3 pb-2 border-b border-slate-800">
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-amber-400" />
            <h2 className="text-sm font-bold text-white tracking-wide">立创商城元器件库</h2>
          </div>
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-sans font-medium border ${
              oauthAuthorized || sourceStatus === 'official'
                ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/50'
                : sourceStatus === 'live' || proxyConnected
                  ? 'bg-sky-500/15 text-sky-200 border-sky-500/40'
                  : 'bg-slate-800 text-slate-200 border-slate-600'
            }`}
            title={apiNotice || (oauthAuthorized ? '已通过 OAuth 2.0 授权接入立创商城官方 MCP' : proxyConnected ? '当前使用公开镜像检索，登录后切换至立创官方 MCP' : undefined)}
          >
            {oauthAuthorized || sourceStatus === 'official' ? (
              <>
                <ShieldCheck className="w-3 h-3" />
                官方已授权
              </>
            ) : sourceStatus === 'live' || proxyConnected ? (
              <>
                <Globe className="w-3 h-3" />
                公开库已连接
              </>
            ) : (
              <>
                <HardDrive className="w-3 h-3" />
                内置立创库
              </>
            )}
          </span>
        </div>

        {/* Official LCSC OAuth 2.0 Action Bar */}
        {proxyConnected && (
          <div className="mb-2">
            {oauthAuthorized ? (
              <div className="flex items-center justify-between gap-2 px-2.5 py-1 rounded bg-emerald-950/60 border border-emerald-500/40 text-xs font-sans text-emerald-200">
                <span className="truncate">立创官方 MCP 已就绪（支持中文直搜/替代料/下单）</span>
                <button
                  onClick={handleLogoutOAuth}
                  className="shrink-0 inline-flex items-center gap-1 text-slate-300 hover:text-rose-300"
                  title="退出立创官方授权"
                >
                  <LogOut className="w-3 h-3" /> 退出
                </button>
              </div>
            ) : (
              <button
                onClick={handleOpenOAuth}
                className="w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 text-[0.8125rem] font-sans font-bold text-amber-200 transition-colors"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>立创官方登录 (OAuth 2.0 授权)</span>
              </button>
            )}
          </div>
        )}

        {/* Search */}
        <div className="relative">
          <Search className="w-4 h-4 text-slate-300 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => handleQueryChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                executeOnlineSearch(query, category);
              }
            }}
            placeholder="搜中文 / 型号 / C编号 (回车直搜)"
            className="w-full bg-slate-950 border border-slate-600 rounded pl-9 pr-8 py-1.5 text-sm font-sans text-white placeholder-slate-400 focus:outline-none focus:border-sky-500"
          />
          {loading ? (
            <Loader2 className="w-4 h-4 text-sky-400 animate-spin absolute right-2.5 top-1/2 -translate-y-1/2" />
          ) : query ? (
            <button
              onClick={() => handleQueryChange('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-300 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          ) : null}
        </div>

        {/* Quick Search Chips */}
        <div className="flex flex-wrap gap-1.5 mt-2.5">
          {QUICK_TAGS.map((tag) => (
            <button
              key={tag}
              onClick={() => {
                setCategory('all');
                setQuery(tag);
              }}
              className="px-2 py-0.5 text-[0.8125rem] font-sans rounded bg-slate-800 text-slate-100 hover:text-sky-200 hover:bg-sky-500/20 border border-slate-600 transition-colors"
            >
              {tag}
            </button>
          ))}
        </div>

        {/* Category Pills */}
        <div className="flex flex-wrap gap-1.5 mt-2">
          {CATEGORIES.map((c) => (
            <button
              key={c.id}
              onClick={() => setCategory(c.id)}
              className={`px-2.5 py-0.5 rounded-full text-[0.8125rem] font-sans font-medium transition-colors ${
                category === c.id
                  ? 'bg-sky-500/25 text-sky-200 border border-sky-400/60'
                  : 'bg-slate-900 text-slate-200 border border-slate-700 hover:border-slate-500 hover:text-white'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>

        {/* Search Status Bar */}
        <div className="mt-2 flex items-center justify-between text-[0.8125rem] font-sans text-slate-200 gap-1">
          <span>
            共 <span className="font-mono font-bold text-white">{displayItems.length}</span> 个结果
            {onlineItems.length > 0 && (
              <span className="text-emerald-300 ml-1">（含在线 {onlineItems.length}）</span>
            )}
          </span>
          {translatedQuery && (
            <span className="text-sky-300 truncate max-w-[125px]" title={`已转换为: ${translatedQuery}`}>
              → {translatedQuery}
            </span>
          )}
        </div>

        {apiNotice && (
          <div className="mt-1.5 text-[0.8125rem] font-sans text-amber-300 leading-snug">{apiNotice}</div>
        )}
      </div>

      {/* Placing Banner */}
      {placingPart && (
        <div className="mx-2 mt-2 px-2.5 py-1.5 rounded bg-sky-500/20 border border-sky-400/50 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[0.8125rem] font-bold text-white truncate">
              正在放置: {placingPart.mpn}
            </div>
            <div className="text-xs font-sans text-sky-200">点击画布放置 · R 旋转 · Esc 取消</div>
          </div>
          <button
            onClick={onCancelPlace}
            className="text-sky-200 hover:text-white shrink-0"
            title="取消放置"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Results List */}
      <div className="flex-1 overflow-y-auto p-2 space-y-2 min-h-0">
        {displayItems.length === 0 ? (
          <div className="text-center py-8 text-[0.8125rem] font-sans text-slate-300">
            未找到匹配元器件，可尝试输入中文词、型号或 C 编号
          </div>
        ) : (
          displayItems.map((part) => {
            const active = placingPart?.lcscCode === part.lcscCode;
            return (
              <button
                key={part.lcscCode}
                onClick={() => onStartPlace(part)}
                className={`w-full text-left p-2.5 rounded-md border transition-all group ${
                  active
                    ? 'bg-sky-500/15 border-sky-400 ring-1 ring-sky-400/40'
                    : 'bg-slate-900/80 border-slate-700/80 hover:border-slate-500 hover:bg-slate-800/80'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  {/* Mini SVG Symbol */}
                  <div className="w-11 h-9 shrink-0 rounded bg-[#0b0f17] border border-slate-700 flex items-center justify-center overflow-hidden">
                    <svg
                      viewBox={
                        part.simType === 'dcdc' || part.simType === 'ic_generic' || part.simType === 'relay'
                          ? '-64 -42 128 84'
                          : '-48 -38 96 76'
                      }
                      className="w-full h-full"
                    >
                      <SymbolGraphic
                        type={part.simType}
                        params={part.defaultParams}
                        lcsc={part}
                        strokeColor="#cbd5e1"
                      />
                    </svg>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1">
                      <span
                        className={`font-mono text-[0.8125rem] font-bold px-1.5 rounded ${
                          part.source === 'virtual'
                            ? 'bg-violet-500/20 text-violet-200'
                            : part.source === 'official'
                              ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/40'
                              : part.source === 'live'
                                ? 'bg-sky-500/20 text-sky-200'
                                : 'bg-amber-500/20 text-amber-200'
                        }`}
                      >
                        {part.source === 'virtual' ? 'VIRTUAL' : part.lcscCode}
                      </span>
                      <span className="text-[0.8125rem] font-mono text-slate-200 truncate">
                        {part.package}
                      </span>
                    </div>
                    <div className="text-sm font-bold font-sans text-white truncate mt-1 group-hover:text-sky-200">
                      {part.name}
                    </div>
                    <div className="flex items-center justify-between mt-1 text-[0.8125rem] font-mono tabular-nums">
                      <span className="text-sky-300 font-medium">
                        {formatComponentValue(part.simType, part.defaultParams)}
                      </span>
                      {part.source !== 'virtual' ? (
                        <span className="text-slate-100">
                          ¥{part.priceCny < 0.01 ? part.priceCny.toFixed(4) : part.priceCny.toFixed(3)}
                        </span>
                      ) : (
                        <span className="font-sans text-violet-300">仿真源</span>
                      )}
                    </div>
                    {part.source !== 'virtual' && (
                      <div className="flex items-center justify-between gap-2 mt-1 text-[0.8125rem] font-sans">
                        <span className="text-slate-200 truncate max-w-[125px]">{part.manufacturer}</span>
                        <span
                          className={
                            part.stockStatus === '无货'
                              ? 'text-rose-300 shrink-0'
                              : part.stock > 0 || part.stockStatus === '充足' || part.stockStatus === '有货'
                                ? 'text-emerald-300 shrink-0 tabular-nums'
                                : 'text-slate-300 shrink-0'
                          }
                        >
                          {formatStockLabel(part)}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
                {part.estimated && (
                  <div className="mt-1.5 text-xs font-sans text-amber-300">
                    * 仿真参数为估算/占位值，可在右侧属性栏微调
                  </div>
                )}
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
});
