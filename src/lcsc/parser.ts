import type {
  ComponentParams,
  ComponentType,
  LcscCategory,
  LcscPart,
  ReadoutMode,
  SignalMeterStats,
} from '../types/circuit';

const PACKAGE_POWER_MAP: Record<string, number> = {
  '0201': 0.05,
  '0402': 0.0625,
  '0603': 0.1,
  '0805': 0.125,
  '1206': 0.25,
  '1210': 0.5,
  '2010': 0.75,
  '2512': 1.0,
  'SOD-323': 0.2,
  'SOD-123': 0.5,
  'SOD-123FL': 0.5,
  'SMA': 1.0,
  'SMB': 1.5,
  'SMC': 3.0,
  'TSOT-23-6': 0.8,
  'SOT-23': 0.35,
  'SOT-23-3': 0.35,
  'SOT-23-5': 0.3,
  'SOT-23-6': 0.35,
  'SOT-89': 0.5,
  'SOT-223': 1.0,
  'SOIC-8': 0.8,
  'SOP-8': 0.8,
  'ESOP-8': 1.5,
  'TSSOP-8': 0.5,
  'TSSOP-20': 0.6,
  'MSOP-10': 0.4,
  'QFN-48': 0.6,
  'LQFP-48': 0.5,
  'LQFP-64': 0.6,
  'LQFP-100': 0.8,
  'TFBGA-100': 1.0,
  'TO-92': 0.625,
  'TO-252': 2.0,
  'TO-263': 3.0,
  'DPAK': 2.0,
  'TO-220': 5.0,
};

const ZH_TERM_MAP: Array<[string, string]> = [
  ['单片机', ' STM32 '],
  ['微控制器', ' microcontroller '],
  ['主控芯片', ' MCU '],
  ['主控', ' MCU '],
  ['串口芯片', ' CH340 '],
  ['转串口', ' CH340 '],
  ['充电芯片', ' TP4056 '],
  ['充电管理', ' charging IC '],
  ['降压芯片', ' buck '],
  ['降压', ' buck '],
  ['升压芯片', ' boost '],
  ['升压', ' boost '],
  ['光耦', ' optocoupler '],
  ['晶振', ' crystal '],
  ['蓝牙', ' bluetooth '],
  ['无线', ' wifi '],
  ['传感器', ' sensor '],
  ['发光二极管', ' LED '],
  ['稳压二极管', ' zener '],
  ['齐纳二极管', ' zener '],
  ['齐纳', ' zener '],
  ['肖特基二极管', ' schottky diode '],
  ['肖特基', ' schottky '],
  ['快恢复二极管', ' fast recovery diode '],
  ['开关二极管', ' switching diode '],
  ['整流二极管', ' rectifier diode '],
  ['二极管', ' diode '],
  ['贴片电阻', ' resistor '],
  ['色环电阻', ' resistor '],
  ['合金电阻', ' resistor '],
  ['采样电阻', ' resistor '],
  ['电阻', ' resistor '],
  ['贴片电容', ' capacitor '],
  ['铝电解电容', ' electrolytic capacitor '],
  ['电解电容', ' electrolytic capacitor '],
  ['陶瓷电容', ' MLCC capacitor '],
  ['钽电容', ' tantalum capacitor '],
  ['电容', ' capacitor '],
  ['功率电感', ' power inductor '],
  ['绕线电感', ' inductor '],
  ['叠层电感', ' inductor '],
  ['电感', ' inductor '],
  ['磁珠', ' ferrite bead '],
  ['场效应管', ' mosfet '],
  ['MOS管', ' mosfet '],
  ['mos管', ' mosfet '],
  ['三极管', ' BJT '],
  ['晶体管', ' transistor '],
  ['运算放大器', ' op amp '],
  ['运放', ' op amp '],
  ['线性稳压器', ' LDO regulator '],
  ['稳压芯片', ' LDO regulator '],
  ['稳压器', ' LDO regulator '],
  ['稳压', ' LDO regulator '],
  ['电位器', ' potentiometer '],
  ['轻触开关', ' tactile switch '],
  ['拨动开关', ' slide switch '],
  ['开关', ' switch '],
  ['红灯', ' red LED '],
  ['绿灯', ' green LED '],
  ['蓝灯', ' blue LED '],
  ['黄灯', ' yellow LED '],
  ['白灯', ' white LED '],
  ['红色', ' red '],
  ['绿色', ' green '],
  ['蓝色', ' blue '],
  ['黄色', ' yellow '],
  ['白色', ' white '],
  ['红', ' red '],
  ['绿', ' green '],
  ['蓝', ' blue '],
  ['黄', ' yellow '],
  ['白', ' white '],
  ['兆欧', 'M'],
  ['千欧', 'k'],
  ['欧姆', 'ohm'],
  ['欧', 'ohm'],
  ['微法', 'uF'],
  ['纳法', 'nF'],
  ['皮法', 'pF'],
  ['微亨', 'uH'],
  ['毫亨', 'mH'],
  ['纳亨', 'nH'],
  ['Ω', 'ohm'],
  ['µ', 'u'],
  ['μ', 'u'],
];

