import type {
  CircuitComponent,
  CircuitDocument,
  ComponentParams,
  ComponentType,
  DCResult,
  LcscPart,
  Point,
  Rotation,
  SimConfig,
  TransientResult,
} from '../types/circuit';
import { BUILTIN_LCSC_CATALOG, findBuiltinPart } from '../data/lcscCatalog';
import { formatEngineering } from '../lcsc/parser';
import { generateSpiceNetlist } from './netlist';
import { GRID, PIN_MAP, getDesignatorPrefix, snapToGrid } from './pins';
import { solveDC } from './solver';

export interface AiProviderPreset {
  id: string;
  label: string;
  baseUrl: string;
  model: string;
  needsKey: boolean;
  hint: string;
}

export const AI_PROVIDER_PRESETS: AiProviderPreset[] = [
  {
    id: 'deepseek',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    needsKey: true,
    hint: 'platform.deepseek.com 获取 Key，性价比高',
  },
  {
    id: 'qwen',
    label: '通义千问',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-plus',
    needsKey: true,
    hint: '阿里云百炼 DashScope 兼容接口',
  },
  {
    id: 'siliconflow',
    label: '硅基流动',
    baseUrl: 'https://api.siliconflow.cn/v1',
    model: 'Qwen/Qwen2.5-72B-Instruct',
    needsKey: true,
    hint: 'cloud.siliconflow.cn，国内直连速度快',
  },
  {
    id: 'kimi',
    label: 'Kimi',
    baseUrl: 'https://api.moonshot.cn/v1',
    model: 'moonshot-v1-8k',
    needsKey: true,
    hint: 'platform.moonshot.cn 开放平台',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    needsKey: true,
    hint: 'OpenAI 官方接口',
  },
  {
    id: 'ollama',
    label: 'Ollama 本地',
    baseUrl: 'http://localhost:11434/v1',
    model: 'qwen2.5:7b',
    needsKey: false,
    hint: '本地运行，无需 API Key（完全离线隐私）',
  },
  {
    id: 'custom',
    label: '自定义',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    needsKey: true,
    hint: '任意兼容 OpenAI /chat/completions 的服务',
  },
];

export interface AiClientConfig {
  presetId: string;
  baseUrl: string;
  model: string;
  apiKey: string;
  temperature?: number;
  customPrompt?: string;
}

export interface AiParamPatch {
  designator: string;
  params: Partial<ComponentParams>;
}

export interface AiRecommendedPart {
  lcscCode: string;
  mpn?: string;
  reason: string;
}

export type AiAction =
  | {
      action: 'replace_circuit';
      circuit: CircuitDocument;
      dcOk: boolean;
      dcError?: string;
    }
  | {
      action: 'patch_params';
      summary?: string;
      patches: AiParamPatch[];
    }
  | {
      action: 'recommend_parts';
      parts: AiRecommendedPart[];
    };

export interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  displayText: string;
  actions: AiAction[];
  createdAt: number;
  error?: boolean;
}

const VALID_COMPONENT_TYPES = new Set<ComponentType>(Object.keys(PIN_MAP) as ComponentType[]);

export function buildCircuitAiContext(
  doc: CircuitDocument,
  dcResult: DCResult,
  tranResult?: TransientResult | null,
): string {
  const lines: string[] = [
    `电路名称: ${doc.name}`,
    `仿真模式: ${doc.simConfig.mode} | 元件数: ${doc.components.length} | 导线数: ${doc.wires.length}`,
  ];

  if (doc.components.length === 0) {
    lines.push('当前画布为空。');
    return lines.join('\n');
  }

  lines.push('', '元器件与实时遥测:');
  for (const c of doc.components) {
    const tel = dcResult.components[c.id];
    const code = c.lcsc?.lcscCode && c.lcsc.source !== 'virtual' ? c.lcsc.lcscCode : '-';
    const mpn = c.lcsc?.mpn ?? '-';
    const paramStr = JSON.stringify(c.params);
    let telStr = '';
    if (tel) {
      const soaTag = tel.soa ? ` SOA:${tel.soa.status}(${tel.soa.worstPct}% ${tel.soa.recommendation})` : '';
      telStr = ` | V=${tel.voltageDrop.toFixed(3)}V I=${formatEngineering(tel.current, 'A')} P=${formatEngineering(tel.power, 'W')}/${formatEngineering(tel.maxPowerW, 'W')}${tel.overloaded ? ' [过载!]' : ''}${soaTag}`;
    }
    lines.push(`- ${c.designator} (${c.type}) @(${c.x},${c.y},rot=${c.rotation}) LCSC=${code} ${mpn} params=${paramStr}${telStr}`);
  }

  if (dcResult.error) {
    lines.push('', `DC 错误: ${dcResult.error}`);
  }
  if (dcResult.warnings.length > 0) {
    lines.push('', `警告: ${dcResult.warnings.join(' | ')}`);
  }

  if (tranResult && tranResult.ok && tranResult.traces.length > 0) {
    lines.push('', '瞬态/实时波形统计:');
    for (const tr of tranResult.traces.slice(0, 6)) {
      lines.push(
        `- ${tr.name}: min=${tr.stats.min.toFixed(2)}V max=${tr.stats.max.toFixed(2)}V Vpp=${tr.stats.vpp.toFixed(2)}V avg=${tr.stats.avg.toFixed(2)}V${tr.rms !== undefined ? ` rms=${tr.rms.toFixed(2)}V` : ''}`,
      );
    }
  }

  const netlist = generateSpiceNetlist(doc);
  lines.push('', 'SPICE 网表:', '```spice', netlist.slice(0, 4000), '```');
  return lines.join('\n');
}

