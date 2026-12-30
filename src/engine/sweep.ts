import type { CircuitComponent, CircuitDocument, ComponentParams } from '../types/circuit';
import { formatEngineering } from '../lcsc/parser';
import { solveAC, solveTransient } from './solver';

export type SweepParamKey =
  | 'resistance'
  | 'capacitance'
  | 'inductance'
  | 'voltage'
  | 'amplitude'
  | 'frequency'
  | 'wiper';

export interface SweepableParamInfo {
  key: SweepParamKey;
  label: string;
  unit: string;
  currentValue: number;
  presets: number[];
}

export interface SweepCurve {
  label: string;
  value: number;
  color: string;
  xs: number[];
  ys: number[];
  cutoffHz?: number;
  lowFreqGainDb?: number;
  vpp?: number;
  max?: number;
}

export interface SweepResult {
  ok: boolean;
  error?: string;
  analysis: 'ac' | 'tran';
  probeName: string;
  xLabel: string;
  yLabel: string;
  curves: SweepCurve[];
  envelope?: {
    xs: number[];
    minYs: number[];
    maxYs: number[];
  };
}

const SWEEP_COLORS = ['#38bdf8', '#22c55e', '#f59e0b', '#fb7185', '#a855f7'];

function cloneDoc(doc: CircuitDocument): CircuitDocument {
  return {
    ...doc,
    simConfig: { ...doc.simConfig },
    components: doc.components.map((c) => ({
      ...c,
      params: { ...c.params },
      labelOffset: c.labelOffset ? { ...c.labelOffset } : undefined,
    })),
    wires: doc.wires.map((w) => ({
      ...w,
      points: w.points.map((p) => ({ ...p })),
    })),
  };
}

export function getSweepableParams(comp: CircuitComponent): SweepableParamInfo[] {
  const p = comp.params;
  switch (comp.type) {
    case 'resistor': {
      const base = p.resistance ?? 1000;
      return [
        {
          key: 'resistance',
          label: '阻值',
          unit: 'Ω',
          currentValue: base,
          presets: [base * 0.25, base * 0.5, base, base * 2, base * 4].map((v) =>
            Number(v.toPrecision(3)),
          ),
        },
      ];
    }
    case 'capacitor': {
      const base = p.capacitance ?? 1e-7;
      return [
        {
          key: 'capacitance',
          label: '容值',
          unit: 'F',
          currentValue: base,
          presets: [base * 0.1, base * 0.47, base, base * 2.2, base * 10].map((v) =>
            Number(v.toPrecision(3)),
          ),
        },
      ];
    }
    case 'inductor': {
      const base = p.inductance ?? 1e-4;
      return [
        {
          key: 'inductance',
          label: '感值',
          unit: 'H',
          currentValue: base,
          presets: [base * 0.22, base * 0.47, base, base * 2.2, base * 4.7].map((v) =>
            Number(v.toPrecision(3)),
          ),
        },
      ];
    }
    case 'potentiometer': {
      const baseR = p.resistance ?? 10000;
      const baseW = p.wiper ?? 0.5;
      return [
        {
          key: 'wiper',
          label: '滑臂比例',
          unit: '',
          currentValue: baseW,
          presets: [0.15, 0.3, 0.5, 0.7, 0.85],
        },
        {
          key: 'resistance',
          label: '总阻值',
          unit: 'Ω',
          currentValue: baseR,
          presets: [baseR * 0.5, baseR, baseR * 2],
        },
      ];
    }
    case 'vdc': {
      const base = p.voltage ?? 5;
      return [
        {
          key: 'voltage',
          label: '直流电压',
          unit: 'V',
          currentValue: base,
          presets: [base * 0.6, base * 0.8, base, base * 1.2, base * 1.4].map((v) =>
            Number(v.toFixed(2)),
          ),
        },
      ];
    }
    case 'vac': {
      const f = p.frequency ?? 1000;
      const amp = p.amplitude ?? 2.5;
      return [
        {
          key: 'frequency',
          label: '信号频率',
          unit: 'Hz',
          currentValue: f,
          presets: [f * 0.2, f * 0.5, f, f * 2, f * 5].map((v) => Math.max(1, Math.round(v))),
        },
        {
          key: 'amplitude',
          label: '峰值幅度',
          unit: 'V',
          currentValue: amp,
          presets: [amp * 0.4, amp * 0.7, amp, amp * 1.5, amp * 2].map((v) =>
            Number(v.toFixed(2)),
          ),
        },
      ];
    }
    default:
      return [];
  }
}