export function translateZhQueryToEn(query: string): string {
  let out = String(query ?? '');
  for (const [zh, en] of ZH_TERM_MAP) {
    out = out.split(zh).join(en);
  }
  out = out.replace(/[^\x20-\x7E]/g, ' ').replace(/\s+/g, ' ').trim();
  return out;
}

export function inferMaxPowerW(pkg: string, desc = ''): number {
  const powerMatch = desc.match(/(\d+(?:\.\d+)?)\s*(mW|W)\b/i);
  if (powerMatch) {
    const val = parseFloat(powerMatch[1]);
    const unit = powerMatch[2].toLowerCase();
    if (Number.isFinite(val) && val > 0) {
      return unit === 'mw' ? val / 1000 : val;
    }
  }
  const upperPkg = (pkg || '').toUpperCase();
  for (const [key, watts] of Object.entries(PACKAGE_POWER_MAP)) {
    if (upperPkg.includes(key)) {
      return watts;
    }
  }
  return 0.5;
}

const SI_MULT: Record<string, number> = {
  p: 1e-12,
  n: 1e-9,
  u: 1e-6,
  µ: 1e-6,
  μ: 1e-6,
  m: 1e-3,
  '': 1,
  k: 1e3,
  K: 1e3,
  M: 1e6,
  Meg: 1e6,
  G: 1e9,
};

export function parseEngineeringValue(
  text: string,
  kind: 'resistance' | 'capacitance' | 'inductance' | 'voltage',
): number | null {
  if (!text) return null;

  if (kind === 'resistance') {
    const rNotation = text.match(/\b(\d+)R(\d+)\b/i);
    if (rNotation) {
      return parseFloat(`${rNotation[1]}.${rNotation[2]}`);
    }
    const zeroR = text.match(/\b0\s*(?:R|Ω|Ohm)\b/i);
    if (zeroR) return 0.05;
    const match = text.match(/(\d+(?:\.\d+)?)\s*(G|Meg|M|k|K|m)?\s*(?:Ω|Ohm|ohm|ohms)/);
    if (match) {
      return parseFloat(match[1]) * (SI_MULT[match[2] ?? ''] ?? 1);
    }
    const plain = text.match(/(\d+(?:\.\d+)?)\s*(k|K|M)\b/);
    if (plain) {
      return parseFloat(plain[1]) * (SI_MULT[plain[2]] ?? 1);
    }
    const bareR = text.match(/(\d+(?:\.\d+)?)\s*R\b/);
    if (bareR) {
      return parseFloat(bareR[1]);
    }
    return null;
  }

  if (kind === 'capacitance') {
    const match = text.match(/(\d+(?:\.\d+)?)\s*(p|n|u|µ|μ|m)?\s*F\b/);
    if (match) {
      return parseFloat(match[1]) * (SI_MULT[match[2] ?? ''] ?? 1);
    }
    return null;
  }

  if (kind === 'inductance') {
    const match = text.match(/(\d+(?:\.\d+)?)\s*(n|u|µ|μ|m)?\s*H\b/);
    if (match) {
      return parseFloat(match[1]) * (SI_MULT[match[2] ?? ''] ?? 1);
    }
    return null;
  }

  if (kind === 'voltage') {
    const match = text.match(/(\d+(?:\.\d+)?)\s*V\b/);
    if (match) {
      return parseFloat(match[1]);
    }
    return null;
  }

  return null;
}

export function formatEngineering(value: number | undefined, unit: string, digits = 3): string {
  if (value === undefined || !Number.isFinite(value)) return `--${unit}`;
  const abs = Math.abs(value);
  if (abs === 0) return `0${unit}`;
  const prefixes: Array<[number, string]> = [
    [1e9, 'G'],
    [1e6, 'M'],
    [1e3, 'k'],
    [1, ''],
    [1e-3, 'm'],
    [1e-6, 'µ'],
    [1e-9, 'n'],
    [1e-12, 'p'],
  ];
  for (const [scale, pfx] of prefixes) {
    if (abs >= scale * 0.999) {
      const scaled = value / scale;
      const str =
        Math.abs(scaled) >= 100
          ? scaled.toFixed(Math.max(0, digits - 2))
          : Math.abs(scaled) >= 10
            ? scaled.toFixed(Math.max(0, digits - 1))
            : scaled.toFixed(digits - 1);
      return `${str.replace(/\.0+$/, '').replace(/(\.\d*[1-9])0+$/, '$1')}${pfx}${unit}`;
    }
  }
  return `${(value * 1e12).toFixed(1)}p${unit}`;
}

export function resolveMeterValue(
  inst: number,
  stats: SignalMeterStats | undefined,
  mode: ReadoutMode,
): { value: number; suffix: string } {
  if (mode === 'instant' || !stats) {
    return { value: inst, suffix: '' };
  }
  if (mode === 'peak') {
    return stats.isAc ? { value: stats.peak, suffix: 'pk' } : { value: stats.avg, suffix: '' };
  }
  return stats.isAc ? { value: stats.rms, suffix: '~' } : { value: stats.avg, suffix: '' };
}