function normalizeRotation(raw: unknown): Rotation {
  const n = Number(raw);
  if (n === 90 || n === 180 || n === 270) return n;
  return 0;
}

function resolveDefaultPart(type: ComponentType, rawLcsc: unknown): LcscPart | undefined {
  if (typeof rawLcsc === 'string') {
    const found = findBuiltinPart(rawLcsc);
    if (found) return found;
  } else if (rawLcsc && typeof rawLcsc === 'object') {
    const code = (rawLcsc as { lcscCode?: unknown }).lcscCode;
    if (typeof code === 'string') {
      const found = findBuiltinPart(code);
      if (found) return found;
    }
  }
  if (type === 'resistor' || type === 'capacitor' || type === 'inductor' || type === 'diode' || type === 'led' || type === 'zener' || type === 'nmos' || type === 'pmos' || type === 'npn' || type === 'pnp' || type === 'opamp' || type === 'ldo' || type === 'dcdc' || type === 'ne555' || type === 'relay' || type === 'buzzer' || type === 'logic_not' || type === 'logic_gate') {
    return BUILTIN_LCSC_CATALOG.find((p) => p.simType === type);
  }
  return undefined;
}

function normalizeSimConfig(raw: unknown): SimConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const modeRaw = String(obj.mode ?? 'live');
  const mode: SimConfig['mode'] =
    modeRaw === 'dc' || modeRaw === 'tran' || modeRaw === 'ac' || modeRaw === 'live'
      ? modeRaw
      : 'live';
  const tranStop = Number(obj.tranStop);
  const tranStep = Number(obj.tranStep);
  const acStartHz = Number(obj.acStartHz);
  const acStopHz = Number(obj.acStopHz);
  const acPointsPerDec = Number(obj.acPointsPerDec);
  return {
    mode,
    tranStop: Number.isFinite(tranStop) && tranStop > 0 ? tranStop : 0.005,
    tranStep: Number.isFinite(tranStep) && tranStep > 0 ? tranStep : 0.00002,
    acStartHz: Number.isFinite(acStartHz) && acStartHz > 0 ? acStartHz : 10,
    acStopHz: Number.isFinite(acStopHz) && acStopHz > 10 ? acStopHz : 100000,
    acPointsPerDec: Number.isFinite(acPointsPerDec) && acPointsPerDec >= 5 ? Math.round(acPointsPerDec) : 20,
  };
}

export function normalizeAiCircuitDocument(
  raw: unknown,
): { circuit: CircuitDocument; dcOk: boolean; dcError?: string } | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.components) || obj.components.length === 0) return null;

  const usedIds = new Set<string>();
  const prefixCounts = new Map<string, number>();
  const components: CircuitComponent[] = [];

  for (const item of obj.components) {
    if (!item || typeof item !== 'object') continue;
    const rc = item as Record<string, unknown>;
    const type = String(rc.type ?? '') as ComponentType;
    if (!VALID_COMPONENT_TYPES.has(type)) continue;

    let id = typeof rc.id === 'string' && rc.id.trim() ? rc.id.trim() : `${type}-${components.length + 1}`;
    while (usedIds.has(id)) {
      id = `${id}_${components.length + 1}`;
    }
    usedIds.add(id);

    const pfx = getDesignatorPrefix(type);
    const nextIdx = (prefixCounts.get(pfx) ?? 0) + 1;
    prefixCounts.set(pfx, nextIdx);
    const designator =
      typeof rc.designator === 'string' && rc.designator.trim()
        ? rc.designator.trim()
        : `${pfx}${nextIdx}`;

    const x = snapToGrid(Number(rc.x) || 200, GRID);
    const y = snapToGrid(Number(rc.y) || 200, GRID);
    const rotation = normalizeRotation(rc.rotation);
    const rawParams = rc.params && typeof rc.params === 'object' ? (rc.params as ComponentParams) : {};
    const lcsc = resolveDefaultPart(type, rc.lcscCode ?? rc.lcsc);
    const mergedParams: ComponentParams = {
      ...(lcsc?.defaultParams ?? {}),
      ...rawParams,
    };

    components.push({
      id,
      designator,
      type,
      x,
      y,
      rotation,
      flipX: Boolean(rc.flipX),
      params: mergedParams,
      ...(lcsc ? { lcsc } : {}),
    });
  }

  if (components.length === 0) return null;

  const wires: CircuitDocument['wires'] = [];
  if (Array.isArray(obj.wires)) {
    obj.wires.forEach((w, idx) => {
      if (!w || typeof w !== 'object') return;
      const rw = w as Record<string, unknown>;
      if (!Array.isArray(rw.points)) return;
      const pts: Point[] = [];
      for (const p of rw.points) {
        if (!p || typeof p !== 'object') continue;
        const rp = p as Record<string, unknown>;
        const px = Number(rp.x);
        const py = Number(rp.y);
        if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
        pts.push({ x: snapToGrid(px, GRID), y: snapToGrid(py, GRID) });
      }
      if (pts.length >= 2) {
        wires.push({
          id: typeof rw.id === 'string' && rw.id.trim() ? rw.id.trim() : `w-${idx + 1}`,
          points: pts,
        });
      }
    });
  }

  const circuit: CircuitDocument = {
    id: typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : `ai-${Date.now()}`,
    name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : 'AI 生成电路',
    description: typeof obj.description === 'string' ? obj.description : '由 AI 助手生成，请核对引脚与器件参数后使用。',
    components,
    wires,
    simConfig: normalizeSimConfig(obj.simConfig),
  };

  const dcCheck = solveDC(circuit);
  return {
    circuit,
    dcOk: Boolean(dcCheck.ok && !dcCheck.error),
    dcError: dcCheck.error,
  };
}

