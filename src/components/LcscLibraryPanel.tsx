import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FileCode2,
  FileSpreadsheet,
  Globe,
  HardDrive,
  KeyRound,
  Loader2,
  LogIn,
  LogOut,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { LcscPart } from '../types/circuit';
import { searchBuiltinCatalog } from '../data/lcscCatalog';
import { formatComponentValue } from '../lcsc/parser';
import { SPICE_MODEL_PRESETS, parseSpiceModels } from '../engine/spiceImport';
import { parseBomCsv } from '../engine/bomImport';
import {
  loadCustomParts,
  mergeCustomParts,
  removeCustomPart,
} from '../sim/customPartsStore';
import { useI18n, localizeManufacturer, localizePartName } from '../i18n';
import { SymbolGraphic } from './symbols';

const MOUSER_KEY_STORAGE = 'circuit_studio_mouser_key';

type LibraryTab = 'lcsc' | 'mouser' | 'custom';

interface LcscLibraryPanelProps {
  placingPart: LcscPart | null;
  onStartPlace: (part: LcscPart) => void;
  onCancelPlace: () => void;
}

const QUICK_TAGS_ZH = ['STM32', 'ESP32', 'LM358', 'AMS1117', '10k电阻', '100nF电容', 'C8734'];
const QUICK_TAGS_EN = ['STM32', 'LM358', '2N2222', '1N4148', '10k 0603', '100nF', 'AMS1117'];