export function formatComponentValue(
  type: ComponentType,
  params: ComponentParams,
  locale: 'zh' | 'en' = 'zh',
): string {
  const isEn = locale === 'en';
  switch (type) {
    case 'resistor':
      return formatEngineering(params.resistance ?? 1000, 'Ω');
    case 'potentiometer':
      return `${formatEngineering(params.resistance ?? 10000, 'Ω')} (${Math.round((params.wiper ?? 0.5) * 100)}%)`;
    case 'capacitor':
      return formatEngineering(params.capacitance ?? 1e-7, 'F');
    case 'inductor':
      return formatEngineering(params.inductance ?? 1e-5, 'H');
    case 'vdc':
      return `${formatEngineering(params.voltage ?? 5, 'V')}`;
    case 'vac':
      return `${formatEngineering(params.amplitude ?? 1, 'V')} @ ${formatEngineering(params.frequency ?? 1000, 'Hz')}`;
    case 'idc':
      return `${formatEngineering(params.current ?? 0.01, 'A')}`;
    case 'battery':
      return `${(params.voltage ?? 3.7).toFixed(1)}V · ${formatEngineering(params.internalResistance ?? 0.1, 'Ω', 2)}`;
    case 'piezo':
      return `${formatEngineering(params.amplitude ?? 0.05, 'V', 2)} @ ${formatEngineering(params.frequency ?? 4000, 'Hz', 2)}`;
    case 'zener':
      return `${(params.vz ?? 5.1).toFixed(1)}V`;
    case 'ldo':
      return `${(params.vOut ?? 3.3).toFixed(1)}V`;
    case 'dcdc': {
      const mode = (params.dcdcMode ?? 'buck') === 'boost' ? 'Boost' : 'Buck';
      return `${mode} ${(params.vOut ?? 5.0).toFixed(1)}V`;
    }
    case 'ic_generic': {
      const v = (params.vNom ?? 3.3).toFixed(1);
      const ma = Math.round((params.iSupply ?? 0.02) * 1000);
      return `${v}V · ${ma}mA`;
    }
    case 'led':
      return `Vf=${(params.vf ?? 2.0).toFixed(1)}V`;
    case 'diode':
      return `Vf=${(params.vf ?? 0.7).toFixed(2)}V`;
    case 'switch':
      return params.closed ? (isEn ? 'CLOSED' : '闭合') : (isEn ? 'OPEN' : '断开');
    case 'pushbutton':
      return params.closed ? (isEn ? 'PRESSED' : '按下') : (isEn ? 'OPEN' : '松开');
    case 'buzzer':
      return `${formatEngineering(params.resistance ?? 32, 'Ω')} ${isEn ? 'Buzzer' : '蜂鸣器'}`;
    case 'ne555':
      return isEn ? '555 Timer' : '555 定时器';
    case 'relay':
      return `${(params.vPullIn ?? 3.5).toFixed(1)}V ${isEn ? 'Relay' : '继电器'}`;
    case 'net_label':
      return params.netName || 'NET';
    case 'current_probe':
      return params.probeName || 'I?';
    case 'voltmeter':
      return params.probeName || 'VM';
    case 'nmos':
    case 'pmos':
      return `Vth=${(params.vth ?? 1.8).toFixed(1)}V`;
    case 'npn':
    case 'pnp':
      return `β=${Math.round(params.beta ?? 150)}`;
    case 'opamp':
      return `GBW ${formatEngineering(params.gbw ?? 1e6, 'Hz')}`;
    case 'logic_not':
      return `${params.schmitt ? (isEn ? 'Schmitt Inv' : '施密特反相') : (isEn ? 'Inverter' : '反相器')} ${(params.vHigh ?? 5).toFixed(1).replace(/\.0$/, '')}V`;
    case 'logic_buf':
      return `${params.schmitt ? (isEn ? 'Schmitt Buf' : '施密特缓冲') : (isEn ? 'Buffer' : '缓冲器')} ${(params.vHigh ?? 5).toFixed(1).replace(/\.0$/, '')}V`;
    case 'logic_gate':
      return `${(params.gateKind ?? 'nand').toUpperCase()}${params.schmitt ? (isEn ? ' Schmitt' : ' 施密特') : ''} ${(params.vHigh ?? 5).toFixed(1).replace(/\.0$/, '')}V`;
    case 'probe':
      return params.probeName || 'V?';
    case 'ground':
      return '0V';
  }
}

export function normalizeLcscCode(raw: string | number | undefined): string {
  const s = String(raw ?? '').trim().toUpperCase();
  if (!s) return '';
  if (s.startsWith('C') && /^C\d+$/.test(s)) return s;
  if (/^\d+$/.test(s)) return `C${s}`;
  return s;
}