export function runParameterSweep(
  doc: CircuitDocument,
  options: {
    compId: string;
    paramKey: SweepParamKey;
    values: number[];
    analysis: 'ac' | 'tran';
    targetProbeName?: string;
  },
): SweepResult {
  const { compId, paramKey, values, analysis, targetProbeName } = options;
  const cleanVals = values.filter((v) => Number.isFinite(v) && v > 0);
  if (cleanVals.length === 0) {
    return {
      ok: false,
      error: '请提供至少一个有效的扫描参数值',
      analysis,
      probeName: targetProbeName || 'Vout',
      xLabel: analysis === 'ac' ? 'Hz' : 's',
      yLabel: analysis === 'ac' ? 'dB' : 'V',
      curves: [],
    };
  }

  const curves: SweepCurve[] = [];
  let chosenProbe = targetProbeName || '';

  const unitMap: Record<SweepParamKey, string> = {
    resistance: 'Ω',
    capacitance: 'F',
    inductance: 'H',
    voltage: 'V',
    amplitude: 'V',
    frequency: 'Hz',
    wiper: '',
  };
  const unit = unitMap[paramKey];

  for (let i = 0; i < cleanVals.length; i++) {
    const val = cleanVals[i];
    const cloned = cloneDoc(doc);
    const target = cloned.components.find((c) => c.id === compId);
    if (!target) {
      return {
        ok: false,
        error: '未找到选定的扫描元器件',
        analysis,
        probeName: chosenProbe || 'Vout',
        xLabel: analysis === 'ac' ? 'Hz' : 's',
        yLabel: analysis === 'ac' ? 'dB' : 'V',
        curves: [],
      };
    }
    target.params = {
      ...target.params,
      [paramKey]: val,
    } as ComponentParams;

    const label = unit ? formatEngineering(val, unit, 3) : `${Math.round(val * 100)}%`;
    const color = SWEEP_COLORS[i % SWEEP_COLORS.length];

    if (analysis === 'ac') {
      const ac = solveAC(cloned);
      if (!ac.ok || ac.traces.length === 0) continue;
      const tr =
        ac.traces.find((t) => t.name === chosenProbe) ??
        ac.traces.find((t) => t.name.toLowerCase() === 'vout') ??
        ac.traces[ac.traces.length - 1];
      chosenProbe = tr.name;
      curves.push({
        label,
        value: val,
        color,
        xs: ac.frequencies,
        ys: tr.magDb,
        cutoffHz: tr.cutoffHz,
        lowFreqGainDb: tr.lowFreqGainDb,
      });
    } else {
      const tran = solveTransient(cloned, { maxPoints: 260 });
      if (!tran.ok || tran.traces.length === 0) continue;
      const tr =
        tran.traces.find((t) => t.name === chosenProbe) ??
        tran.traces.find((t) => t.name.toLowerCase() === 'vout') ??
        tran.traces[tran.traces.length - 1];
      chosenProbe = tr.name;
      curves.push({
        label,
        value: val,
        color,
        xs: tran.times,
        ys: tr.values,
        vpp: tr.stats.vpp,
        max: tr.stats.max,
      });
    }
  }

  if (curves.length === 0) {
    return {
      ok: false,
      error: '参数扫描求解失败，请检查电路连接与探针设置',
      analysis,
      probeName: chosenProbe || 'Vout',
      xLabel: analysis === 'ac' ? 'Hz' : 's',
      yLabel: analysis === 'ac' ? 'dB' : 'V',
      curves: [],
    };
  }

  return {
    ok: true,
    analysis,
    probeName: chosenProbe,
    xLabel: analysis === 'ac' ? 'Hz' : 's',
    yLabel: analysis === 'ac' ? 'dB' : 'V',
    curves,
  };
}

export function runToleranceAnalysis(
  doc: CircuitDocument,
  options: {
    compId: string;
    paramKey: SweepParamKey;
    tolerancePct: number;
    analysis: 'ac' | 'tran';
    targetProbeName?: string;
  },
): SweepResult {
  const comp = doc.components.find((c) => c.id === options.compId);
  if (!comp) {
    return {
      ok: false,
      error: '未找到选定元器件',
      analysis: options.analysis,
      probeName: options.targetProbeName || 'Vout',
      xLabel: options.analysis === 'ac' ? 'Hz' : 's',
      yLabel: options.analysis === 'ac' ? 'dB' : 'V',
      curves: [],
    };
  }

  const base = Number((comp.params as Record<string, unknown>)[options.paramKey]);
  if (!Number.isFinite(base) || base <= 0) {
    return {
      ok: false,
      error: '该参数当前数值不支持容差扫描',
      analysis: options.analysis,
      probeName: options.targetProbeName || 'Vout',
      xLabel: options.analysis === 'ac' ? 'Hz' : 's',
      yLabel: options.analysis === 'ac' ? 'dB' : 'V',
      curves: [],
    };
  }

  const t = Math.max(0.1, Math.min(50, options.tolerancePct)) / 100;
  const factors = [1 - t, 1 - 0.5 * t, 1, 1 + 0.5 * t, 1 + t];
  const values = factors.map((f) => base * f);

  const sweep = runParameterSweep(doc, {
    compId: options.compId,
    paramKey: options.paramKey,
    values,
    analysis: options.analysis,
    targetProbeName: options.targetProbeName,
  });

  if (!sweep.ok || sweep.curves.length < 2) return sweep;

  const cornerLabels = [
    `-${options.tolerancePct}%`,
    `-${(options.tolerancePct * 0.5).toFixed(1)}%`,
    '标称',
    `+${(options.tolerancePct * 0.5).toFixed(1)}%`,
    `+${options.tolerancePct}%`,
  ];
  sweep.curves.forEach((c, idx) => {
    if (cornerLabels[idx]) c.label = `${cornerLabels[idx]} (${c.label})`;
  });

  // Compute min/max envelope across corners
  const xs = sweep.curves[0].xs;
  const minYs = new Array<number>(xs.length).fill(Infinity);
  const maxYs = new Array<number>(xs.length).fill(-Infinity);
  for (const c of sweep.curves) {
    const n = Math.min(xs.length, c.ys.length);
    for (let i = 0; i < n; i++) {
      if (c.ys[i] < minYs[i]) minYs[i] = c.ys[i];
      if (c.ys[i] > maxYs[i]) maxYs[i] = c.ys[i];
    }
  }
  sweep.envelope = { xs, minYs, maxYs };
  return sweep;
}