export const LcscLibraryPanel: React.FC<LcscLibraryPanelProps> = React.memo(({
  placingPart,
  onStartPlace,
  onCancelPlace,
}) => {
  const { locale, t } = useI18n();
  const [libTab, setLibTab] = useState<LibraryTab>('lcsc');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [onlineItems, setOnlineItems] = useState<LcscPart[]>([]);
  const [mouserItems, setMouserItems] = useState<LcscPart[]>([]);
  const [customParts, setCustomParts] = useState<LcscPart[]>(() => loadCustomParts());
  const [loading, setLoading] = useState(false);
  const [sourceStatus, setSourceStatus] = useState<'builtin' | 'live' | 'official' | 'fallback'>('builtin');
  const [apiNotice, setApiNotice] = useState<string | null>(null);
  const [translatedQuery, setTranslatedQuery] = useState<string | null>(null);
  const [proxyConnected, setProxyConnected] = useState<boolean>(false);
  const [oauthAuthorized, setOauthAuthorized] = useState<boolean>(false);

  // Mouser API key state
  const [mouserServerConfigured, setMouserServerConfigured] = useState(false);
  const [mouserKey, setMouserKey] = useState<string>(() => {
    try {
      return localStorage.getItem(MOUSER_KEY_STORAGE) ?? '';
    } catch {
      return '';
    }
  });
  const [mouserKeyDraft, setMouserKeyDraft] = useState(mouserKey);
  const [showMouserKeyForm, setShowMouserKeyForm] = useState(false);
  const [mouserError, setMouserError] = useState<string | null>(null);

  // SPICE .model modal & BOM CSV import state
  const [showSpiceModal, setShowSpiceModal] = useState(false);
  const [spiceDraft, setSpiceDraft] = useState(SPICE_MODEL_PRESETS[0].statement);
  const [importNotice, setImportNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const bomInputRef = useRef<HTMLInputElement>(null);

  const abortRef = useRef<AbortController | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const queryRef = useRef(query);
  queryRef.current = query;
  const catRef = useRef(category);
  catRef.current = category;

  const categories = useMemo(
    () => [
      { id: 'all', label: t('catAll') },
      { id: 'mcu', label: t('catMcu') },
      { id: 'passive', label: t('catPassive') },
      { id: 'diode', label: t('catDiode') },
      { id: 'transistor', label: t('catTransistor') },
      { id: 'ic', label: t('catIc') },
      { id: 'electromechanical', label: t('catEm') },
      { id: 'source', label: t('catSource') },
    ],
    [t],
  );

  const quickTags = locale === 'en' ? QUICK_TAGS_EN : QUICK_TAGS_ZH;
  const mouserReady = Boolean(mouserKey.trim()) || mouserServerConfigured;

  const refreshAuthStatus = useCallback(() => {
    fetch('/api/health')
      .then((r) => r.json())
      .then((d) => {
        if (d?.ok) setProxyConnected(true);
        setOauthAuthorized(Boolean(d?.oauth?.authorized));
        setMouserServerConfigured(Boolean(d?.mouser?.serverConfigured));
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

  const filteredCustomItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return customParts.filter((p) => {
      if (category !== 'all' && p.category !== category) return false;
      if (!q) return true;
      return (
        p.mpn.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        p.lcscCode.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q)
      );
    });
  }, [customParts, query, category]);

  const executeOnlineSearch = useCallback(
    async (rawQuery: string, activeCategory: string, activeTab: LibraryTab) => {
      const q = rawQuery.trim();
      abortRef.current?.abort();

      if (activeTab === 'custom') {
        setLoading(false);
        return;
      }

      if (activeTab === 'mouser') {
        setMouserError(null);
        if (!q || !mouserReady) {
          setMouserItems([]);
          setLoading(false);
          return;
        }
        const controller = new AbortController();
        abortRef.current = controller;
        setLoading(true);
        try {
          const headers: Record<string, string> = {};
          if (mouserKey.trim()) headers['x-mouser-api-key'] = mouserKey.trim();
          const res = await fetch(
            `/api/mouser/search?q=${encodeURIComponent(q)}&limit=30`,
            { signal: controller.signal, headers },
          );
          const data = await res.json().catch(() => null);
          if (!res.ok || !data?.ok) {
            setMouserItems([]);
            setMouserError(data?.error || `HTTP ${res.status}`);
            if (data?.needsApiKey) setShowMouserKeyForm(true);
          } else {
            setMouserItems(Array.isArray(data.items) ? data.items : []);
          }
        } catch (err) {
          if ((err as Error).name !== 'AbortError') {
            setMouserItems([]);
            setMouserError(t('apiNoticeNoProxy'));
          }
        } finally {
          if (abortRef.current === controller) setLoading(false);
        }
        return;
      }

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
        if (
          data?.ok &&
          Array.isArray(data.items) &&
          data.items.length > 0 &&
          (data.source === 'official' || data.source === 'live')
        ) {
          setOnlineItems(data.items);
          setSourceStatus(data.source === 'official' ? 'official' : 'live');
        } else {
          setOnlineItems([]);
          setSourceStatus('fallback');
          if (data?.notice) setApiNotice(t('apiNoticeOffline'));
        }
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          setOnlineItems([]);
          setSourceStatus('fallback');
          setApiNotice(t('apiNoticeNoProxy'));
        }
      } finally {
        if (abortRef.current === controller) {
          setLoading(false);
        }
      }
    },
    [mouserReady, mouserKey, t],
  );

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
          executeOnlineSearch(queryRef.current, catRef.current, 'lcsc');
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
            executeOnlineSearch(queryRef.current, catRef.current, 'lcsc');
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
      executeOnlineSearch(queryRef.current, catRef.current, 'lcsc');
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      executeOnlineSearch(query, category, libTab);
    }, 300);

    return () => {
      clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [query, category, libTab, executeOnlineSearch]);

  const handleQueryChange = (value: string) => {
    setQuery(value);
    if (value.trim() && category !== 'all') {
      setCategory('all');
    }
  };

  const handleSaveMouserKey = () => {
    const trimmed = mouserKeyDraft.trim();
    setMouserKey(trimmed);
    setShowMouserKeyForm(false);
    setMouserError(null);
    try {
      if (trimmed) localStorage.setItem(MOUSER_KEY_STORAGE, trimmed);
      else localStorage.removeItem(MOUSER_KEY_STORAGE);
    } catch {
      // ignore storage errors
    }
  };

  const handleImportSpice = () => {
    const parsed = parseSpiceModels(spiceDraft);
    if (parsed.parts.length === 0) {
      setImportNotice({ kind: 'err', text: parsed.errors[0] || 'No valid .model found.' });
      return;
    }
    const next = mergeCustomParts(customParts, parsed.parts);
    setCustomParts(next);
    setShowSpiceModal(false);
    setLibTab('custom');
    setImportNotice({
      kind: 'ok',
      text: `${t('spiceImportedPrefix')} ${parsed.parts.length} ${t('spiceImportedSuffix')}`,
    });
  };

  const handleImportBomCsv = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = parseBomCsv(text);
      if (parsed.parts.length === 0) {
        setImportNotice({ kind: 'err', text: t('bomEmptyErr') });
        return;
      }
      const next = mergeCustomParts(customParts, parsed.parts);
      setCustomParts(next);
      setLibTab('custom');
      const skipMsg =
        parsed.skipped > 0 ? ` (${parsed.skipped} ${t('bomSkippedSuffix')})` : '';
      setImportNotice({
        kind: 'ok',
        text: `${t('bomImportedPrefix')} ${parsed.parts.length} ${t('bomImportedSuffix')}${skipMsg}`,
      });
    } catch (err) {
      setImportNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleRemoveCustom = (code: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setCustomParts((prev) => removeCustomPart(prev, code));
  };

  const spicePreview = useMemo(() => {
    if (!showSpiceModal) return { parts: [], errors: [] };
    return parseSpiceModels(spiceDraft);
  }, [showSpiceModal, spiceDraft]);

  const displayItems = useMemo(() => {
    if (libTab === 'mouser') return mouserItems;
    if (libTab === 'custom') return filteredCustomItems;
    const seen = new Set<string>();
    const out: LcscPart[] = [];
    for (const p of filteredCustomItems) {
      const code = p.lcscCode.toUpperCase();
      if (!seen.has(code)) {
        seen.add(code);
        out.push(p);
      }
    }
    for (const p of builtinItems) {
      const code = p.lcscCode.toUpperCase();
      if (!seen.has(code)) {
        seen.add(code);
        out.push(p);
      }
    }
    for (const p of onlineItems) {
      const code = p.lcscCode.toUpperCase();
      if (!seen.has(code)) {
        seen.add(code);
        out.push(p);
      }
    }
    return out;
  }, [libTab, mouserItems, filteredCustomItems, builtinItems, onlineItems]);

  const formatStock = (part: LcscPart): string => {
    if (part.stockStatus === '充足') return t('stockPlenty');
    if (part.stockStatus === '有货' && part.stock <= 0) return t('stockIn');
    if (part.stockStatus === '无货') return t('stockOut');
    if (part.stock <= 0) return t('stockOut');
    if (locale === 'en') {
      if (part.stock >= 1_000_000) return `${t('stockLabel')} ${(part.stock / 1_000_000).toFixed(2).replace(/\.?0+$/, '')}M`;
      if (part.stock >= 1000) return `${t('stockLabel')} ${(part.stock / 1000).toFixed(part.stock >= 10_000 ? 0 : 1).replace(/\.0$/, '')}k`;
      return `${t('stockLabel')} ${part.stock.toLocaleString()}`;
    }
    if (part.stock >= 10000) return `${t('stockLabel')} ${(part.stock / 10000).toFixed(1)}万`;
    return `${t('stockLabel')} ${part.stock.toLocaleString()}`;
  };

  const formatPrice = (part: LcscPart): string => {
    if (part.source === 'mouser' && typeof part.priceUsd === 'number' && part.priceUsd > 0) {
      return `$${part.priceUsd < 0.01 ? part.priceUsd.toFixed(4) : part.priceUsd.toFixed(3)}`;
    }
    if (locale === 'en' && part.priceCny > 0) {
      const usd = part.priceUsd ?? part.priceCny / 7.2;
      return `$${usd < 0.01 ? usd.toFixed(4) : usd.toFixed(3)}`;
    }
    if (part.priceCny <= 0) return '';
    return `¥${part.priceCny < 0.01 ? part.priceCny.toFixed(4) : part.priceCny.toFixed(3)}`;
  };

  return (
    <aside className="w-[324px] shrink-0 bg-[#111827] border-r border-slate-800 flex flex-col min-h-0">
      {/* Header & Source Tabs */}
      <div className="px-3 pt-2.5 pb-2 border-b border-slate-800">
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-amber-400" />
            <h2 className="text-sm font-bold text-white tracking-wide">
              {locale === 'en' ? 'Component Library' : '元器件库'}
            </h2>
          </div>
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-sans font-medium border ${
              libTab === 'mouser'
                ? 'bg-cyan-500/15 text-cyan-200 border-cyan-500/40'
                : libTab === 'custom'
                  ? 'bg-violet-500/15 text-violet-200 border-violet-500/40'
                  : oauthAuthorized || sourceStatus === 'official'
                    ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/50'
                    : sourceStatus === 'live' || proxyConnected
                      ? 'bg-sky-500/15 text-sky-200 border-sky-500/40'
                      : 'bg-slate-800 text-slate-200 border-slate-600'
            }`}
          >
            {libTab === 'mouser' ? (
              <>
                <Globe className="w-3 h-3" />
                {t('statusMouser')}
              </>
            ) : libTab === 'custom' ? (
              <>
                <FileCode2 className="w-3 h-3" />
                {t('statusCustom')}
              </>
            ) : oauthAuthorized || sourceStatus === 'official' ? (
              <>
                <ShieldCheck className="w-3 h-3" />
                {t('statusOfficial')}
              </>
            ) : sourceStatus === 'live' || proxyConnected ? (
              <>
                <Globe className="w-3 h-3" />
                {t('statusLive')}
              </>
            ) : (
              <>
                <HardDrive className="w-3 h-3" />
                {t('statusOffline')}
              </>
            )}
          </span>
        </div>

        {/* 3-Source Switcher */}
        <div className="grid grid-cols-3 gap-1 bg-slate-900 p-0.5 rounded border border-slate-800 mb-2">
          <button
            onClick={() => setLibTab('lcsc')}
            className={`py-1 rounded text-xs font-semibold transition-colors ${
              libTab === 'lcsc'
                ? 'bg-sky-500/25 text-sky-200 border border-sky-400/40'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            {t('tabLcsc')}
          </button>
          <button
            onClick={() => setLibTab('mouser')}
            className={`py-1 rounded text-xs font-semibold transition-colors ${
              libTab === 'mouser'
                ? 'bg-cyan-500/25 text-cyan-200 border border-cyan-400/40'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            {t('tabMouser')}
          </button>
          <button
            onClick={() => setLibTab('custom')}
            className={`py-1 rounded text-xs font-semibold transition-colors ${
              libTab === 'custom'
                ? 'bg-violet-500/25 text-violet-200 border border-violet-400/40'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            {t('tabCustom')} ({customParts.length})
          </button>
        </div>

        {/* Quick Import Buttons */}
        <div className="grid grid-cols-2 gap-1.5 mb-2">
          <button
            onClick={() => setShowSpiceModal(true)}
            className="flex items-center justify-center gap-1 px-2 py-1 rounded bg-slate-900 hover:bg-violet-500/15 border border-slate-700 hover:border-violet-400/60 text-xs font-medium text-violet-200 transition-colors"
          >
            <FileCode2 className="w-3.5 h-3.5" />
            <span>{t('importSpiceBtn')}</span>
          </button>
          <button
            onClick={() => bomInputRef.current?.click()}
            className="flex items-center justify-center gap-1 px-2 py-1 rounded bg-slate-900 hover:bg-emerald-500/15 border border-slate-700 hover:border-emerald-400/60 text-xs font-medium text-emerald-200 transition-colors"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>{t('importBomBtn')}</span>
          </button>
          <input
            ref={bomInputRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleImportBomCsv(f);
              e.target.value = '';
            }}
          />
        </div>

        {importNotice && (
          <div
            className={`mb-2 px-2 py-1 rounded text-xs flex items-center justify-between gap-2 border ${
              importNotice.kind === 'ok'
                ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-200'
                : 'bg-rose-950/60 border-rose-500/40 text-rose-200'
            }`}
          >
            <span className="truncate">{importNotice.text}</span>
            <button onClick={() => setImportNotice(null)} className="shrink-0 opacity-75 hover:opacity-100">
              <X className="w-3 h-3" />
            </button>
          </div>
        )}

        {/* Official LCSC OAuth Bar (LCSC tab only) */}
        {libTab === 'lcsc' && proxyConnected && (
          <div className="mb-2">
            {oauthAuthorized ? (
              <div className="flex items-center justify-between gap-2 px-2.5 py-1 rounded bg-emerald-950/60 border border-emerald-500/40 text-xs font-sans text-emerald-200">
                <span className="truncate">{t('oauthReadyTitle')}</span>
                <button
                  onClick={handleLogoutOAuth}
                  className="shrink-0 inline-flex items-center gap-1 text-slate-300 hover:text-rose-300"
                >
                  <LogOut className="w-3 h-3" /> {t('oauthLogout')}
                </button>
              </div>
            ) : (
              <button
                onClick={handleOpenOAuth}
                className={`w-full flex items-center justify-center gap-1.5 px-2.5 py-1 rounded border text-xs font-sans transition-colors ${
                  locale === 'en'
                    ? 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-slate-300'
                    : 'bg-amber-500/20 hover:bg-amber-500/30 border-amber-400/50 font-bold text-amber-200'
                }`}
              >
                <LogIn className="w-3.5 h-3.5" />
                <span className="truncate">{t('oauthLoginBtn')}</span>
              </button>
            )}
          </div>
        )}

        {/* Mouser API Key Bar (Mouser tab only) */}
        {libTab === 'mouser' && (
          <div className="mb-2 space-y-1.5">
            {mouserReady && !showMouserKeyForm ? (
              <div className="flex items-center justify-between px-2.5 py-1 rounded bg-cyan-950/50 border border-cyan-500/40 text-xs text-cyan-200">
                <span className="truncate">
                  {t('mouserKeyReady')}
                  {mouserServerConfigured && !mouserKey.trim() ? t('mouserKeyServer') : ''}
                </span>
                <button
                  onClick={() => {
                    setMouserKeyDraft(mouserKey);
                    setShowMouserKeyForm(true);
                  }}
                  className="shrink-0 inline-flex items-center gap-1 text-slate-300 hover:text-white"
                >
                  <KeyRound className="w-3 h-3" /> Key
                </button>
              </div>
            ) : (
              <div className="p-2 rounded bg-slate-950 border border-cyan-500/30 space-y-1.5">
                <div className="text-xs text-cyan-200 font-semibold">{t('mouserKeyTitle')}</div>
                <input
                  type="password"
                  value={mouserKeyDraft}
                  onChange={(e) => setMouserKeyDraft(e.target.value)}
                  placeholder={t('mouserKeyPlaceholder')}
                  className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-cyan-400"
                />
                <div className="flex items-center justify-between gap-1">
                  <a
                    href="https://www.mouser.com/api-hub/"
                    target="_blank"
                    rel="noreferrer"
                    className="text-[11px] text-cyan-400 hover:underline truncate"
                  >
                    mouser.com/api-hub/
                  </a>
                  <div className="flex gap-1 shrink-0">
                    {mouserKey && (
                      <button
                        onClick={() => {
                          setMouserKeyDraft('');
                          setMouserKey('');
                          try {
                            localStorage.removeItem(MOUSER_KEY_STORAGE);
                          } catch {
                            // ignore
                          }
                        }}
                        className="px-2 py-0.5 rounded text-[11px] bg-slate-800 text-slate-300 hover:text-rose-300"
                      >
                        {t('mouserKeyClear')}
                      </button>
                    )}
                    <button
                      onClick={handleSaveMouserKey}
                      className="px-2.5 py-0.5 rounded text-[11px] font-semibold bg-cyan-500/25 text-cyan-200 border border-cyan-400/50 hover:bg-cyan-500/35"
                    >
                      {t('mouserKeySave')}
                    </button>
                  </div>
                </div>
                <div className="text-[11px] text-slate-400 leading-snug">{t('mouserKeyHint')}</div>
              </div>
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
                executeOnlineSearch(query, category, libTab);
              }
            }}
            placeholder={
              libTab === 'mouser'
                ? t('searchPlaceholderMouser')
                : libTab === 'custom'
                  ? t('searchPlaceholderCustom')
                  : t('searchPlaceholderLcsc')
            }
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

        {/* Quick Chips & Categories (LCSC & Custom tabs) */}
        {libTab !== 'mouser' && (
          <>
            {libTab === 'lcsc' && (
              <div className="flex flex-wrap gap-1 mt-2">
                {quickTags.map((tag) => (
                  <button
                    key={tag}
                    onClick={() => {
                      setCategory('all');
                      setQuery(tag);
                    }}
                    className="px-2 py-0.5 text-xs font-sans rounded bg-slate-800 text-slate-100 hover:text-sky-200 hover:bg-sky-500/20 border border-slate-600 transition-colors"
                  >
                    {tag}
                  </button>
                ))}
              </div>
            )}

            <div className="flex flex-wrap gap-1 mt-2">
              {categories.map((c) => (
                <button
                  key={c.id}
                  onClick={() => setCategory(c.id)}
                  className={`px-2 py-0.5 rounded-full text-xs font-sans font-medium transition-colors ${
                    category === c.id
                      ? 'bg-sky-500/25 text-sky-200 border border-sky-400/60'
                      : 'bg-slate-900 text-slate-200 border border-slate-700 hover:border-slate-500 hover:text-white'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </>
        )}

        {/* Search Status Bar */}
        <div className="mt-2 flex items-center justify-between text-xs font-sans text-slate-200 gap-1">
          <span>
            {t('resultCountPrefix') ? `${t('resultCountPrefix')} ` : ''}
            <span className="font-mono font-bold text-white">{displayItems.length}</span>{' '}
            {t('resultCountSuffix')}
            {libTab === 'lcsc' && onlineItems.length > 0 && (
              <span className="text-emerald-300 ml-1">
                ({t('resultOnlinePrefix')} {onlineItems.length})
              </span>
            )}
          </span>
          {libTab === 'lcsc' && translatedQuery && (
            <span className="text-sky-300 truncate max-w-[125px]" title={`→ ${translatedQuery}`}>
              → {translatedQuery}
            </span>
          )}
        </div>

        {libTab === 'lcsc' && apiNotice && (
          <div className="mt-1 text-xs font-sans text-amber-300 leading-snug">{apiNotice}</div>
        )}
        {libTab === 'mouser' && mouserError && (
          <div className="mt-1 text-xs font-sans text-rose-300 leading-snug">
            {t('mouserError')}: {mouserError}
          </div>
        )}
      </div>

      {/* Placing Banner */}
      {placingPart && (
        <div className="mx-2 mt-2 px-2.5 py-1.5 rounded bg-sky-500/20 border border-sky-400/50 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-xs font-bold text-white truncate">
              {locale === 'en' ? 'Placing:' : '正在放置:'} {placingPart.mpn}
            </div>
            <div className="text-[11px] font-sans text-sky-200">
              {locale === 'en' ? 'Click canvas · Space rotate · Esc cancel' : '点击画布放置 · Space 旋转 · Esc 取消'}
            </div>
          </div>
          <button
            onClick={onCancelPlace}
            className="text-sky-200 hover:text-white shrink-0"
            title={t('cancelPlace')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Results List */}
      <div className="flex-1 overflow-y-auto p-2 space-y-2 min-h-0">
        {displayItems.length === 0 ? (
          <div className="text-center py-8 px-3 text-xs font-sans text-slate-300 leading-relaxed">
            {libTab === 'mouser'
              ? loading
                ? t('mouserSearching')
                : !mouserReady
                  ? t('mouserKeyMissing')
                  : t('mouserEmpty')
              : libTab === 'custom'
                ? t('customEmpty')
                : t('noMatches')}
          </div>
        ) : (
          displayItems.map((part) => {
            const active = placingPart?.lcscCode === part.lcscCode;
            const isCustom = part.source === 'spice_import' || part.source === 'bom_import';
            const badgeText =
              part.source === 'virtual'
                ? 'VIRTUAL'
                : part.source === 'spice_import'
                  ? t('sourceBadgeSpice')
                  : part.source === 'bom_import'
                    ? t('sourceBadgeBom')
                    : part.lcscCode;
            const badgeClass =
              part.source === 'virtual'
                ? 'bg-violet-500/20 text-violet-200'
                : part.source === 'spice_import'
                  ? 'bg-fuchsia-500/20 text-fuchsia-200 border border-fuchsia-400/40'
                  : part.source === 'bom_import'
                    ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/40'
                    : part.source === 'mouser'
                      ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/40'
                      : part.source === 'official'
                        ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/40'
                        : part.source === 'live'
                          ? 'bg-sky-500/20 text-sky-200'
                          : 'bg-amber-500/20 text-amber-200';
            const priceLabel = formatPrice(part);

            return (
              <button
                key={`${part.source ?? 'lib'}-${part.lcscCode}`}
                onClick={() => onStartPlace(part)}
                className={`w-full text-left p-2.5 rounded-md border transition-all group ${
                  active
                    ? 'bg-sky-500/15 border-sky-400 ring-1 ring-sky-400/40'
                    : 'bg-slate-900/80 border-slate-700/80 hover:border-slate-500 hover:bg-slate-800/80'
                }`}
              >
                <div className="flex items-start gap-2.5">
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
                      <span className={`font-mono text-xs font-bold px-1.5 rounded ${badgeClass}`}>
                        {badgeText}
                      </span>
                      <div className="flex items-center gap-1 min-w-0">
                        <span className="text-xs font-mono text-slate-200 truncate">
                          {part.package}
                        </span>
                        {isCustom && (
                          <span
                            role="button"
                            onClick={(e) => handleRemoveCustom(part.lcscCode, e)}
                            title={t('removePartTitle')}
                            className="p-0.5 text-slate-400 hover:text-rose-400 rounded shrink-0"
                          >
                            <Trash2 className="w-3 h-3" />
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="text-sm font-bold font-sans text-white truncate mt-1 group-hover:text-sky-200">
                      {localizePartName(part, locale)}
                    </div>
                    <div className="flex items-center justify-between mt-1 text-xs font-mono tabular-nums">
                      <span className="text-sky-300 font-medium">
                        {formatComponentValue(part.simType, part.defaultParams, locale)}
                      </span>
                      {part.source === 'virtual' ? (
                        <span className="font-sans text-violet-300">
                          {locale === 'en' ? 'Virtual' : '仿真源'}
                        </span>
                      ) : priceLabel ? (
                        <span className="text-slate-100">{priceLabel}</span>
                      ) : null}
                    </div>
                    {part.source !== 'virtual' && (
                      <div className="flex items-center justify-between gap-2 mt-1 text-xs font-sans">
                        <span className="text-slate-200 truncate max-w-[130px]">{localizeManufacturer(part.manufacturer, locale)}</span>
                        {!isCustom && (
                          <span
                            className={
                              part.stockStatus === '无货' || part.stock <= 0
                                ? 'text-rose-300 shrink-0'
                                : 'text-emerald-300 shrink-0 tabular-nums'
                            }
                          >
                            {formatStock(part)}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
                {part.estimated && (
                  <div className="mt-1.5 text-[11px] font-sans text-amber-300">
                    {t('estimatedTip')}
                  </div>
                )}
              </button>
            );
          })
        )}
      </div>

      {/* SPICE .model Import Modal */}
      {showSpiceModal && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          onMouseDown={() => setShowSpiceModal(false)}
        >
          <div
            className="w-full max-w-lg rounded-lg bg-[#0f172a] border border-slate-600 shadow-2xl p-4 space-y-3"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileCode2 className="w-4 h-4 text-violet-400" />
                <h3 className="text-sm font-bold text-white">{t('spiceModalTitle')}</h3>
              </div>
              <button onClick={() => setShowSpiceModal(false)} className="text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">{t('spiceModalDesc')}</p>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-slate-400">{t('spicePresetLabel')}</span>
              {SPICE_MODEL_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  onClick={() => setSpiceDraft(preset.statement)}
                  className="px-2 py-0.5 rounded text-xs font-mono bg-slate-800 hover:bg-violet-500/20 text-violet-200 border border-slate-700 hover:border-violet-400/60"
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <textarea
              value={spiceDraft}
              onChange={(e) => setSpiceDraft(e.target.value)}
              placeholder={t('spicePlaceholder')}
              rows={5}
              className="w-full bg-slate-950 border border-slate-700 rounded p-2.5 text-xs font-mono text-slate-100 focus:outline-none focus:border-violet-400"
            />
            <div className="flex items-center justify-between text-xs">
              <span className={spicePreview.parts.length > 0 ? 'text-emerald-300' : 'text-amber-300'}>
                {spicePreview.parts.length > 0
                  ? `${spicePreview.parts.length} model(s): ${spicePreview.parts.map((p) => p.mpn).join(', ')}`
                  : spicePreview.errors[0] || ''}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={() => setShowSpiceModal(false)}
                  className="px-3 py-1 rounded text-xs bg-slate-800 text-slate-200 hover:bg-slate-700"
                >
                  {t('spiceCancel')}
                </button>
                <button
                  onClick={handleImportSpice}
                  disabled={spicePreview.parts.length === 0}
                  className="px-3 py-1 rounded text-xs font-semibold bg-violet-500 hover:bg-violet-400 text-slate-950 disabled:opacity-50"
                >
                  {t('spiceImport')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
});