export interface RawJlcItem {
  lcsc?: number | string;
  productCode?: string;
  mfr?: string;
  mpn?: string;
  productModel?: string;
  manufacturer?: string;
  brandNameEn?: string;
  package?: string;
  encapStandard?: string;
  category?: string;
  subcategory?: string;
  subcategory_name?: string;
  catalogName?: string;
  description?: string;
  productIntroEn?: string;
  productNameEn?: string;
  stock?: number;
  stockNumber?: number;
  price?: number | string | Array<{ price?: number; productPrice?: number }>;
  productPriceList?: Array<{ productPrice?: number }>;
  datasheet?: string;
  pdfUrl?: string;
  extra?: Record<string, unknown>;
}

export function extractPriceCny(raw: RawJlcItem): number {
  if (typeof raw.price === 'number' && Number.isFinite(raw.price)) {
    return Number((raw.price * 7.2).toFixed(4));
  }
  if (typeof raw.price === 'string') {
    const firstTier = raw.price.split(',')[0] ?? '';
    const pricePart = firstTier.includes(':') ? firstTier.split(':').pop() ?? '' : firstTier;
    const num = parseFloat(pricePart.replace(/[^\d.]/g, ''));
    if (Number.isFinite(num)) return Number((num * 7.2).toFixed(4));
  }
  if (Array.isArray(raw.price) && raw.price.length > 0) {
    const p = raw.price[0].price ?? raw.price[0].productPrice;
    if (typeof p === 'number' && Number.isFinite(p)) return Number((p * 7.2).toFixed(4));
  }
  if (Array.isArray(raw.productPriceList) && raw.productPriceList.length > 0) {
    const p = raw.productPriceList[0].productPrice;
    if (typeof p === 'number' && Number.isFinite(p)) return Number((p * 7.2).toFixed(4));
  }
  return 0.05;
}

export function inferIcSupply(text: string): ComponentParams {
  let vNom = 3.3;
  if (/3\.?3\s*v|1\.?71?\s*v|2\s*v~3\.6\s*v|3v~3\.6v|stm32|esp32|nrf52/i.test(text)) vNom = 3.3;
  else if (/5\s*v|4\.5v~16v|4v~6\.5v|ne555|tp4056/i.test(text)) vNom = 5.0;
  let iSupply = 0.02;
  if (/esp32|wifi/i.test(text)) iSupply = 0.08;
  else if (/stm32h7/i.test(text)) iSupply = 0.09;
  else if (/stm32/i.test(text)) iSupply = 0.025;
  else if (/nrf52|ch340|tp4056|ne555/i.test(text)) iSupply = 0.015;
  return { vNom, iSupply, icOutMode: 'pwm', icPwmFreq: 1000, icPwmDuty: 0.5 };
}

