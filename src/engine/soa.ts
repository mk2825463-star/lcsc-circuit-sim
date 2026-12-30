import type { CircuitComponent, SoaAssessment } from '../types/circuit';

const VIRTUAL_TYPES = new Set([
  'vdc',
  'vac',
  'idc',
  'battery',
  'piezo',
  'ground',
  'probe',
  'net_label',
  'current_probe',
  'voltmeter',
]);

const PACKAGE_VOLTAGE_DEFAULTS: Array<[string, number]> = [
  ['0201', 25],
  ['0402', 50],
  ['0603', 50],
  ['0805', 150],
  ['1206', 200],
  ['1210', 200],
  ['2010', 200],
  ['2512', 200],
  ['SOT-23', 30],
  ['SOT-89', 40],
  ['SOT-223', 18],
  ['SOD-323', 40],
  ['SOD-123', 40],
  ['SOIC-8', 36],
  ['SOP-8', 36],
  ['LQFP', 5],
  ['QFN', 5],
  ['TO-92', 40],
  ['TO-252', 60],
  ['TO-220', 100],
  ['DIP-6', 30],
];

const PACKAGE_CURRENT_DEFAULTS: Array<[string, number]> = [
  ['0201', 0.5],
  ['0402', 1.0],
  ['0603', 1.0],
  ['0805', 2.0],
  ['1206', 2.0],
  ['SOT-23', 0.8],
  ['SOT-223', 1.0],
  ['SOD-323', 1.0],
  ['SOD-123', 1.0],
  ['TO-92', 0.8],
  ['TO-252', 10.0],
  ['TO-220', 15.0],
  ['DIP-6', 3.0],
];

const NEXT_SMD_PKG: Record<string, string> = {
  '0201': '0402',
  '0402': '0603',
  '0603': '0805',
  '0805': '1206',
  '1206': '2010/2512',
  'SOT-23': 'SOT-223 / TO-252',
};

function parseMaxVoltage(comp: CircuitComponent): number {
  if (comp.params.maxVoltageV && comp.params.maxVoltageV > 0) {
    return comp.params.maxVoltageV;
  }
  const desc = `${comp.lcsc?.description ?? ''} ${comp.lcsc?.name ?? ''}`;
  if (comp.type === 'capacitor') {
    const m = desc.match(/\b(\d+(?:\.\d+)?)\s*V\b/i);
    if (m) return Math.max(4, parseFloat(m[1]));
    return 25;
  }
  if (comp.type === 'ldo') return 15;
  if (comp.type === 'dcdc') {
    const rangeM = desc.match(/~\s*(\d+(?:\.\d+)?)\s*V/i);
    if (rangeM) return Math.max(6, parseFloat(rangeM[1]));
    return 30;
  }
  if (comp.type === 'ne555') return 16;
  if (comp.type === 'ic_generic') return (comp.params.vNom ?? 3.3) * 1.25;
  if (comp.type === 'logic_not' || comp.type === 'logic_buf' || comp.type === 'logic_gate') {
    return Math.max(6, (comp.params.vHigh ?? 5) * 1.2);
  }
  if (comp.type === 'opamp') return 32;
  if (comp.type === 'zener') return Math.max(6, (comp.params.vz ?? 5.1) * 1.5);
  if (comp.type === 'led') return 6;
  if (comp.type === 'relay') return 30;
  if (comp.type === 'buzzer') return 12;

  const m = desc.match(/\b(\d+(?:\.\d+)?)\s*V(?:DC|AC)?\b/i);
  if (m) {
    const parsed = parseFloat(m[1]);
    if (parsed >= 3 && parsed <= 1000) return parsed;
  }
  const pkg = (comp.lcsc?.package ?? '').toUpperCase();
  for (const [k, v] of PACKAGE_VOLTAGE_DEFAULTS) {
    if (pkg.includes(k)) return v;
  }
  return 50;
}

