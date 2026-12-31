import type { ComponentParams, ComponentType, LcscCategory, LcscPart } from '../types/circuit';

const SPICE_SUFFIX_MULT: Record<string, number> = {
  f: 1e-15,
  p: 1e-12,
  n: 1e-9,
  u: 1e-6,
  m: 1e-3,
  k: 1e3,
  meg: 1e6,
  g: 1e9,
  t: 1e12,
};

/**
 * Parses standard SPICE numeric literals with optional case-insensitive SI suffixes
 * (e.g. `2.52n`, `10k`, `1.5Meg`, `4.7uF`, `1e-14`).
 */
export function parseSpiceNumber(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  const m = s.match(/^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(meg|f|p|n|u|m|k|g|t)?/i);
  if (!m) return null;
  const base = Number(m[1]);
  if (!Number.isFinite(base)) return null;
  const suffix = (m[2] ?? '').toLowerCase();
  const mult = suffix ? (SPICE_SUFFIX_MULT[suffix] ?? 1) : 1;
  const val = base * mult;
  return Number.isFinite(val) ? val : null;
}

export interface SpiceModelPreset {
  id: string;
  label: string;
  statement: string;
}

export const SPICE_MODEL_PRESETS: SpiceModelPreset[] = [
  {
    id: '1n4148',
    label: '1N4148',
    statement: '.model 1N4148 D(IS=2.52n N=1.752 RS=0.568 BV=100 IBV=100u)',
  },
  {
    id: 'bzx84c5v1',
    label: 'BZX84C5V1',
    statement: '.model BZX84C5V1 D(IS=1.2n N=1.1 BV=5.1 IBV=5m RS=1.5)',
  },
  {
    id: '2n2222a',
    label: '2N2222A',
    statement: '.model 2N2222A NPN(IS=14.34f BF=255.9 VAF=74.03)',
  },
  {
    id: '2n3906',
    label: '2N3906',
    statement: '.model 2N3906 PNP(IS=1.41f BF=180 VAF=18.7)',
  },
  {
    id: '2n7002',
    label: '2N7002',
    statement: '.model 2N7002 NMOS(VTO=2.1 KP=0.18 RDS=2.0)',
  },
  {
    id: 'irf540n',
    label: 'IRF540N',
    statement: '.model IRF540N NMOS(VTO=3.2 KP=8.5 RDS=0.044)',
  },
];

export interface SpiceParseResult {
  parts: LcscPart[];
  errors: string[];
}

function preprocessSpiceLines(text: string): string[] {
  const rawLines = text.split(/\r?\n/);
  const merged: string[] = [];
  for (const raw of rawLines) {
    // Strip inline `;` comments
    const withoutInline = raw.replace(/;.*$/, '').trim();
    if (!withoutInline || withoutInline.startsWith('*')) continue;
    if (withoutInline.startsWith('+') && merged.length > 0) {
      merged[merged.length - 1] += ' ' + withoutInline.slice(1).trim();
    } else {
      merged.push(withoutInline);
    }
  }
  return merged;
}

function parseParamMap(body: string): Record<string, number> {
  const out: Record<string, number> = {};
  const cleaned = body.replace(/^\(|\)$/g, ' ').replace(/,/g, ' ');
  const re = /([A-Za-z_][A-Za-z0-9_]*)\s*=\s*([^\s)]+)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(cleaned)) !== null) {
    const key = match[1].toUpperCase();
    const num = parseSpiceNumber(match[2]);
    if (num !== null) {
      out[key] = num;
    }
  }
  return out;
}

/**
 * Parses standard SPICE `.model <NAME> <TYPE>(...)` declarations into ready-to-simulate
 * LcscPart entries (D / Zener / LED / NPN / PNP / NMOS / PMOS).
 */