export function classifyPart(
  sub: string,
  desc: string,
  mpn: string,
): { simType: ComponentType; category: LcscCategory; params: ComponentParams; estimated: boolean; label: string } | null {
  const text = `${sub} ${desc} ${mpn}`.toLowerCase();

  // 0. DC-DC Switching Regulators (Buck / Boost — Proteus-style 4-pin functional block!)
  if (
    text.includes('dc-dc') ||
    text.includes('dcdc') ||
    text.includes('switching regulator') ||
    text.includes('step-down') ||
    text.includes('step-up') ||
    text.includes('降压') ||
    text.includes('升压') ||
    text.includes('开关稳压') ||
    /\bbuck\b/i.test(text) ||
    /\bboost\b/i.test(text) ||
    /\b(tps54\w*|tps56\w*|tps62\w*|tps61\w*|tps63\w*|mp15\d\w*|mp23\d\w*|mp14\d\w*|mp24\d\w*|sy80\d\w*|sy81\d\w*|sy82\d\w*|sy83\d\w*|xl15\d\w*|xl40\d\w*|xl60\d\w*|lm25\d\w*|mt36\d\w*|mt24\d\w*|sx13\d\w*|ry91\d\w*|ry83\d\w*|eta1\d\w*|eta3\d\w*|jw50\d\w*|tmi3\d\w*|sgm6\d\w*|fp62\d\w*|b628\w*|sct2\d\w*|eg11\d\w*)/i.test(text)
  ) {
    const isBoost = /升压|\bboost\b|step-up|mt3608|sx1308|tps61\d+|xl600\d|lm2577|fp629\d|b628/i.test(text);
    const dcdcMode: 'buck' | 'boost' = isBoost ? 'boost' : 'buck';
    let vOut = isBoost ? 12.0 : 5.0;
    const mpnV = mpn.match(/-(3\.3|5\.0|5|12)(?:[a-z]|$)/i);
    const explicitOut = text.match(/(?:输出|out|fixed)\s*[:：=]?\s*(\d+(?:\.\d+)?)\s*v(?![~-]\s*\d)/i);
    if (mpnV) {
      vOut = parseFloat(mpnV[1]);
    } else if (explicitOut) {
      const parsed = parseFloat(explicitOut[1]);
      if (parsed >= 0.8 && parsed <= 48) vOut = parsed;
    }
    return {
      simType: 'dcdc',
      category: 'ic',
      params: { vOut, dcdcMode, efficiency: 0.9, vDrop: 0.3, iq: 2e-3 },
      estimated: false,
      label: isBoost ? 'DC-DC 升压芯片' : 'DC-DC 降压芯片',
    };
  }

  // 1. LDO Linear Voltage Regulators
  if (
    text.includes('ldo') ||
    text.includes('voltage regulator') ||
    text.includes('linear regulator') ||
    text.includes('稳压器') ||
    text.includes('线性稳压') ||
    text.includes('低压差') ||
    text.includes('基准电压') ||
    /\b(ams1117|tlv1117|ld1117|lm1117|ap2112|rt9013|tps7\w+|me6211|xc6206|ht7333|rt9193|lp2985|lm317|l7805|l7812|78l\d\d|78m\d\d)/i.test(text)
  ) {
    let vOut = 3.3;
    if (/12\s*v|7812|-12\b/i.test(text)) vOut = 12.0;
    else if (/5\.?0\s*v|-5\.?0|c50\b|7805/i.test(text)) vOut = 5.0;
    else if (/1\.?8\s*v|-1\.?8|c18\b/i.test(text)) vOut = 1.8;
    else if (/2\.?5\s*v|-2\.?5|c25\b/i.test(text)) vOut = 2.5;
    else if (/3\.?3\s*v|-3\.?3|c33\b|ht7333/i.test(text)) vOut = 3.3;
    const isLowDrop =
      text.includes('me6211') ||
      text.includes('xc6206') ||
      text.includes('ht7333') ||
      text.includes('rt9193') ||
      text.includes('lp2985');
    return {
      simType: 'ldo',
      category: 'ic',
      params: { vOut, vDrop: isLowDrop ? 0.15 : 1.1, iq: isLowDrop ? 50e-6 : 3e-3 },
      estimated: false,
      label: `LDO 稳压 ${vOut}V`,
    };
  }

  // 2. Op-Amps & Comparators (clean 3-pin triangle simulation symbol!)
  if (
    text.includes('op amp') ||
    text.includes('op-amp') ||
    text.includes('opamp') ||
    text.includes('operational amplifier') ||
    text.includes('comparator') ||
    text.includes('instrumentation') ||
    text.includes('current sense') ||
    text.includes('运放') ||
    text.includes('运算放大器') ||
    text.includes('比较器') ||
    text.includes('差分放大') ||
    text.includes('仪表放大') ||
    text.includes('电流检测放大') ||
    /\b(lm358|lm324|lm393|lm339|lm311|lmv3\d+|lmc6\d+|lm741|ne5532|tl07\d|tl08\d|tlv2\d+|tlv3\d+|tlv9\d+|opa\d+|mcp6\d+|sgm3\d+|sgm8\d+|gs85\d+|rs85\d+|rs72\d+|tp15\d+|tp2\d+|ad8\d+|ada4\d+|ina\d+|rc4558|njm4558|jrc4558)/i.test(text)
  ) {
    return {
      simType: 'opamp',
      category: 'ic',
      params: { aol: 100000, gbw: text.includes('tl07') || text.includes('ne5532') ? 3e6 : 1e6, vRailPos: 12, vRailNeg: -12 },
      estimated: true,
      label: text.includes('比较器') || text.includes('comparator') || /\b(lm393|lm339|lm311)\b/i.test(text) ? '电压比较器' : '运算放大器',
    };
  }

  // 2a. Inverters & Schmitt-Trigger Inverters (clean 2-pin IEEE symbol!)
  if (
    text.includes('反相器') ||
    text.includes('非门') ||
    text.includes('inverter') ||
    text.includes('inverters') ||
    /(?:74\w{1,5}(?:04|14|06|1g04|1g14|2g04|2g14|3g04|3g14)|cd4069|cd40106|hef40106)(?:[a-z]{0,5}\b|\d|$)/i.test(text)
  ) {
    const isSchmitt = text.includes('施密特') || text.includes('schmitt') || /(?:14|40106)(?:[a-z]|\b)/i.test(text);
    return {
      simType: 'logic_not',
      category: 'ic',
      params: { schmitt: isSchmitt, vHigh: 5 },
      estimated: false,
      label: isSchmitt ? '施密特反相器' : '反相器',
    };
  }

  // 2a2. Buffers & Schmitt Buffers (clean 2-pin IEEE symbol!)
  if (
    text.includes('缓冲器') ||
    text.includes('buffer') ||
    /74\w{1,5}(?:17|34|125|126|1g17|1g34|2g17|2g34)(?:[a-z]{0,5}\b|$)/i.test(text)
  ) {
    const isSchmitt = text.includes('施密特') || text.includes('schmitt') || /17(?:[a-z]|\b)/i.test(text);
    return {
      simType: 'logic_buf',
      category: 'ic',
      params: { schmitt: isSchmitt, vHigh: 5 },
      estimated: false,
      label: isSchmitt ? '施密特缓冲器' : '缓冲器',
    };
  }

  // 2a3. 2-Input Logic Gates (clean 3-pin IEEE gate symbol!)
  if (
    text.includes('与非') ||
    text.includes('nand') ||
    /(?:74\w{1,5}(?:00|132|1g00|2g00)|(?:cd|hef|mc1)?40(?:11|93))(?:[a-z]{0,5}\b|$)/i.test(text)
  ) {
    const isSchmitt = text.includes('施密特') || text.includes('schmitt') || /(?:132|4093)(?:[a-z]|\b)/i.test(text);
    return {
      simType: 'logic_gate',
      category: 'ic',
      params: { gateKind: 'nand', vHigh: 5, ...(isSchmitt ? { schmitt: true } : {}) },
      estimated: false,
      label: isSchmitt ? '施密特与非门 NAND' : '与非门 NAND',
    };
  }
  if (
    text.includes('或非门') ||
    text.includes('nor') ||
    /(?:74\w{1,5}(?:02|1g02|2g02)|(?:cd|hef)4001)(?:[a-z]{0,5}\b|$)/i.test(text)
  ) {
    return {
      simType: 'logic_gate',
      category: 'ic',
      params: { gateKind: 'nor', vHigh: 5 },
      estimated: false,
      label: '或非门 NOR',
    };
  }
  if (
    text.includes('异或门') ||
    text.includes('xor') ||
    /(?:74\w{1,5}(?:86|1g86|2g86)|(?:cd|hef)40(?:30|70))(?:[a-z]{0,5}\b|$)/i.test(text)
  ) {
    return {
      simType: 'logic_gate',
      category: 'ic',
      params: { gateKind: 'xor', vHigh: 5 },
      estimated: false,
      label: '异或门 XOR',
    };
  }
  if (
    text.includes('与门') ||
    /\band gate\b/i.test(text) ||
    /(?:74\w{1,5}(?:08|1g08|2g08)|(?:cd|hef)4081)(?:[a-z]{0,5}\b|$)/i.test(text)
  ) {
    return {
      simType: 'logic_gate',
      category: 'ic',
      params: { gateKind: 'and', vHigh: 5 },
      estimated: false,
      label: '与门 AND',
    };
  }
  if (
    text.includes('或门') ||
    /\bor gate\b/i.test(text) ||
    /(?:74\w{1,5}(?:32|1g32|2g32)|(?:cd|hef)4071)(?:[a-z]{0,5}\b|$)/i.test(text)
  ) {
    return {
      simType: 'logic_gate',
      category: 'ic',
      params: { gateKind: 'or', vHigh: 5 },
      estimated: false,
      label: '或门 OR',
    };
  }

  // 2b. NE555 Precision Timer (exact 8-pin DIP-8 / SOP-8 model)
  if (/\b(ne555\w*|na555\w*|lm555\w*|sa555\w*|se555\w*)\b/i.test(text) || text.includes('555 timer') || text.includes('555定时器') || text.includes('555精密定时器')) {
    return {
      simType: 'ne555',
      category: 'ic',
      params: { vNom: 5, iSupply: 0.005 },
      estimated: false,
      label: '555 精密定时器',
    };
  }

  // 2c. Relays & Buzzers
  if (text.includes('relay') || text.includes('继电器')) {
    return {
      simType: 'relay',
      category: 'electromechanical',
      params: { coilResistance: 120, vPullIn: 3.5 },
      estimated: true,
      label: '电磁继电器',
    };
  }
  if (text.includes('buzzer') || text.includes('蜂鸣器')) {
    return {
      simType: 'buzzer',
      category: 'electromechanical',
      params: { resistance: 32 },
      estimated: true,
      label: '蜂鸣器',
    };
  }

  // 3. MCUs / Wireless Modules / Digital & Power ICs (check BEFORE diodes so "Cortex-M7" never matches diode!)
  if (
    /\b(microcontroller|microcontrollers|mcu|mpu|soc|stm32\w*|gd32\w*|esp32\w*|esp8266\w*|nrf52\w*|ch32\w*|ch58\w*|atmega\w*|rp2040|ch340\w*|cp2102\w*|ft232\w*|ne555\w*|tp4056\w*)\b/i.test(text) ||
    text.includes('wifi module') ||
    text.includes('bluetooth') ||
    text.includes('usb converter') ||
    text.includes('charging ic') ||
    text.includes('555 timer') ||
    text.includes('optocoupler') ||
    text.includes('transceiver') ||
    text.includes('eeprom') ||
    text.includes('单片机')
  ) {
    let label = '功能芯片 IC';
    if (/stm32|gd32|ch32|ch58|atmega|rp2040|microcontroller|mcu/i.test(text)) label = '单片机 MCU';
    else if (/esp32|esp8266|wifi module/i.test(text)) label = 'WiFi/蓝牙模组';
    else if (/nrf52|bluetooth/i.test(text)) label = '蓝牙芯片';
    else if (/ch340|cp2102|ft232|usb converter/i.test(text)) label = 'USB转串口';
    else if (/tp4056|charging ic/i.test(text)) label = '充电管理 IC';
    else if (/ne555|555 timer/i.test(text)) label = '555 定时器';
    else if (/optocoupler/i.test(text)) label = '光耦器件';
    return {
      simType: 'ic_generic',
      category: 'mcu',
      params: inferIcSupply(text),
      estimated: true,
      label,
    };
  }

  // 4. Resistors & potentiometers
  if (text.includes('potentiometer') || text.includes('电位器') || text.includes('variable resistor') || text.includes('trimmer')) {
    const r = parseEngineeringValue(`${desc} ${mpn}`, 'resistance') ?? 10000;
    return {
      simType: 'potentiometer',
      category: 'electromechanical',
      params: { resistance: Math.max(10, r), wiper: 0.5 },
      estimated: false,
      label: `电位器 ${formatEngineering(r, 'Ω')}`,
    };
  }
  if (text.includes('resistor') || text.includes('电阻')) {
    const r = parseEngineeringValue(`${desc} ${mpn}`, 'resistance');
    return {
      simType: 'resistor',
      category: 'passive',
      params: { resistance: r && r > 0 ? r : 10000 },
      estimated: !r,
      label: `电阻 ${formatEngineering(r ?? 10000, 'Ω')}`,
    };
  }

  // 5. Capacitors
  if (text.includes('capacitor') || text.includes('电容') || text.includes('mlcc')) {
    const c = parseEngineeringValue(`${desc} ${mpn}`, 'capacitance');
    const isPolarized =
      text.includes('electrolytic') ||
      text.includes('tantalum') ||
      text.includes('电解') ||
      text.includes('钽电容');
    return {
      simType: 'capacitor',
      category: 'passive',
      params: { capacitance: c && c > 0 ? c : 1e-7, ...(isPolarized ? { polarized: true } : {}) },
      estimated: !c,
      label: `${isPolarized ? '电解/钽电容' : '电容'} ${formatEngineering(c ?? 1e-7, 'F')}`,
    };
  }

  // 6. Inductors
  if (text.includes('inductor') || text.includes('电感') || text.includes('ferrite bead')) {
    const l = parseEngineeringValue(`${desc} ${mpn}`, 'inductance');
    return {
      simType: 'inductor',
      category: 'passive',
      params: { inductance: l && l > 0 ? l : 10e-6, dcr: 0.15 },
      estimated: !l,
      label: `电感 ${formatEngineering(l ?? 10e-6, 'H')}`,
    };
  }

  // 7. LEDs
  if (text.includes('light emitting diode') || /\bled\b/.test(text) || text.includes('发光二极管')) {
    let ledColor = '#ef4444';
    let vf = 1.95;
    if (text.includes('green') || text.includes('绿')) {
      ledColor = '#22c55e';
      vf = 2.8;
    } else if (text.includes('blue') || text.includes('蓝')) {
      ledColor = '#3b82f6';
      vf = 2.9;
    } else if (text.includes('white') || text.includes('白')) {
      ledColor = '#f8fafc';
      vf = 2.9;
    } else if (text.includes('yellow') || text.includes('amber') || text.includes('黄')) {
      ledColor = '#facc15';
      vf = 2.0;
    }
    return {
      simType: 'led',
      category: 'diode',
      params: { vf, ledColor, is: 1e-19, n: 1.8 },
      estimated: false,
      label: '发光二极管 LED',
    };
  }

  // 8. Zener diodes
  if (
    text.includes('zener') ||
    text.includes('稳压二极管') ||
    text.includes('齐纳') ||
    /\b(bzt52|mmbz|1n47\d+|bzx\d+)\b/i.test(text)
  ) {
    const vz = parseEngineeringValue(`${desc} ${mpn}`, 'voltage') ?? 5.1;
    return {
      simType: 'zener',
      category: 'diode',
      params: { vz, vf: 0.72, is: 1e-12, n: 1.1 },
      estimated: false,
      label: `齐纳二极管 ${vz}V`,
    };
  }

  // 9. General diodes / Schottky / Rectifiers (NO bare "m7" so Cortex-M7 never matches diode!)
  if (
    text.includes('diode') ||
    text.includes('schottky') ||
    text.includes('rectifier') ||
    text.includes('二极管') ||
    /\b(1n400\d|1n4148|1n58\d+|ss14|ss24|ss34|bat54|us1m)/i.test(text)
  ) {
    const isSchottky =
      text.includes('schottky') ||
      text.includes('ss14') ||
      text.includes('ss24') ||
      text.includes('ss34') ||
      text.includes('1n58') ||
      text.includes('bat54') ||
      text.includes('肖特基');
    return {
      simType: 'diode',
      category: 'diode',
      params: { vf: isSchottky ? 0.35 : 0.68, is: isSchottky ? 1.2e-6 : 2.5e-9, n: isSchottky ? 1.05 : 1.75 },
      estimated: false,
      label: isSchottky ? '肖特基二极管' : '开关/整流二极管',
    };
  }

  // 10. MOSFETs
  if (
    text.includes('mosfet') ||
    text.includes('场效应') ||
    /\b(ao34\d+|2n7002|si230\d|irf\w+|irl\w+|bss138|bss84)/i.test(text)
  ) {
    const isP =
      text.includes('p-channel') ||
      text.includes('p channel') ||
      text.includes('pmos') ||
      text.includes('ao3401') ||
      text.includes('si2301') ||
      text.includes('bss84') ||
      text.includes('p沟道');
    return {
      simType: isP ? 'pmos' : 'nmos',
      category: 'transistor',
      params: isP
        ? { vth: 1.0, kp: 2.5, rdsOn: 0.085 }
        : { vth: text.includes('2n7002') ? 1.9 : 1.1, kp: text.includes('2n7002') ? 0.35 : 4.0, rdsOn: text.includes('2n7002') ? 2.5 : 0.03 },
      estimated: true,
      label: isP ? 'P-MOS 场效应管' : 'N-MOS 场效应管',
    };
  }

  // 11. BJTs
  if (
    text.includes('bipolar') ||
    text.includes('bjt') ||
    text.includes('transistor') ||
    text.includes('三极管') ||
    /\b(s8050|s8550|ss8050|ss8550|mmbt\d+|2n2222|2n3904|2n3906|bc847|bc857|s9012|s9013|s9014)/i.test(text)
  ) {
    const isPnp =
      text.includes('pnp') ||
      text.includes('s8550') ||
      text.includes('ss8550') ||
      text.includes('2n3906') ||
      text.includes('mmbt3906') ||
      text.includes('bc857') ||
      text.includes('s9012');
    return {
      simType: isPnp ? 'pnp' : 'npn',
      category: 'transistor',
      params: { beta: 160, is: 1e-14 },
      estimated: true,
      label: isPnp ? 'PNP 三极管' : 'NPN 三极管',
    };
  }

  // 12. Switches & Pushbuttons
  if (text.includes('tactile') || text.includes('pushbutton') || text.includes('push button') || text.includes('轻触') || text.includes('按键')) {
    return {
      simType: 'pushbutton',
      category: 'electromechanical',
      params: { closed: false },
      estimated: false,
      label: '轻触按键',
    };
  }
  if (text.includes('switch') || text.includes('开关')) {
    return {
      simType: 'switch',
      category: 'electromechanical',
      params: { closed: true },
      estimated: false,
      label: '拨动开关',
    };
  }

  return null;
}

