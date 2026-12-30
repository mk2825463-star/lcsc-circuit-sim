import type {
  CircuitComponent,
  CircuitDocument,
  ComponentParams,
  ComponentType,
  Rotation,
  SimConfig,
  SimMode,
  Wire,
} from '../types/circuit';

export const CURRENT_SCHEMA_VERSION = 2;

export interface RegistryPinDef {
  index: number;
  name: string;
  x: number;
  y: number;
}

export interface ComponentRegistryEntry {
  type: ComponentType;
  label: string;
  prefix: string;
  pins: RegistryPinDef[];
  isVirtual: boolean;
  defaultMaxVoltageV: number;
  defaultMaxCurrentA: number;
}

export const COMPONENT_REGISTRY: Record<ComponentType, ComponentRegistryEntry> = {
  resistor: {
    type: 'resistor',
    label: '电阻',
    prefix: 'R',
    pins: [
      { index: 0, name: '1', x: -40, y: 0 },
      { index: 1, name: '2', x: 40, y: 0 },
    ],
    isVirtual: false,
    defaultMaxVoltageV: 50,
    defaultMaxCurrentA: 2,
  },
  capacitor: {
    type: 'capacitor',
    label: '电容',
    prefix: 'C',
    pins: [
      { index: 0, name: '1', x: -40, y: 0 },
      { index: 1, name: '2', x: 40, y: 0 },
    ],
    isVirtual: false,
    defaultMaxVoltageV: 25,
    defaultMaxCurrentA: 5,
  },
  inductor: {
    type: 'inductor',
    label: '电感',
    prefix: 'L',
    pins: [
      { index: 0, name: '1', x: -40, y: 0 },
      { index: 1, name: '2', x: 40, y: 0 },
    ],
    isVirtual: false,
    defaultMaxVoltageV: 50,
    defaultMaxCurrentA: 3,
  },
  diode: {
    type: 'diode',
    label: '二极管',
    prefix: 'D',
    pins: [
      { index: 0, name: 'A', x: -40, y: 0 },
      { index: 1, name: 'K', x: 40, y: 0 },
    ],
    isVirtual: false,
    defaultMaxVoltageV: 75,
    defaultMaxCurrentA: 1,
  },
  led: {
    type: 'led',
    label: '发光二极管',
    prefix: 'LED',
    pins: [
      { index: 0, name: 'A', x: -40, y: 0 },
      { index: 1, name: 'K', x: 40, y: 0 },
    ],
    isVirtual: false,
    defaultMaxVoltageV: 5,
    defaultMaxCurrentA: 0.03,
  },
  zener: {
    type: 'zener',
    label: '齐纳二极管',
    prefix: 'D',
    pins: [
      { index: 0, name: 'A', x: -40, y: 0 },
      { index: 1, name: 'K', x: 40, y: 0 },
    ],
    isVirtual: false,
    defaultMaxVoltageV: 30,
    defaultMaxCurrentA: 0.1,
  },
  nmos: {
    type: 'nmos',
    label: 'N-MOS',
    prefix: 'Q',
    pins: [
      { index: 0, name: 'G', x: -40, y: 0 },
      { index: 1, name: 'D', x: 20, y: -40 },
      { index: 2, name: 'S', x: 20, y: 40 },
    ],
    isVirtual: false,
    defaultMaxVoltageV: 30,
    defaultMaxCurrentA: 4,
  },
  pmos: {
    type: 'pmos',
    label: 'P-MOS',
    prefix: 'Q',
    pins: [
      { index: 0, name: 'G', x: -40, y: 0 },
      { index: 1, name: 'D', x: 20, y: -40 },
      { index: 2, name: 'S', x: 20, y: 40 },
    ],
    isVirtual: false,
    defaultMaxVoltageV: 30,
    defaultMaxCurrentA: 4,
  },
  npn: {
    type: 'npn',
    label: 'NPN 三极管',
    prefix: 'Q',
    pins: [
      { index: 0, name: 'B', x: -40, y: 0 },
      { index: 1, name: 'C', x: 20, y: -40 },
      { index: 2, name: 'E', x: 20, y: 40 },
    ],
    isVirtual: false,
    defaultMaxVoltageV: 40,
    defaultMaxCurrentA: 0.5,
  },
  pnp: {
    type: 'pnp',
    label: 'PNP 三极管',
    prefix: 'Q',
    pins: [
      { index: 0, name: 'B', x: -40, y: 0 },
      { index: 1, name: 'C', x: 20, y: -40 },
      { index: 2, name: 'E', x: 20, y: 40 },
    ],
    isVirtual: false,
    defaultMaxVoltageV: 40,
    defaultMaxCurrentA: 0.5,
  },
  opamp: {
    type: 'opamp',
    label: '运算放大器',
    prefix: 'U',
    pins: [
      { index: 0, name: 'IN+', x: -40, y: -20 },
      { index: 1, name: 'IN-', x: -40, y: 20 },
      { index: 2, name: 'OUT', x: 40, y: 0 },
      { index: 3, name: 'V+', x: 0, y: -40 },
      { index: 4, name: 'V-', x: 0, y: 40 },
    ],
    isVirtual: false,
    defaultMaxVoltageV: 32,
    defaultMaxCurrentA: 0.05,
  },
  logic_not: {
    type: 'logic_not',
    label: '反相器',
    prefix: 'U',
    pins: [
      { index: 0, name: 'IN', x: -40, y: -20 },
      { index: 1, name: 'OUT', x: 40, y: 0 },
      { index: 2, name: 'VCC', x: -40, y: 20 },
    ],
    isVirtual: false,
    defaultMaxVoltageV: 6,
    defaultMaxCurrentA: 0.05,
  },
  logic_buf: {
    type: 'logic_buf',
    label: '缓冲器',
    prefix: 'U',
    pins: [
      { index: 0, name: 'IN', x: -40, y: -20 },
      { index: 1, name: 'OUT', x: 40, y: 0 },
      { index: 2, name: 'VCC', x: -40, y: 20 },
    ],
    isVirtual: false,
    defaultMaxVoltageV: 6,
    defaultMaxCurrentA: 0.05,
  },
  logic_gate: {
    type: 'logic_gate',
    label: '逻辑门',
    prefix: 'U',
    pins: [
      { index: 0, name: 'A', x: -40, y: -20 },
      { index: 1, name: 'B', x: -40, y: 20 },
      { index: 2, name: 'Y', x: 40, y: 0 },
    ],
    isVirtual: false,
    defaultMaxVoltageV: 6,
    defaultMaxCurrentA: 0.05,
  },
  ldo: {
    type: 'ldo',
    label: 'LDO 稳压器',
    prefix: 'U',
    pins: [
      { index: 0, name: 'IN', x: -40, y: 0 },
      { index: 1, name: 'GND', x: 0, y: 40 },
      { index: 2, name: 'OUT', x: 40, y: 0 },
    ],
    isVirtual: false,
    defaultMaxVoltageV: 15,
    defaultMaxCurrentA: 1,
  },
  dcdc: {
    type: 'dcdc',
    label: 'DC-DC 开关电源',
    prefix: 'U',
    pins: [
      { index: 0, name: 'VIN', x: -60, y: -20 },
      { index: 1, name: 'EN', x: -60, y: 20 },
      { index: 2, name: 'VOUT', x: 60, y: -20 },
      { index: 3, name: 'GND', x: 60, y: 20 },
    ],
    isVirtual: false,
    defaultMaxVoltageV: 28,
    defaultMaxCurrentA: 3,
  },
  ic_generic: {
    type: 'ic_generic',
    label: '通用 IC / MCU',
    prefix: 'U',
    pins: [
      { index: 0, name: 'VCC', x: -60, y: -20 },
      { index: 1, name: 'GND', x: -60, y: 20 },
      { index: 2, name: 'IN', x: 60, y: -20 },
      { index: 3, name: 'OUT', x: 60, y: 20 },
    ],
    isVirtual: false,
    defaultMaxVoltageV: 6,
    defaultMaxCurrentA: 0.25,
  },
  potentiometer: {
    type: 'potentiometer',
    label: '电位器',
    prefix: 'VR',
    pins: [
      { index: 0, name: '1', x: -40, y: 0 },
      { index: 1, name: 'W', x: 0, y: -40 },
      { index: 2, name: '3', x: 40, y: 0 },
    ],
    isVirtual: false,
    defaultMaxVoltageV: 50,
    defaultMaxCurrentA: 0.2,
  },
  switch: {
    type: 'switch',
    label: '拨动开关',
    prefix: 'SW',
    pins: [
      { index: 0, name: '1', x: -40, y: 0 },
      { index: 1, name: '2', x: 40, y: 0 },
    ],
    isVirtual: false,
    defaultMaxVoltageV: 50,
    defaultMaxCurrentA: 1,
  },
  pushbutton: {
    type: 'pushbutton',
    label: '轻触按键',
    prefix: 'BTN',
    pins: [
      { index: 0, name: '1', x: -40, y: 0 },
      { index: 1, name: '2', x: 40, y: 0 },
    ],
    isVirtual: false,
    defaultMaxVoltageV: 24,
    defaultMaxCurrentA: 0.1,
  },
  buzzer: {
    type: 'buzzer',
    label: '蜂鸣器',
    prefix: 'BZ',
    pins: [
      { index: 0, name: '+', x: -40, y: 0 },
      { index: 1, name: '-', x: 40, y: 0 },
    ],
    isVirtual: false,
    defaultMaxVoltageV: 12,
    defaultMaxCurrentA: 0.15,
  },
  ne555: {
    type: 'ne555',
    label: 'NE555 定时器',
    prefix: 'U',
    pins: [
      { index: 0, name: '1:GND', x: -60, y: -60 },
      { index: 1, name: '2:TRIG', x: -60, y: -20 },
      { index: 2, name: '3:OUT', x: -60, y: 20 },
      { index: 3, name: '4:RESET', x: -60, y: 60 },
      { index: 4, name: '5:CTRL', x: 60, y: 60 },
      { index: 5, name: '6:THRES', x: 60, y: 20 },
      { index: 6, name: '7:DISCH', x: 60, y: -20 },
      { index: 7, name: '8:VCC', x: 60, y: -60 },
    ],
    isVirtual: false,
    defaultMaxVoltageV: 16,
    defaultMaxCurrentA: 0.2,
  },
  relay: {
    type: 'relay',
    label: '电磁继电器',
    prefix: 'K',
    pins: [
      { index: 0, name: 'COIL+', x: -60, y: -20 },
      { index: 1, name: 'COIL-', x: -60, y: 20 },
      { index: 2, name: 'COM', x: 60, y: -20 },
      { index: 3, name: 'NO', x: 60, y: 20 },
    ],
    isVirtual: false,
    defaultMaxVoltageV: 30,
    defaultMaxCurrentA: 2,
  },
  net_label: {
    type: 'net_label',
    label: '网络标签',
    prefix: 'NET',
    pins: [{ index: 0, name: 'NET', x: 0, y: 0 }],
    isVirtual: true,
    defaultMaxVoltageV: 1000,
    defaultMaxCurrentA: 100,
  },
  current_probe: {
    type: 'current_probe',
    label: '电流探针',
    prefix: 'IP',
    pins: [
      { index: 0, name: '+', x: -40, y: 0 },
      { index: 1, name: '-', x: 40, y: 0 },
    ],
    isVirtual: true,
    defaultMaxVoltageV: 1000,
    defaultMaxCurrentA: 100,
  },
  voltmeter: {
    type: 'voltmeter',
    label: '电压表',
    prefix: 'VM',
    pins: [
      { index: 0, name: '+', x: -40, y: 0 },
      { index: 1, name: '-', x: 40, y: 0 },
    ],
    isVirtual: true,
    defaultMaxVoltageV: 1000,
    defaultMaxCurrentA: 100,
  },
  vdc: {
    type: 'vdc',
    label: '直流电压源',
    prefix: 'V',
    pins: [
      { index: 0, name: '+', x: 0, y: -40 },
      { index: 1, name: '-', x: 0, y: 40 },
    ],
    isVirtual: true,
    defaultMaxVoltageV: 1000,
    defaultMaxCurrentA: 100,
  },
  vac: {
    type: 'vac',
    label: '交流信号源',
    prefix: 'V',
    pins: [
      { index: 0, name: '+', x: 0, y: -40 },
      { index: 1, name: '-', x: 0, y: 40 },
    ],
    isVirtual: true,
    defaultMaxVoltageV: 1000,
    defaultMaxCurrentA: 100,
  },
  idc: {
    type: 'idc',
    label: '直流电流源',
    prefix: 'I',
    pins: [
      { index: 0, name: '+', x: 0, y: -40 },
      { index: 1, name: '-', x: 0, y: 40 },
    ],
    isVirtual: true,
    defaultMaxVoltageV: 1000,
    defaultMaxCurrentA: 100,
  },
  battery: {
    type: 'battery',
    label: '电池',
    prefix: 'BT',
    pins: [
      { index: 0, name: '+', x: 0, y: -40 },
      { index: 1, name: '-', x: 0, y: 40 },
    ],
    isVirtual: true,
    defaultMaxVoltageV: 100,
    defaultMaxCurrentA: 50,
  },
  piezo: {
    type: 'piezo',
    label: '压电陶瓷片',
    prefix: 'PZ',
    pins: [
      { index: 0, name: '+', x: 0, y: -40 },
      { index: 1, name: '-', x: 0, y: 40 },
    ],
    isVirtual: true,
    defaultMaxVoltageV: 100,
    defaultMaxCurrentA: 10,
  },
  ground: {
    type: 'ground',
    label: '参考地 GND',
    prefix: 'GND',
    pins: [{ index: 0, name: 'GND', x: 0, y: -20 }],
    isVirtual: true,
    defaultMaxVoltageV: 1000,
    defaultMaxCurrentA: 100,
  },
  probe: {
    type: 'probe',
    label: '电压探针',
    prefix: 'P',
    pins: [{ index: 0, name: 'P', x: 0, y: 20 }],
    isVirtual: true,
    defaultMaxVoltageV: 1000,
    defaultMaxCurrentA: 100,
  },
};

