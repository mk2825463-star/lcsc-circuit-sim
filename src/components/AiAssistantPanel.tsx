import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Eye,
  EyeOff,
  FileJson,
  Loader2,
  Maximize2,
  Minimize2,
  PackagePlus,
  Pencil,
  RefreshCw,
  Send,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type { CircuitDocument, ComponentParams, DCResult, LcscPart, TransientResult } from '../types/circuit';
import type { LiveSimSnapshot } from '../engine/liveStepper';
import { useI18n } from '../i18n';
import { findBuiltinPart } from '../data/lcscCatalog';
import { formatEngineering } from '../lcsc/parser';
import {
  AI_PROVIDER_PRESETS,
  AiAction,
  AiChatMessage,
  AiClientConfig,
  AiParamPatch,
  buildCircuitAiContext,
  normalizeAiCircuitDocument,
  parseAiActionBlocks,
} from '../engine/aiAssistant';

const STORAGE_KEY = 'lcsc_sim_ai_config';
const WIDTH_STORAGE_KEY = 'lcsc_sim_ai_width';

const DEFAULT_CONFIG: AiClientConfig = {
  presetId: 'deepseek',
  baseUrl: AI_PROVIDER_PRESETS[0].baseUrl,
  model: AI_PROVIDER_PRESETS[0].model,
  apiKey: '',
  temperature: 0.3,
  customPrompt: '',
};

const QUICK_PROMPTS = [
  {
    label: '🔍 诊断当前电路',
    text: '请结合当前电路网表、实时遥测与 SOA 状态诊断是否存在异常、过载或不合理参数，并给出可直接应用的优化参数。',
  },
  {
    label: '⚡ 搭 12V→5V DC-DC 降压',
    text: '帮我搭一个基于 TPS54302DDCR (C311983) 的 12V 转 5V DC-DC 降压电路，接 10Ω 负载电阻和电压探针，并直接输出可放到画布的电路 JSON。',
  },
  {
    label: '🎛️ 搭 1kHz RC 低通滤波',
    text: '帮我搭一个截止频率约为 1kHz 的 RC 低通滤波器（使用 VAC 正弦源 5V 1kHz、R、C、GND 和 Vin/Vout 探针），直接输出可画到画布的电路 JSON。',
  },
  {
    label: '📦 推荐立创选型',
    text: '请根据当前画布电路的用途与工作点，推荐几款合适的立创商城具体 C 编号器件并说明理由。',
  },
];

interface AiAssistantPanelProps {
  open: boolean;
  onClose: () => void;
  doc: CircuitDocument;
  getLiveSnapshot?: () => LiveSimSnapshot;
  dcResult?: DCResult;
  tranResult?: TransientResult;
  onApplyCircuit: (circuit: CircuitDocument) => void;
  onApplyParamPatches: (patches: AiParamPatch[]) => string[];
  onPlacePart: (part: LcscPart) => void;
}

function loadConfig(): AiClientConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_CONFIG;
    const parsed = JSON.parse(raw) as Partial<AiClientConfig>;
    return {
      presetId: typeof parsed.presetId === 'string' ? parsed.presetId : DEFAULT_CONFIG.presetId,
      baseUrl:
        typeof parsed.baseUrl === 'string' && parsed.baseUrl.trim()
          ? parsed.baseUrl
          : DEFAULT_CONFIG.baseUrl,
      model:
        typeof parsed.model === 'string' && parsed.model.trim()
          ? parsed.model
          : DEFAULT_CONFIG.model,
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
      temperature: typeof parsed.temperature === 'number' ? parsed.temperature : 0.3,
      customPrompt: typeof parsed.customPrompt === 'string' ? parsed.customPrompt : '',
    };
  } catch {
    return DEFAULT_CONFIG;
  }
}