export function parseSpiceModels(text: string): SpiceParseResult {
  const lines = preprocessSpiceLines(text);
  const parts: LcscPart[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();

  for (const line of lines) {
    if (!/^\.model\b/i.test(line)) continue;
    const match = line.match(/^\.model\s+(\S+)\s+([A-Za-z]+)\s*(?:\((.*)\)|(.*))$/i);
    if (!match) {
      errors.push(`Invalid .model syntax: ${line.slice(0, 64)}`);
      continue;
    }

    const modelName = match[1].trim();
    const modelType = match[2].toUpperCase();
    const paramText = (match[3] ?? match[4] ?? '').trim();
    const params = parseParamMap(paramText);

    let simType: ComponentType;
    let category: LcscCategory;
    let defaultParams: ComponentParams;
    let subcategory: string;

    if (modelType === 'D') {
      const isVal = params.IS && params.IS > 0 ? params.IS : 2.5e-9;
      const nVal = params.N && params.N > 0 ? params.N : 1.75;
      const hasZenerBv = typeof params.BV === 'number' && Math.abs(params.BV) > 0 && Math.abs(params.BV) <= 30;
      const looksLikeLed = /led/i.test(modelName);
      if (hasZenerBv && !looksLikeLed) {
        simType = 'zener';
        category = 'diode';
        subcategory = 'SPICE Zener';
        defaultParams = {
          vz: Math.abs(params.BV),
          is: params.IS && params.IS > 0 ? params.IS : 1e-12,
          n: params.N && params.N > 0 ? params.N : 1.1,
        };
      } else if (looksLikeLed) {
        simType = 'led';
        category = 'diode';
        subcategory = 'SPICE LED';
        defaultParams = {
          is: params.IS && params.IS > 0 ? params.IS : 1e-19,
          n: params.N && params.N > 0 ? params.N : 1.8,
          vf: 2.0,
          ledColor: '#22c55e',
        };
      } else {
        simType = 'diode';
        category = 'diode';
        subcategory = 'SPICE Diode';
        defaultParams = {
          is: isVal,
          n: nVal,
          vf: params.VJ ?? 0.7,
        };
      }
    } else if (modelType === 'NPN' || modelType === 'PNP') {
      simType = modelType === 'PNP' ? 'pnp' : 'npn';
      category = 'transistor';
      subcategory = `SPICE ${modelType}`;
      defaultParams = {
        beta: params.BF && params.BF > 1 ? params.BF : 150,
        is: params.IS && params.IS > 0 ? params.IS : 1e-14,
      };
    } else if (modelType === 'NMOS' || modelType === 'PMOS') {
      simType = modelType === 'PMOS' ? 'pmos' : 'nmos';
      category = 'transistor';
      subcategory = `SPICE ${modelType}`;
      // Real SPICE PMOS models use negative VTO; solver expects positive magnitude Vth
      const rawVto = typeof params.VTO === 'number' ? Math.abs(params.VTO) : 1.5;
      defaultParams = {
        vth: Math.max(0.1, rawVto),
        kp: params.KP && params.KP > 0 ? params.KP : 2.0,
        ...(params.RDS && params.RDS > 0 ? { rdsOn: params.RDS } : {}),
      };
    } else {
      errors.push(`Unsupported SPICE model type "${modelType}" (${modelName})`);
      continue;
    }

    const code = `SPICE-${modelName.toUpperCase()}`;
    if (seen.has(code)) continue;
    seen.add(code);

    parts.push({
      lcscCode: code,
      mpn: modelName,
      name: `${modelName} (${subcategory})`,
      manufacturer: 'SPICE .model',
      package: 'MODEL',
      subcategory,
      category,
      description: line.length > 160 ? `${line.slice(0, 157)}...` : line,
      priceCny: 0,
      stock: 0,
      maxPowerW: simType === 'nmos' || simType === 'pmos' ? 1.5 : 0.5,
      simType,
      defaultParams,
      source: 'spice_import',
      estimated: false,
    });
  }

  if (parts.length === 0 && errors.length === 0) {
    errors.push('No .model statements found.');
  }

  return { parts, errors };
}