function parseMaxCurrent(comp: CircuitComponent): number {
  if (comp.params.maxCurrentA && comp.params.maxCurrentA > 0) {
    return comp.params.maxCurrentA;
  }
  const desc = `${comp.lcsc?.description ?? ''} ${comp.lcsc?.name ?? ''}`;
  if (comp.type === 'led') return 0.03;
  if (comp.type === 'resistor') {
    const r = Math.max(0.01, comp.params.resistance ?? 1000);
    const pMax = comp.lcsc?.maxPowerW ?? 0.1;
    return Math.sqrt(pMax / r);
  }
  if (comp.type === 'ldo') return 1.0;
  if (comp.type === 'dcdc') {
    const curM = desc.match(/(\d+(?:\.\d+)?)\s*(mA|A)\b/i);
    if (curM) {
      const val = parseFloat(curM[1]);
      return curM[2].toLowerCase() === 'ma' ? val / 1000 : val;
    }
    return 3.0;
  }
  if (comp.type === 'opamp') return 0.05;
  if (comp.type === 'ne555') return 0.2;
  if (comp.type === 'pushbutton') return 0.05;
  if (comp.type === 'buzzer') return 0.18;
  if (comp.type === 'ic_generic') return 0.15;
  if (comp.type === 'capacitor') return 5.0;

  const m = desc.match(/\b(\d+(?:\.\d+)?)\s*(mA|A)\b/i);
  if (m) {
    const val = parseFloat(m[1]);
    const unit = m[2].toLowerCase();
    const amps = unit === 'ma' ? val / 1000 : val;
    if (amps >= 0.005 && amps <= 200) return amps;
  }
  const pkg = (comp.lcsc?.package ?? '').toUpperCase();
  for (const [k, a] of PACKAGE_CURRENT_DEFAULTS) {
    if (pkg.includes(k)) return a;
  }
  return 1.0;
}

export function evaluateComponentSoa(
  comp: CircuitComponent,
  voltageDrop: number,
  current: number,
  power: number,
  maxPowerW: number,
): SoaAssessment {
  if (VIRTUAL_TYPES.has(comp.type) || comp.lcsc?.source === 'virtual') {
    return {
      status: 'safe',
      powerPct: 0,
      voltagePct: 0,
      currentPct: 0,
      worstPct: 0,
      maxVoltageV: 999,
      maxCurrentA: 999,
      recommendation: '虚拟激励/仪表元件',
    };
  }

  const maxVoltageV = parseMaxVoltage(comp);
  const maxCurrentA = parseMaxCurrent(comp);
  const safePower = Math.max(1e-4, maxPowerW);

  if (comp.type === 'capacitor' && comp.params.polarized && voltageDrop < -0.5) {
    return {
      status: 'overload',
      powerPct: 0,
      voltagePct: Math.max(100, Math.round((Math.abs(voltageDrop) / Math.max(0.1, maxVoltageV)) * 100)),
      currentPct: 0,
      worstPct: Math.max(100, Math.round((Math.abs(voltageDrop) / Math.max(0.1, maxVoltageV)) * 100)),
      maxVoltageV,
      maxCurrentA,
      recommendation: `有极性电容反接（${voltageDrop.toFixed(2)}V），存在鼓包/爆浆风险，请调换正负极！`,
    };
  }

  const powerPct = Math.round((Math.abs(power) / safePower) * 100);
  const voltagePct = comp.type === 'resistor'
    ? 0
    : Math.round((Math.abs(voltageDrop) / Math.max(0.1, maxVoltageV)) * 100);
  const currentPct = comp.type === 'capacitor' || comp.type === 'resistor'
    ? 0
    : Math.round((Math.abs(current) / Math.max(0.001, maxCurrentA)) * 100);

  const worstPct = Math.max(powerPct, voltagePct, currentPct);
  const pkg = comp.lcsc?.package || '当前封装';
  const nextPkg = NEXT_SMD_PKG[pkg.toUpperCase()];

  let status: SoaAssessment['status'] = 'safe';
  let recommendation = '工作余量充足';

  if (worstPct > 85 || power > maxPowerW * 1.05) {
    status = 'overload';
    if (powerPct >= voltagePct && powerPct >= currentPct) {
      recommendation = nextPkg
        ? `功耗达 ${powerPct}% (${pkg} 上限 ${maxPowerW}W)，建议升级 ${nextPkg} 封装`
        : `功耗达 ${powerPct}%（超出 ${maxPowerW}W 降额），建议增大功率规格或加散热`;
    } else if (voltagePct >= currentPct) {
      recommendation = `耐压裕量不足 (${voltagePct}% / ${maxVoltageV}V)，建议选用更高耐压型号`;
    } else {
      recommendation = `电流接近上限 (${currentPct}% / ${maxCurrentA.toFixed(2)}A)，建议限流或换大电流器件`;
    }
  } else if (worstPct >= 60) {
    status = 'warning';
    if (powerPct >= voltagePct && powerPct >= currentPct) {
      recommendation = nextPkg
        ? `功耗占 ${pkg} 上限 ${powerPct}%，建议降额并考虑升级 ${nextPkg}`
        : `功耗占额定上限 ${powerPct}%，建议关注温升与散热余量`;
    } else if (voltagePct >= currentPct) {
      recommendation = `电压占额定值 ${voltagePct}% (${maxVoltageV}V)，建议留足 ≥40% 降额`;
    } else {
      recommendation = `电流占额定值 ${currentPct}%，建议留意持续温升`;
    }
  }

  return {
    status,
    powerPct,
    voltagePct,
    currentPct,
    worstPct,
    maxVoltageV,
    maxCurrentA,
    recommendation,
  };
}