const VALID_ROTATIONS = new Set<number>([0, 90, 180, 270]);
const VALID_SIM_MODES = new Set<string>(['live', 'dc', 'tran', 'ac']);

export function isValidComponentType(t: unknown): t is ComponentType {
  return typeof t === 'string' && Object.prototype.hasOwnProperty.call(COMPONENT_REGISTRY, t);
}

function finiteOr(v: unknown, fallback: number, min?: number): number {
  const num = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(num)) return fallback;
  return min !== undefined ? Math.max(min, num) : num;
}

function sanitizeParams(raw: unknown): ComponentParams {
  if (!raw || typeof raw !== 'object') return {};
  const src = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(src)) {
    if (typeof v === 'number') {
      if (Number.isFinite(v)) out[k] = v;
    } else if (typeof v === 'boolean' || typeof v === 'string') {
      out[k] = v;
    }
  }
  return out as ComponentParams;
}

export function validateAndMigrateDocument(raw: unknown): CircuitDocument {
  if (!raw || typeof raw !== 'object') {
    throw new Error('JSON 根节点必须是对象');
  }
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.components) || !Array.isArray(obj.wires)) {
    throw new Error('缺少有效的 components 或 wires 数组');
  }

  const components: CircuitComponent[] = [];
  const usedIds = new Set<string>();
  for (let i = 0; i < obj.components.length; i++) {
    const rc = obj.components[i];
    if (!rc || typeof rc !== 'object') {
      throw new Error(`第 ${i + 1} 个元件格式无效`);
    }
    const c = rc as Record<string, unknown>;
    if (!isValidComponentType(c.type)) {
      throw new Error(`第 ${i + 1} 个元件类型不支持: ${String(c.type)}`);
    }
    const x = Number(c.x);
    const y = Number(c.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      throw new Error(`元件 ${String(c.designator ?? i + 1)} 坐标无效`);
    }
    const rotNum = Number(c.rotation ?? 0);
    const rotation: Rotation = VALID_ROTATIONS.has(rotNum) ? (rotNum as Rotation) : 0;
    const rawId = typeof c.id === 'string' && c.id.trim() ? c.id.trim() : `c-${i + 1}`;
    let id = rawId;
    let suffix = 2;
    while (usedIds.has(id)) id = `${rawId}_${suffix++}`;
    usedIds.add(id);

    const entry = COMPONENT_REGISTRY[c.type];
    const designator =
      typeof c.designator === 'string' && c.designator.trim()
        ? c.designator.trim()
        : `${entry.prefix}${i + 1}`;

    components.push({
      ...(c as unknown as CircuitComponent),
      id,
      designator,
      type: c.type,
      x: Math.round(x),
      y: Math.round(y),
      rotation,
      flipX: Boolean(c.flipX),
      params: sanitizeParams(c.params),
    });
  }

  const wires: Wire[] = [];
  for (let i = 0; i < obj.wires.length; i++) {
    const rw = obj.wires[i];
    if (!rw || typeof rw !== 'object') continue;
    const w = rw as Record<string, unknown>;
    if (!Array.isArray(w.points)) continue;
    const pts = w.points
      .filter((p): p is { x: unknown; y: unknown } => Boolean(p && typeof p === 'object'))
      .map((p) => ({ x: Number(p.x), y: Number(p.y) }))
      .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
      .map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }));
    if (pts.length >= 2) {
      wires.push({
        id: typeof w.id === 'string' && w.id.trim() ? w.id.trim() : `w-${i + 1}`,
        points: pts,
      });
    }
  }

  const rawCfg = (obj.simConfig && typeof obj.simConfig === 'object'
    ? obj.simConfig
    : {}) as Record<string, unknown>;
  const mode: SimMode =
    typeof rawCfg.mode === 'string' && VALID_SIM_MODES.has(rawCfg.mode)
      ? (rawCfg.mode as SimMode)
      : 'live';
  const tranStop = finiteOr(rawCfg.tranStop, 0.005, 1e-6);
  const tranStep = finiteOr(rawCfg.tranStep, tranStop / 300, 1e-9);
  const acStartHz = finiteOr(rawCfg.acStartHz, 10, 1e-2);
  const acStopHz = Math.max(acStartHz * 10, finiteOr(rawCfg.acStopHz, 1e6, 1));
  const acPointsPerDec = Math.max(5, Math.min(200, Math.round(finiteOr(rawCfg.acPointsPerDec, 20, 5))));

  const simConfig: SimConfig = {
    mode,
    tranStop,
    tranStep,
    acStartHz,
    acStopHz,
    acPointsPerDec,
  };

  return {
    id: typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : `loaded-${Date.now()}`,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : '导入的电路',
    ...(typeof obj.description === 'string' ? { description: obj.description } : {}),
    components,
    wires,
    simConfig,
  };
}