function loadWidth(): number {
  try {
    const val = Number(localStorage.getItem(WIDTH_STORAGE_KEY));
    if (Number.isFinite(val) && val >= 300 && val <= 720) return val;
  } catch {
    // ignore
  }
  return 340;
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

const LATEX_SYMBOL_MAP: Array<[RegExp, string]> = [
  [/\\left\b|\\right\b|\\,|\\;|\\!|\\quad|\\qquad/g, ' '],
  [/\\approx\b/g, '≈'],
  [/\\times\b/g, '×'],
  [/\\cdot\b/g, '·'],
  [/\\pm\b/g, '±'],
  [/\\div\b/g, '÷'],
  [/\\leq?\b/g, '≤'],
  [/\\geq?\b/g, '≥'],
  [/\\neq?\b/g, '≠'],
  [/\\pi\b/g, 'π'],
  [/\\Omega\b/g, 'Ω'],
  [/\\omega\b/g, 'ω'],
  [/\\mu\b/g, 'µ'],
  [/\\Delta\b/g, 'Δ'],
  [/\\varphi\b|\\phi\b/g, 'φ'],
  [/\\eta\b/g, 'η'],
  [/\\beta\b/g, 'β'],
  [/\\alpha\b/g, 'α'],
  [/\\rightarrow\b|\\to\b/g, '→'],
  [/\\infty\b/g, '∞'],
  [/\\degree\b|\\circ\b/g, '°'],
];

function readBracedGroup(str: string, startIdx: number): { content: string; end: number } | null {
  if (str[startIdx] !== '{') return null;
  let depth = 0;
  for (let i = startIdx; i < str.length; i++) {
    if (str[i] === '{') depth += 1;
    else if (str[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        return { content: str.slice(startIdx + 1, i), end: i + 1 };
      }
    }
  }
  return null;
}

function replaceLatexSymbols(raw: string): string {
  let out = raw;
  for (const [re, rep] of LATEX_SYMBOL_MAP) {
    out = out.replace(re, rep);
  }
  return out;
}

function renderMathExpr(expr: string, keyPrefix: string): React.ReactNode[] {
  const s = replaceLatexSymbols(expr);
  const nodes: React.ReactNode[] = [];
  let buf = '';
  let i = 0;
  let k = 0;

  const flush = () => {
    if (buf) {
      nodes.push(buf);
      buf = '';
    }
  };

  while (i < s.length) {
    if (s.startsWith('\\frac', i)) {
      let cur = i + 5;
      while (cur < s.length && s[cur] === ' ') cur++;
      const num = readBracedGroup(s, cur);
      if (num) {
        let cur2 = num.end;
        while (cur2 < s.length && s[cur2] === ' ') cur2++;
        const den = readBracedGroup(s, cur2);
        if (den) {
          flush();
          nodes.push(
            <span
              key={`${keyPrefix}-f-${k++}`}
              className="inline-flex flex-col items-center align-middle mx-1 leading-none text-[0.92em]"
            >
              <span className="px-1 pb-0.5 border-b border-sky-400/70">
                {renderMathExpr(num.content, `${keyPrefix}-fn-${k}`)}
              </span>
              <span className="px-1 pt-0.5">
                {renderMathExpr(den.content, `${keyPrefix}-fd-${k}`)}
              </span>
            </span>,
          );
          i = den.end;
          continue;
        }
      }
    }

    if (s.startsWith('\\sqrt', i)) {
      let cur = i + 5;
      while (cur < s.length && s[cur] === ' ') cur++;
      const grp = readBracedGroup(s, cur);
      if (grp) {
        flush();
        nodes.push(
          <span key={`${keyPrefix}-sq-${k++}`} className="inline-flex items-center">
            <span>√(</span>
            {renderMathExpr(grp.content, `${keyPrefix}-sqi-${k}`)}
            <span>)</span>
          </span>,
        );
        i = grp.end;
        continue;
      }
    }

    const wrapMatch = s.slice(i).match(/^\\(?:text|mathrm|mathbf|mathit)\s*\{/);
    if (wrapMatch) {
      const braceStart = i + wrapMatch[0].length - 1;
      const grp = readBracedGroup(s, braceStart);
      if (grp) {
        flush();
        nodes.push(...renderMathExpr(grp.content, `${keyPrefix}-tx-${k++}`));
        i = grp.end;
        continue;
      }
    }

    if ((s[i] === '_' || s[i] === '^') && i + 1 < s.length) {
      const isSub = s[i] === '_';
      let content = '';
      let nextIdx = i + 1;
      if (s[i + 1] === '{') {
        const grp = readBracedGroup(s, i + 1);
        if (grp) {
          content = grp.content;
          nextIdx = grp.end;
        }
      } else if (/[a-zA-Z0-9+\-]/.test(s[i + 1])) {
        content = s[i + 1];
        nextIdx = i + 2;
      }
      if (content) {
        flush();
        nodes.push(
          isSub ? (
            <sub key={`${keyPrefix}-sub-${k++}`} className="text-[0.76em] align-sub">
              {renderMathExpr(content, `${keyPrefix}-si-${k}`)}
            </sub>
          ) : (
            <sup key={`${keyPrefix}-sup-${k++}`} className="text-[0.76em] align-super">
              {renderMathExpr(content, `${keyPrefix}-pi-${k}`)}
            </sup>
          ),
        );
        i = nextIdx;
        continue;
      }
    }

    buf += s[i];
    i += 1;
  }

  flush();
  return nodes;
}

function renderInlineMarkdown(text: string, keyPrefix: string): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`|\\\([\s\S]+?\\\)|\$(?!\s)[^$\n]+?(?<!\s)\$)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;
  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const tok = match[0];
    if (tok.startsWith('**') && tok.endsWith('**')) {
      parts.push(
        <strong key={`${keyPrefix}-b-${idx++}`} className="font-bold text-slate-50">
          {renderInlineMarkdown(tok.slice(2, -2), `${keyPrefix}-bi-${idx}`)}
        </strong>,
      );
    } else if (tok.startsWith('`') && tok.endsWith('`')) {
      parts.push(
        <code
          key={`${keyPrefix}-c-${idx++}`}
          className="px-1 py-0.5 rounded bg-slate-950 border border-slate-700/80 text-sky-300 font-mono text-[11px]"
        >
          {tok.slice(1, -1)}
        </code>,
      );
    } else if (tok.startsWith('\\(') && tok.endsWith('\\)')) {
      parts.push(
        <span
          key={`${keyPrefix}-m-${idx++}`}
          className="px-1 rounded bg-slate-950/70 text-sky-200 font-mono"
        >
          {renderMathExpr(tok.slice(2, -2).trim(), `${keyPrefix}-mi-${idx}`)}
        </span>,
      );
    } else if (tok.startsWith('$') && tok.endsWith('$')) {
      parts.push(
        <span
          key={`${keyPrefix}-dm-${idx++}`}
          className="px-1 rounded bg-slate-950/70 text-sky-200 font-mono"
        >
          {renderMathExpr(tok.slice(1, -1).trim(), `${keyPrefix}-dmi-${idx}`)}
        </span>,
      );
    }
    lastIndex = tokenRegex.lastIndex;
  }
  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts;
}

function formatPatchSummary(params: Partial<ComponentParams>): string {
  const items: string[] = [];
  for (const [key, val] of Object.entries(params)) {
    if (val === undefined || val === null) continue;
    if (typeof val === 'number') {
      if (key === 'resistance') items.push(`阻值 ${formatEngineering(val, 'Ω', 3)}`);
      else if (key === 'coilResistance') items.push(`线圈 ${formatEngineering(val, 'Ω', 3)}`);
      else if (key === 'dcr') items.push(`DCR ${formatEngineering(val, 'Ω', 3)}`);
      else if (key === 'capacitance') items.push(`容值 ${formatEngineering(val, 'F', 3)}`);
      else if (key === 'inductance') items.push(`感值 ${formatEngineering(val, 'H', 3)}`);
      else if (key === 'frequency' || key === 'icPwmFreq')
        items.push(`频率 ${formatEngineering(val, 'Hz', 3)}`);
      else if (key === 'gbw') items.push(`GBW ${formatEngineering(val, 'Hz', 3)}`);
      else if (['voltage', 'vOut', 'vHigh', 'vz', 'amplitude', 'vDrop', 'vPullIn'].includes(key))
        items.push(`${key} ${formatEngineering(val, 'V', 3)}`);
      else if (key === 'current' || key === 'iSupply')
        items.push(`${key} ${formatEngineering(val, 'A', 3)}`);
      else if (key === 'wiper') items.push(`滑臂 ${Math.round(val * 100)}%`);
      else if (key === 'efficiency') items.push(`效率 ${Math.round(val * 100)}%`);
      else if (key === 'icPwmDuty') items.push(`占空比 ${Math.round(val * 100)}%`);
      else items.push(`${key}=${val}`);
    } else {
      items.push(`${key}=${String(val)}`);
    }
  }
  return items.join(' · ') || JSON.stringify(params);
}

const MarkdownContent: React.FC<{
  text: string;
  onCopy: (content: string, id: string) => void;
  copiedId: string | null;
  msgId: string;
}> = ({ text, onCopy, copiedId, msgId }) => {
  const blocks: React.ReactNode[] = [];
  const blockRegex = /```([a-zA-Z0-9_-]*)\r?\n([\s\S]*?)```|\\\[([\s\S]*?)\\\]|\$\$([\s\S]*?)\$\$/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let bIdx = 0;

  const pushTextChunk = (chunk: string) => {
    const lines = chunk.split(/\r?\n/);
    lines.forEach((line, li) => {
      const k = `${msgId}-t-${bIdx}-${li}`;
      const heading = line.match(/^(#{1,4})\s+(.*)$/);
      if (heading) {
        blocks.push(
          <div key={k} className="font-bold text-sky-200 text-xs mt-2 mb-0.5">
            {renderInlineMarkdown(heading[2], k)}
          </div>,
        );
      } else if (/^\s*[-*]\s+/.test(line)) {
        const body = line.replace(/^\s*[-*]\s+/, '');
        blocks.push(
          <div key={k} className="flex gap-1.5 pl-1 my-0.5">
            <span className="text-sky-400 shrink-0">•</span>
            <span className="min-w-0 break-words">{renderInlineMarkdown(body, k)}</span>
          </div>,
        );
      } else if (line.trim() === '') {
        blocks.push(<div key={k} className="h-1.5" />);
      } else {
        blocks.push(
          <div key={k} className="break-words my-0.5">
            {renderInlineMarkdown(line, k)}
          </div>,
        );
      }
    });
    bIdx += 1;
  };

  while ((match = blockRegex.exec(text)) !== null) {
    if (match.index > lastIdx) {
      pushTextChunk(text.slice(lastIdx, match.index));
    }
    if (match[3] !== undefined || match[4] !== undefined) {
      const rawMath = (match[3] ?? match[4] ?? '').trim();
      const mid = `${msgId}-math-${bIdx++}`;
      const mathLines = rawMath
        .split(/\r?\n|\\\\/)
        .map((l) => l.trim())
        .filter(Boolean);
      blocks.push(
        <div
          key={mid}
          className="my-1.5 px-2.5 py-2 rounded border border-sky-500/25 bg-slate-950/90 text-sky-200 font-mono text-xs overflow-x-auto space-y-1.5"
        >
          {mathLines.map((ml, li) => (
            <div key={`${mid}-l-${li}`} className="flex items-center flex-wrap gap-y-1">
              {renderMathExpr(ml, `${mid}-l-${li}`)}
            </div>
          ))}
        </div>,
      );
    } else {
      const lang = match[1] || 'code';
      const code = (match[2] ?? '').replace(/\n$/, '');
      const cid = `${msgId}-code-${bIdx++}`;
      blocks.push(
        <div
          key={cid}
          className="my-1.5 rounded border border-slate-700/80 bg-slate-950 overflow-hidden"
        >
          <div className="flex items-center justify-between px-2 py-0.5 bg-slate-900 border-b border-slate-800 text-[10px] text-slate-400 font-mono">
            <span>{lang}</span>
            <button
              type="button"
              onClick={() => onCopy(code, cid)}
              className="flex items-center gap-0.5 hover:text-sky-300 transition-colors"
            >
              {copiedId === cid ? (
                <>
                  <Check className="w-3 h-3 text-emerald-400" />
                  <span className="text-emerald-300">已复制</span>
                </>
              ) : (
                <>
                  <Copy className="w-3 h-3" />
                  <span>复制</span>
                </>
              )}
            </button>
          </div>
          <pre className="p-2 text-[11px] font-mono text-slate-200 overflow-x-auto whitespace-pre">
            {code}
          </pre>
        </div>,
      );
    }
    lastIdx = blockRegex.lastIndex;
  }

  if (lastIdx < text.length) {
    pushTextChunk(text.slice(lastIdx));
  }
  return <div className="leading-relaxed">{blocks}</div>;
};

export const AiAssistantPanel: React.FC<AiAssistantPanelProps> = ({
  open,
  onClose,
  doc,
  getLiveSnapshot,
  dcResult,
  tranResult,
  onApplyCircuit,
  onApplyParamPatches,
  onPlacePart,
}) => {
  const { locale, t } = useI18n();
  const isEn = locale === 'en';
  const [config, setConfig] = useState<AiClientConfig>(loadConfig);
  const [panelWidth, setPanelWidth] = useState<number>(loadWidth);
  const [showSettings, setShowSettings] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [showJsonImport, setShowJsonImport] = useState(false);
  const [jsonDraft, setJsonDraft] = useState('');
  const [jsonImportMsg, setJsonImportMsg] = useState<string | null>(null);
  const [serverConfigured, setServerConfigured] = useState(false);
  const [includeContext, setIncludeContext] = useState(true);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<AiChatMessage[]>([]);
  const [appliedKeys, setAppliedKeys] = useState<Record<string, string>>({});
  const [placingCode, setPlacingCode] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);

  const listEndRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
    } catch {
      // ignore storage quota errors
    }
  }, [config]);

  useEffect(() => {
    try {
      localStorage.setItem(WIDTH_STORAGE_KEY, String(panelWidth));
    } catch {
      // ignore
    }
  }, [panelWidth]);

  useEffect(() => {
    if (!open) return;
    fetch('/api/ai/status')
      .then((r) => r.json())
      .then((d) => {
        if (d?.ok) {
          setServerConfigured(Boolean(d.serverConfigured));
          if (d.serverConfigured && !config.apiKey && d.defaultBaseUrl && d.defaultModel) {
            setConfig((prev) => ({
              ...prev,
              baseUrl: prev.baseUrl || d.defaultBaseUrl,
              model: prev.model || d.defaultModel,
            }));
          }
        }
      })
      .catch(() => {
        // ignore if proxy temporarily unreachable
      });
  }, [open, config.apiKey]);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  const handleCopy = useCallback(async (content: string, id: string) => {
    const ok = await copyToClipboard(content);
    if (ok) {
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId((cur) => (cur === id ? null : cur));
      }, 1500);
    }
  }, []);

  const handleResizeMouseDown = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      const startX = e.clientX;
      const startW = panelWidth;
      const onMove = (ev: MouseEvent) => {
        const nextW = Math.min(720, Math.max(300, startW + (startX - ev.clientX)));
        setPanelWidth(nextW);
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [panelWidth],
  );

  const activePreset =
    AI_PROVIDER_PRESETS.find((p) => p.id === config.presetId) ?? AI_PROVIDER_PRESETS[0];
  const needsKeyHint =
    activePreset.needsKey &&
    !config.apiKey.trim() &&
    !serverConfigured &&
    !/^https?:\/\/(localhost|127\.0\.0\.1|::1)/i.test(config.baseUrl);

  const handleSelectPreset = (presetId: string) => {
    const preset = AI_PROVIDER_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setFetchedModels([]);
    setModelsError(null);
    setConfig((prev) => ({
      ...prev,
      presetId: preset.id,
      baseUrl: preset.id === 'custom' ? prev.baseUrl : preset.baseUrl,
      model: preset.id === 'custom' ? prev.model : preset.model,
    }));
  };

  const handleFetchModels = useCallback(async () => {
    setFetchingModels(true);
    setModelsError(null);
    try {
      const res = await fetch('/api/ai/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ baseUrl: config.baseUrl, apiKey: config.apiKey }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok || !Array.isArray(data.models)) {
        setFetchedModels([]);
        setModelsError(data?.error || `HTTP ${res.status}`);
      } else {
        setFetchedModels(data.models as string[]);
        if (data.models.length > 0 && !data.models.includes(config.model)) {
          setModelsError(`共拉取 ${data.models.length} 个可用模型，当前 "${config.model}" 不在列表中，请点选。`);
        }
      }
    } catch {
      setModelsError('无法连接本地代理，请确认服务已启动。');
    } finally {
      setFetchingModels(false);
    }
  }, [config.baseUrl, config.apiKey, config.model]);

  const handleStop = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setLoading(false);
  }, []);

  const runRequest = useCallback(
    async (historyToSend: AiChatMessage[]) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setLoading(true);

      try {
        const liveSnap = getLiveSnapshot?.();
        const curDc = liveSnap ? liveSnap.dcSnapshot : dcResult;
        const curTran = liveSnap ? liveSnap.liveTranResult : tranResult;
        const circuitContext =
          includeContext && curDc && curTran
            ? buildCircuitAiContext(doc, curDc, curTran)
            : '';
        const res = await fetch('/api/ai/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            messages: historyToSend.slice(-16).map((m) => ({ role: m.role, content: m.content })),
            circuitContext,
            config,
          }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.ok) {
          throw new Error(data?.error || `HTTP ${res.status}`);
        }
        const reply = String(data.reply ?? '');
        const parsed = parseAiActionBlocks(reply);
        const aiMsg: AiChatMessage = {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: reply,
          displayText: parsed.displayText,
          actions: parsed.actions,
          createdAt: Date.now(),
        };
        setMessages((prev) => [...prev, aiMsg]);
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        const msg = err instanceof Error ? err.message : String(err);
        setMessages((prev) => [
          ...prev,
          {
            id: `e-${Date.now()}`,
            role: 'assistant',
            content: msg,
            displayText: msg,
            actions: [],
            createdAt: Date.now(),
            error: true,
          },
        ]);
        if (/API Key|模型名不存在|is not supported/i.test(msg)) {
          setShowSettings(true);
        }
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
          setLoading(false);
        }
      }
    },
    [includeContext, doc, getLiveSnapshot, dcResult, tranResult, config],
  );

  const handleSend = useCallback(
    async (overrideText?: string) => {
      const text = (overrideText ?? input).trim();
      if (!text || loading) return;

      const userMsg: AiChatMessage = {
        id: `u-${Date.now()}`,
        role: 'user',
        content: text,
        displayText: text,
        actions: [],
        createdAt: Date.now(),
      };
      const nextHistory = [...messages, userMsg];
      setMessages(nextHistory);
      if (!overrideText) setInput('');
      await runRequest(nextHistory);
    },
    [input, loading, messages, runRequest],
  );

  const handleRetryAt = useCallback(
    async (msgIdx: number) => {
      if (loading) return;
      const truncated = messages.slice(0, msgIdx);
      if (truncated.length === 0) return;
      setMessages(truncated);
      await runRequest(truncated);
    },
    [loading, messages, runRequest],
  );

  const handleImportJson = useCallback(() => {
    setJsonImportMsg(null);
    const trimmed = jsonDraft.trim();
    if (!trimmed) return;
    try {
      const parsed = JSON.parse(trimmed);
      const rawCircuit = parsed?.circuit ?? parsed;
      const normalized = normalizeAiCircuitDocument(rawCircuit);
      if (!normalized) {
        setJsonImportMsg('JSON 格式有效，但未找到有效的 components / wires 字段。');
        return;
      }
      onApplyCircuit(normalized.circuit);
      setJsonImportMsg(
        `✓ 已画到画布：${normalized.circuit.components.length} 个元件，${normalized.circuit.wires.length} 条导线`,
      );
    } catch {
      setJsonImportMsg('JSON 解析失败，请检查括号与逗号格式。');
    }
  }, [jsonDraft, onApplyCircuit]);

  const handlePlaceRecommended = useCallback(
    async (lcscCode: string) => {
      const upper = lcscCode.trim().toUpperCase();
      const builtin = findBuiltinPart(upper);
      if (builtin) {
        onPlacePart(builtin);
        return;
      }
      setPlacingCode(upper);
      try {
        const res = await fetch(`/api/lcsc/part/${encodeURIComponent(upper)}`);
        const data = await res.json().catch(() => null);
        if (res.ok && data?.ok && data.item) {
          onPlacePart(data.item as LcscPart);
        } else {
          alert(`未找到立创编号 ${upper}，请在左侧立创库搜索关键词确认。`);
        }
      } catch {
        alert(`查询 ${upper} 失败，请确认本地代理服务已启动。`);
      } finally {
        setPlacingCode(null);
      }
    },
    [onPlacePart],
  );

  const renderActionCard = (msgId: string, action: AiAction, idx: number) => {
    const key = `${msgId}-${idx}`;
    const appliedLabel = appliedKeys[key];

    if (action.action === 'replace_circuit') {
      return (
        <div
          key={key}
          className="mt-2 p-2.5 rounded-md bg-slate-950/90 border border-sky-500/40 space-y-2"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-bold text-sky-300 flex items-center gap-1">
                <Cpu className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{action.circuit.name}</span>
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                {action.circuit.components.length} 个元器件 · {action.circuit.wires.length} 条导线
              </div>
            </div>
            {action.dcOk ? (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 shrink-0">
                ✓ DC通过
              </span>
            ) : (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 shrink-0">
                待检查
              </span>
            )}
          </div>
          {action.dcError && (
            <div className="text-[11px] text-amber-300/90 flex items-center gap-1">
              <AlertTriangle className="w-3 h-3 shrink-0" />
              <span className="break-words">{action.dcError}</span>
            </div>
          )}
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => {
                onApplyCircuit(action.circuit);
                setAppliedKeys((prev) => ({ ...prev, [key]: '已画到画布（Ctrl+Z 可撤销）' }));
              }}
              className="flex-1 py-1.5 rounded text-xs font-semibold bg-sky-500/20 text-sky-200 border border-sky-400/50 hover:bg-sky-500/35 transition-colors flex items-center justify-center gap-1"
            >
              {appliedLabel ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>{appliedLabel || '一键画到画布'}</span>
            </button>
            <button
              type="button"
              onClick={() => handleCopy(JSON.stringify(action.circuit, null, 2), `${key}-json`)}
              className="px-2 py-1.5 rounded text-xs bg-slate-900 text-slate-300 border border-slate-700 hover:border-slate-500"
              title="复制电路 JSON"
            >
              {copiedId === `${key}-json` ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>
      );
    }

    if (action.action === 'patch_params') {
      return (
        <div
          key={key}
          className="mt-2 p-2.5 rounded-md bg-slate-950/90 border border-emerald-500/40 space-y-2"
        >
          <div className="text-xs font-bold text-emerald-300 flex items-center gap-1">
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>参数优化建议</span>
          </div>
          {action.summary && <div className="text-[11px] text-slate-300">{action.summary}</div>}
          <div className="space-y-1 text-[11px] font-mono">
            {action.patches.map((p, i) => (
              <div
                key={`${p.designator}-${i}`}
                className="flex justify-between gap-2 bg-slate-900 rounded px-1.5 py-1 border border-slate-800"
              >
                <span className="text-amber-300 font-bold shrink-0">{p.designator}</span>
                <span className="text-sky-300 break-all">{formatPatchSummary(p.params)}</span>
              </div>
            ))}
          </div>
          <button
            type="button"
            onClick={() => {
              const applied = onApplyParamPatches(action.patches);
              setAppliedKeys((prev) => ({
                ...prev,
                [key]: applied.length > 0 ? `已应用: ${applied.join(', ')}` : '当前画布未匹配到位号',
              }));
            }}
            className="w-full py-1.5 rounded text-xs font-semibold bg-emerald-500/20 text-emerald-200 border border-emerald-400/50 hover:bg-emerald-500/35 transition-colors flex items-center justify-center gap-1"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>{appliedLabel || '一键应用参数'}</span>
          </button>
        </div>
      );
    }

    return (
      <div
        key={key}
        className="mt-2 p-2.5 rounded-md bg-slate-950/90 border border-amber-500/40 space-y-1.5"
      >
        <div className="text-xs font-bold text-amber-300 flex items-center gap-1">
          <PackagePlus className="w-3.5 h-3.5" />
          <span>推荐立创元器件</span>
        </div>
        {action.parts.map((part) => (
          <div
            key={part.lcscCode}
            className="p-1.5 rounded bg-slate-900 border border-slate-800 space-y-1"
          >
            <div className="flex items-center justify-between gap-1">
              <span className="font-mono text-[11px] font-bold text-amber-300 shrink-0">
                {part.lcscCode}
              </span>
              <span className="font-mono text-[11px] text-slate-300 truncate">{part.mpn || ''}</span>
              <button
                type="button"
                onClick={() => handlePlaceRecommended(part.lcscCode)}
                disabled={placingCode === part.lcscCode}
                className="px-2 py-0.5 rounded text-[11px] bg-sky-500/20 text-sky-200 border border-sky-400/40 hover:bg-sky-500/35 shrink-0"
              >
                {placingCode === part.lcscCode ? '查询中...' : '放到画布'}
              </button>
            </div>
            <div className="text-[11px] text-slate-300 leading-snug">{part.reason}</div>
          </div>
        ))}
      </div>
    );
  };

  if (!open) return null;

  return (
    <aside
      data-allow-text-select="true"
      style={{ width: panelWidth }}
      className="relative shrink-0 bg-[#111827] border-l border-slate-800 flex flex-col min-h-0 select-text"
    >
      {/* Drag Resize Handle */}
      <div
        onMouseDown={handleResizeMouseDown}
        title="拖动调整 AI 面板宽度"
        className="absolute left-0 top-0 bottom-0 w-1.5 -translate-x-1/2 cursor-col-resize hover:bg-sky-500/50 active:bg-sky-400/70 transition-colors z-10"
      />

      {/* Header */}
      <div className="h-10 shrink-0 px-3 border-b border-slate-800 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Bot className="w-4 h-4 text-sky-400 shrink-0" />
          <span className="text-sm font-bold text-slate-100 truncate">{t('aiTitle')}</span>
          {serverConfigured && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 shrink-0">
              服务端已配
            </span>
          )}
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowJsonImport((v) => !v)}
            title="粘贴电路 JSON 直接导入画布"
            className={`p-1 rounded transition-colors ${
              showJsonImport
                ? 'bg-sky-500/20 text-sky-300'
                : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800'
            }`}
          >
            <FileJson className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setPanelWidth((w) => (w >= 480 ? 340 : 540))}
            title={panelWidth >= 480 ? '还原宽度' : '加宽面板'}
            className="p-1 rounded text-slate-400 hover:text-slate-100 hover:bg-slate-800"
          >
            {panelWidth >= 480 ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setMessages([])}
            disabled={messages.length === 0}
            title={isEn ? 'Clear chat' : '清空对话'}
            className="p-1 rounded text-slate-400 hover:text-slate-100 hover:bg-slate-800 disabled:opacity-30"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setShowSettings((s) => !s)}
            title={isEn ? 'Model & API key settings' : '模型与 API Key 设置'}
            className={`p-1 rounded transition-colors ${
              showSettings || needsKeyHint
                ? 'bg-sky-500/20 text-sky-300'
                : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800'
            }`}
          >
            <Settings2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            title={t('aiCloseTitle')}
            className="p-1 rounded text-slate-400 hover:text-slate-100 hover:bg-slate-800"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Quick Circuit JSON Paste/Import Box */}
      {showJsonImport && (
        <div className="p-2.5 border-b border-slate-800 bg-slate-950/75 space-y-1.5 shrink-0">
          <div className="text-[11px] text-slate-300 font-semibold">
            {isEn ? 'Paste circuit JSON to load onto canvas' : '粘贴电路 JSON 直接画到画布'}
          </div>
          <textarea
            value={jsonDraft}
            onChange={(e) => setJsonDraft(e.target.value)}
            rows={4}
            placeholder='{"name":"Test Circuit","components":[...],"wires":[...]}'
            className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-[11px] font-mono text-slate-100 resize-y focus:outline-none focus:border-sky-500"
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-amber-300 truncate">{jsonImportMsg || ''}</span>
            <button
              type="button"
              onClick={handleImportJson}
              className="px-2.5 py-1 rounded text-xs font-semibold bg-sky-500/20 text-sky-200 border border-sky-400/50 hover:bg-sky-500/35 shrink-0"
            >
              {isEn ? 'Load' : '导入画布'}
            </button>
          </div>
        </div>
      )}

      {/* Collapsible Provider / Key / Freedom Settings */}
      {(showSettings || needsKeyHint) && (
        <div className="p-2.5 border-b border-slate-800 bg-slate-950/70 space-y-2 shrink-0 max-h-[55%] overflow-y-auto">
          <div className="flex flex-wrap gap-1">
            {AI_PROVIDER_PRESETS.map((p) => (
              <button
                type="button"
                key={p.id}
                onClick={() => handleSelectPreset(p.id)}
                className={`px-1.5 py-0.5 rounded text-[11px] border transition-colors ${
                  config.presetId === p.id
                    ? 'bg-sky-500/20 text-sky-300 border-sky-400/50 font-semibold'
                    : 'bg-slate-900 text-slate-300 border-slate-700 hover:border-slate-500'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
          <div className="text-[11px] text-slate-400">{activePreset.hint}</div>
          <div className="space-y-1.5">
            <input
              type="text"
              value={config.baseUrl}
              onChange={(e) =>
                setConfig((prev) => ({ ...prev, baseUrl: e.target.value, presetId: 'custom' }))
              }
              placeholder="Base URL (如 https://api.deepseek.com/v1)"
              className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs font-mono text-slate-100 focus:outline-none focus:border-sky-500"
            />
            <div className="flex gap-1.5">
              <input
                type="text"
                value={config.model}
                onChange={(e) => setConfig((prev) => ({ ...prev, model: e.target.value }))}
                placeholder="模型名 (如 claude-sonnet-4-5 / deepseek-chat)"
                className="flex-1 min-w-0 bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs font-mono text-slate-100 focus:outline-none focus:border-sky-500"
              />
              <button
                type="button"
                onClick={handleFetchModels}
                disabled={fetchingModels}
                className="px-2 py-1 rounded text-[11px] bg-slate-800 text-sky-300 border border-slate-700 hover:border-sky-500/50 shrink-0 disabled:opacity-50"
                title="自动从 Base URL/models 拉取可用模型列表"
              >
                {fetchingModels ? '拉取中...' : '拉取模型'}
              </button>
            </div>
            {modelsError && (
              <div className="text-[11px] text-amber-300 leading-snug">{modelsError}</div>
            )}
            {fetchedModels.length > 0 && (
              <select
                value={fetchedModels.includes(config.model) ? config.model : ''}
                onChange={(e) => {
                  if (e.target.value) {
                    setConfig((prev) => ({ ...prev, model: e.target.value }));
                    setModelsError(null);
                  }
                }}
                className="w-full bg-slate-900 border border-sky-500/50 rounded px-2 py-1 text-xs font-mono text-sky-200 focus:outline-none"
              >
                <option value="">-- 从拉取到的 {fetchedModels.length} 个模型中选择 --</option>
                {fetchedModels.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            )}
            <div className="relative">
              <input
                type={showKey ? 'text' : 'password'}
                value={config.apiKey}
                onChange={(e) => setConfig((prev) => ({ ...prev, apiKey: e.target.value }))}
                placeholder={
                  !activePreset.needsKey
                    ? '本地 Ollama 可留空'
                    : serverConfigured
                      ? '已配置服务端 Key（可留空或覆盖）'
                      : '输入 API Key (仅存本地浏览器)'
                }
                className="w-full bg-slate-900 border border-slate-700 rounded pl-2 pr-7 py-1 text-xs font-mono text-slate-100 focus:outline-none focus:border-sky-500"
              />
              <button
                type="button"
                onClick={() => setShowKey((v) => !v)}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
              >
                {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
            <div className="pt-1">
              <div className="flex justify-between text-[11px] text-slate-300 mb-0.5">
                <span>随机度 Temperature</span>
                <span className="font-mono text-sky-300">{(config.temperature ?? 0.3).toFixed(1)}</span>
              </div>
              <input
                type="range"
                min={0}
                max={1.2}
                step={0.1}
                value={config.temperature ?? 0.3}
                onChange={(e) =>
                  setConfig((prev) => ({ ...prev, temperature: parseFloat(e.target.value) }))
                }
                className="w-full eda-slider"
              />
            </div>
            <textarea
              value={config.customPrompt ?? ''}
              onChange={(e) => setConfig((prev) => ({ ...prev, customPrompt: e.target.value }))}
              rows={2}
              placeholder="可选：自定义提示词偏好（例如：优先推荐 0603 国产料号、重点分析电源效率）"
              className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-[11px] text-slate-200 resize-y focus:outline-none focus:border-sky-500"
            />
          </div>
          <div className="text-[10px] text-slate-500 leading-snug">
            Key 与设置仅保存在你的浏览器 localStorage，经本地 Node 代理转发，不会写入代码或 Git 仓库。
          </div>
        </div>
      )}

      {/* Messages Area */}
      <div className="flex-1 overflow-y-auto p-2.5 space-y-2.5 min-h-0">
        {messages.length === 0 ? (
          <div className="space-y-3 py-2">
            <div className="text-xs text-slate-300 leading-relaxed bg-slate-900/70 border border-slate-800 rounded-md p-2.5">
              {isEn ? (
                <>
                  Reads your live circuit & telemetry to{' '}
                  <span className="text-sky-300 font-semibold">diagnose overloads</span>,{' '}
                  <span className="text-sky-300 font-semibold">build ready-to-sim circuits</span>, and{' '}
                  <span className="text-amber-300 font-semibold">recommend real parts</span>.
                </>
              ) : (
                <>
                  支持自由划选复制文字、拖动左边缘加宽、一键拉取模型列表，并可读取当前电路帮你
                  <span className="text-sky-300 font-semibold">排查过载故障</span>、
                  <span className="text-sky-300 font-semibold">一句话搭电路直接仿真</span>、
                  <span className="text-amber-300 font-semibold">推荐立创 C 编号</span>。
                </>
              )}
            </div>
            <div className="space-y-1.5">
              <div className="text-[11px] text-slate-400">{isEn ? 'Quick Prompts' : '快捷指令'}</div>
              {QUICK_PROMPTS.map((q, qIdx) => {
                const enLabel = [
                  t('aiQuickDiagnose'),
                  t('aiQuickBuck'),
                  t('aiQuickRc'),
                  t('aiQuickParts'),
                ][qIdx];
                const enPrompt = [
                  'Analyze the current circuit netlist, live telemetry, and SOA status for faults or overload, and propose parameter patches.',
                  'Build a 12V-to-5V Buck DC-DC converter using TPS54302DDCR (C311983) with a 10Ω load and voltage probes; output circuit JSON.',
                  'Build a ~1kHz RC low-pass filter (5V 1kHz VAC sine source, R, C, GND, Vin/Vout probes) and output circuit JSON.',
                  'Recommend suitable real LCSC/Mouser part numbers for the current circuit and briefly explain why.',
                ][qIdx];
                return (
                  <button
                    type="button"
                    key={q.label}
                    onClick={() => handleSend(isEn ? enPrompt : q.text)}
                    disabled={loading}
                    className="w-full text-left px-2.5 py-2 rounded-md bg-slate-900/80 border border-slate-800 hover:border-sky-500/50 hover:bg-slate-800/80 text-xs text-slate-200 transition-colors"
                  >
                    {isEn ? enLabel : q.label}
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          messages.map((m, msgIdx) => (
            <div
              key={m.id}
              className={`group rounded-md px-2.5 py-2 text-xs leading-relaxed ${
                m.role === 'user'
                  ? 'bg-sky-500/15 border border-sky-500/30 text-slate-100 ml-4'
                  : m.error
                    ? 'bg-rose-950/50 border border-rose-500/50 text-rose-200'
                    : 'bg-slate-900/90 border border-slate-800 text-slate-200'
              }`}
            >
              {m.role === 'user' ? (
                <div className="whitespace-pre-wrap break-words">{m.displayText}</div>
              ) : m.displayText ? (
                <MarkdownContent
                  text={m.displayText}
                  onCopy={handleCopy}
                  copiedId={copiedId}
                  msgId={m.id}
                />
              ) : null}

              {m.actions.map((act, idx) => renderActionCard(m.id, act, idx))}

              {/* Action bar: Copy / Retry / Edit */}
              <div className="mt-1.5 pt-1 border-t border-slate-700/40 flex items-center justify-end gap-2 text-[10px] text-slate-400 opacity-80 group-hover:opacity-100">
                <button
                  type="button"
                  onClick={() => handleCopy(m.role === 'assistant' ? m.content : m.displayText, m.id)}
                  className="flex items-center gap-0.5 hover:text-sky-300 transition-colors"
                  title="复制全文"
                >
                  {copiedId === m.id ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-400" />
                      <span className="text-emerald-300">已复制</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      <span>复制</span>
                    </>
                  )}
                </button>
                {m.role === 'user' && (
                  <button
                    type="button"
                    onClick={() => setInput(m.displayText)}
                    className="flex items-center gap-0.5 hover:text-sky-300 transition-colors"
                    title="回填到输入框重新编辑"
                  >
                    <Pencil className="w-3 h-3" />
                    <span>编辑</span>
                  </button>
                )}
                {m.role === 'assistant' && !loading && (
                  <button
                    type="button"
                    onClick={() => handleRetryAt(msgIdx)}
                    className="flex items-center gap-0.5 hover:text-sky-300 transition-colors"
                    title="重新生成回答"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>重试</span>
                  </button>
                )}
              </div>
            </div>
          ))
        )}
        {loading && (
          <div className="flex items-center justify-between gap-2 text-xs text-sky-300 px-2.5 py-2 bg-slate-900/70 border border-slate-800 rounded-md">
            <div className="flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>{isEn ? 'Analyzing circuit...' : 'AI 正在分析电路并生成方案...'}</span>
            </div>
            <button
              type="button"
              onClick={handleStop}
              className="text-[11px] text-rose-300 hover:text-rose-200 flex items-center gap-0.5"
            >
              <Square className="w-3 h-3 fill-current" />
              <span>{t('aiStop')}</span>
            </button>
          </div>
        )}
        <div ref={listEndRef} />
      </div>

      {/* Composer */}
      <div className="p-2.5 border-t border-slate-800 bg-slate-950/60 space-y-2 shrink-0">
        <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={includeContext}
            onChange={(e) => setIncludeContext(e.target.checked)}
            className="accent-sky-400"
          />
          <span>{isEn ? 'Attach circuit, netlist & live telemetry' : '附带当前电路、网表与实时遥测数据'}</span>
        </label>
        <div className="flex gap-1.5 items-end">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
            rows={2}
            placeholder={isEn ? t('aiPlaceholder') : '例如：为什么过载？或 搭一个 5V LED 限流电路（Shift+Enter 换行）'}
            className="flex-1 bg-slate-900 border border-slate-700 rounded px-2 py-1.5 text-xs text-slate-100 resize-y min-h-[44px] max-h-[160px] focus:outline-none focus:border-sky-500"
          />
          {loading ? (
            <button
              type="button"
              onClick={handleStop}
              className="p-2 rounded bg-rose-500/80 text-white hover:bg-rose-500 transition-colors shrink-0"
              title={t('aiStop')}
            >
              <Square className="w-4 h-4 fill-current" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => handleSend()}
              disabled={!input.trim()}
              className="p-2 rounded bg-sky-500 text-slate-950 hover:bg-sky-400 disabled:bg-slate-800 disabled:text-slate-500 transition-colors shrink-0"
              title={`${t('aiSend')} (Enter)`}
            >
              <Send className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>
    </aside>
  );
};