export function normalizeJlcRecord(raw: RawJlcItem, allowFallback = false): LcscPart | null {
  const lcscCode = normalizeLcscCode(raw.lcsc ?? raw.productCode);
  if (!lcscCode) return null;

  const mpn = String(raw.mfr ?? raw.mpn ?? raw.productModel ?? lcscCode).trim();
  const sub = String(raw.subcategory ?? raw.subcategory_name ?? raw.catalogName ?? raw.category ?? '').trim();
  const desc = String(raw.description ?? raw.productIntroEn ?? raw.productNameEn ?? mpn).trim();
  const pkg = String(raw.package ?? raw.encapStandard ?? 'SMD').trim();
  const manufacturer = String(raw.manufacturer ?? raw.brandNameEn ?? 'LCSC').trim();
  const stock = Number(raw.stock ?? raw.stockNumber ?? 0) || 0;
  const priceCny = extractPriceCny(raw);
  const datasheetUrl = raw.datasheet ?? raw.pdfUrl;

  const classified = classifyPart(sub, desc, mpn);
  if (!classified) {
    if (!allowFallback) return null;
    return {
      lcscCode,
      mpn,
      name: `${mpn} (${sub || '立创器件'})`,
      manufacturer,
      package: pkg,
      subcategory: sub || '通用器件/IC',
      category: 'mcu',
      description: desc,
      priceCny,
      stock,
      maxPowerW: inferMaxPowerW(pkg, desc),
      simType: 'ic_generic',
      defaultParams: inferIcSupply(`${sub} ${desc} ${mpn}`),
      datasheetUrl,
      lcscUrl: `https://so.szlcsc.com/global.html?k=${lcscCode}`,
      source: 'live',
      estimated: true,
    };
  }

  return {
    lcscCode,
    mpn,
    name: `${classified.label} ${mpn}`,
    manufacturer,
    package: pkg,
    subcategory: sub || classified.label,
    category: classified.category,
    description: desc,
    priceCny,
    stock,
    maxPowerW: inferMaxPowerW(pkg, desc),
    simType: classified.simType,
    defaultParams: classified.params,
    datasheetUrl,
    lcscUrl: `https://so.szlcsc.com/global.html?k=${lcscCode}`,
    source: 'live',
    estimated: classified.estimated,
  };
}