function tryParseAction(rawObj: unknown): AiAction | null {
  if (!rawObj || typeof rawObj !== 'object') return null;
  const obj = rawObj as Record<string, unknown>;

  if (obj.action === 'replace_circuit' && obj.circuit) {
    const res = normalizeAiCircuitDocument(obj.circuit);
    if (res) {
      return { action: 'replace_circuit', ...res };
    }
    return null;
  }

  if (obj.action === 'patch_params' && Array.isArray(obj.patches)) {
    const patches: AiParamPatch[] = [];
    for (const p of obj.patches) {
      if (!p || typeof p !== 'object') continue;
      const rp = p as Record<string, unknown>;
      if (typeof rp.designator === 'string' && rp.params && typeof rp.params === 'object') {
        patches.push({
          designator: rp.designator.trim(),
          params: rp.params as Partial<ComponentParams>,
        });
      }
    }
    if (patches.length > 0) {
      return {
        action: 'patch_params',
        summary: typeof obj.summary === 'string' ? obj.summary : undefined,
        patches,
      };
    }
    return null;
  }

  if (obj.action === 'recommend_parts' && Array.isArray(obj.parts)) {
    const parts: AiRecommendedPart[] = [];
    for (const p of obj.parts) {
      if (!p || typeof p !== 'object') continue;
      const rp = p as Record<string, unknown>;
      if (typeof rp.lcscCode === 'string' && rp.lcscCode.trim()) {
        parts.push({
          lcscCode: rp.lcscCode.trim().toUpperCase(),
          mpn: typeof rp.mpn === 'string' ? rp.mpn.trim() : undefined,
          reason: typeof rp.reason === 'string' ? rp.reason.trim() : '立创常用器件',
        });
      }
    }
    if (parts.length > 0) {
      return { action: 'recommend_parts', parts };
    }
    return null;
  }

  // Raw circuit object fallback
  if (Array.isArray(obj.components) && Array.isArray(obj.wires)) {
    const res = normalizeAiCircuitDocument(obj);
    if (res) {
      return { action: 'replace_circuit', ...res };
    }
  }

  return null;
}

export function parseAiActionBlocks(markdown: string): { displayText: string; actions: AiAction[] } {
  const actions: AiAction[] = [];
  const fenceRegex = /```(?:circuit-action|json)\s*\r?\n([\s\S]*?)```/gi;
  const displayText = markdown
    .replace(fenceRegex, (fullMatch, jsonText: string) => {
      try {
        const parsed = JSON.parse(jsonText.trim());
        const action = tryParseAction(parsed);
        if (action) {
          actions.push(action);
          return '';
        }
      } catch {
        // leave unparseable blocks intact
      }
      return fullMatch;
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { displayText, actions };
}

export function applyParamPatches(
  doc: CircuitDocument,
  patches: AiParamPatch[],
): { nextDoc: CircuitDocument; applied: string[] } {
  const applied: string[] = [];
  const byKey = new Map<string, Partial<ComponentParams>>();
  for (const p of patches) {
    byKey.set(p.designator.trim().toUpperCase(), p.params);
  }

  const components = doc.components.map((c) => {
    const patch =
      byKey.get(c.designator.trim().toUpperCase()) ?? byKey.get(c.id.trim().toUpperCase());
    if (!patch) return c;
    applied.push(c.designator);
    return {
      ...c,
      params: { ...c.params, ...patch },
    };
  });

  return {
    nextDoc: { ...doc, components },
    applied,
  };
}
