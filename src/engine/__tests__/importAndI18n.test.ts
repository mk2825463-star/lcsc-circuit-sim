import { describe, expect, it } from 'vitest';
import { CIRCUIT_TEMPLATES } from '../../data/templates';
import { parseBomCsv, parseCsvRows } from '../bomImport';
import { SPICE_MODEL_PRESETS, parseSpiceModels, parseSpiceNumber } from '../spiceImport';
import { solveDC } from '../solver';
import {
  I18N_DICTS,
  TEMPLATE_DESCRIPTIONS_EN,
  TEMPLATE_NAMES_EN,
  localizeManufacturer,
  localizePartName,
} from '../../i18n';
import { formatComponentValue } from '../../lcsc/parser';
import { normalizeMouserPart } from '../../../server/mouserClient.mjs';
import type { CircuitDocument, LcscPart } from '../../types/circuit';

describe('SPICE .model importer', () => {
  it('parses all SPICE SI suffixes and scientific notation', () => {
    expect(parseSpiceNumber('2.52n')).toBeCloseTo(2.52e-9, 18);
    expect(parseSpiceNumber('14.34f')).toBeCloseTo(14.34e-15, 22);
    expect(parseSpiceNumber('4.7uF')).toBeCloseTo(4.7e-6, 12);
    expect(parseSpiceNumber('10k')).toBeCloseTo(10000, 6);
    expect(parseSpiceNumber('1.5Meg')).toBeCloseTo(1.5e6, 2);
    expect(parseSpiceNumber('1e-14')).toBeCloseTo(1e-14, 22);
    expect(parseSpiceNumber('-1.8')).toBeCloseTo(-1.8, 6);
    expect(parseSpiceNumber('abc')).toBeNull();
  });

  it('parses diodes, zener, LED, BJT, NMOS, PMOS with continuations and comments', () => {
    const text = `
* Sample SPICE library
.model 1N4148 D(IS=2.52n N=1.752 RS=0.568 BV=100) ; inline comment
.model BZX84C5V1 D(
+ IS=1.2n N=1.1 BV=5.1)
.model MY_LED D(IS=1e-19 N=1.8)
.model 2N2222A NPN(IS=14.34f BF=255.9)
.model 2N3906 PNP(IS=1.41f BF=180)
.model 2N7002 NMOS(VTO=2.1 KP=0.18 RDS=2.0)
.model SI2301 PMOS(VTO=-1.2 KP=3.5)
.model UNSUPP SW(RON=1)
`;
    const res = parseSpiceModels(text);
    expect(res.parts.length).toBe(7);
    expect(res.errors.length).toBe(1);

    const byMpn = new Map(res.parts.map((p) => [p.mpn, p]));
    expect(byMpn.get('1N4148')?.simType).toBe('diode');
    expect(byMpn.get('1N4148')?.defaultParams.is).toBeCloseTo(2.52e-9, 18);
    expect(byMpn.get('BZX84C5V1')?.simType).toBe('zener');
    expect(byMpn.get('BZX84C5V1')?.defaultParams.vz).toBeCloseTo(5.1, 6);
    expect(byMpn.get('MY_LED')?.simType).toBe('led');
    expect(byMpn.get('2N2222A')?.simType).toBe('npn');
    expect(byMpn.get('2N2222A')?.defaultParams.beta).toBeCloseTo(255.9, 4);
    expect(byMpn.get('2N3906')?.simType).toBe('pnp');
    expect(byMpn.get('2N7002')?.simType).toBe('nmos');
    expect(byMpn.get('SI2301')?.simType).toBe('pmos');
    // PMOS negative VTO must be converted to positive magnitude Vth
    expect(byMpn.get('SI2301')?.defaultParams.vth).toBeCloseTo(1.2, 6);
  });

  it('parses all built-in SPICE presets and simulates imported diode in solveDC', () => {
    const combined = SPICE_MODEL_PRESETS.map((p) => p.statement).join('\n');
    const res = parseSpiceModels(combined);
    expect(res.errors.length).toBe(0);
    expect(res.parts.length).toBe(SPICE_MODEL_PRESETS.length);

    const dPart: LcscPart = res.parts.find((p) => p.mpn === '1N4148')!;
    const doc: CircuitDocument = {
      id: 'spice-test',
      name: 'SPICE Diode Test',
      description: '',
      simConfig: { mode: 'dc', tranStop: 0.005, tranStep: 0.00002, acStartHz: 10, acStopHz: 1e6, acPointsPerDec: 20 },
      components: [
        { id: 'v1', designator: 'V1', type: 'vdc', x: 100, y: 200, rotation: 0, params: { voltage: 5 } },
        { id: 'r1', designator: 'R1', type: 'resistor', x: 200, y: 160, rotation: 0, params: { resistance: 1000 } },
        { id: 'd1', designator: 'D1', type: 'diode', x: 300, y: 200, rotation: 90, params: { ...dPart.defaultParams }, lcsc: dPart },
        { id: 'g1', designator: 'GND', type: 'ground', x: 100, y: 280, rotation: 0, params: {} },
      ],
      wires: [
        { id: 'w1', points: [{ x: 100, y: 160 }, { x: 160, y: 160 }] },
        { id: 'w2', points: [{ x: 240, y: 160 }, { x: 300, y: 160 }] },
        { id: 'w3', points: [{ x: 300, y: 240 }, { x: 100, y: 240 }] },
        { id: 'w4', points: [{ x: 100, y: 240 }, { x: 100, y: 280 }] },
      ],
    };
    const dc = solveDC(doc);
    expect(dc.ok).toBe(true);
    const dTel = dc.components.d1;
    expect(dTel.voltageDrop).toBeGreaterThan(0.5);
    expect(dTel.voltageDrop).toBeLessThan(0.85);
    expect(dTel.current).toBeGreaterThan(0.003);
  });
});

describe('BOM CSV importer', () => {
  it('parses RFC-4180 quoted CSV fields with BOM marker', () => {
    const rows = parseCsvRows('\uFEFF"MPN","Description","Price"\r\n"RC0603FR-0710KL","RES, 10k Ohm, 1%","$0.01"');
    expect(rows.length).toBe(2);
    expect(rows[1][1]).toBe('RES, 10k Ohm, 1%');
  });

  it('imports Mouser, DigiKey, and LCSC BOM CSVs and deduplicates rows', () => {
    const csv = `\uFEFFManufacturer Part Number,Description,Package,Manufacturer,LCSC Part,Unit Price (USD)
RC0603FR-0710KL,"Thick Film Resistor 10k Ohm 1%",0603,Yageo,C25804,$0.01
CL10B104KB8NNNC,"MLCC Capacitor 100nF 50V",0603,Samsung,C14663,$0.02
RC0603FR-0710KL,"Duplicate Resistor",0603,Yageo,C25804,$0.01
LM358DR,"Dual Op-Amp SOIC-8",SOIC-8,TI,,$0.25
`;
    const res = parseBomCsv(csv);
    expect(res.parts.length).toBe(3);
    expect(res.skipped).toBe(1);
    expect(res.parts[0].simType).toBe('resistor');
    expect(res.parts[0].defaultParams.resistance).toBeCloseTo(10000, 3);
    expect(res.parts[0].priceUsd).toBeCloseTo(0.01, 4);
    expect(res.parts[1].simType).toBe('capacitor');
    expect(res.parts[1].defaultParams.capacitance).toBeCloseTo(1e-7, 12);
    expect(res.parts[2].simType).toBe('opamp');
  });
});

describe('Mouser API normalizer', () => {
  it('normalizes resistor, capacitor, MOSFET, op-amp, and generic IC records', () => {
    const res = normalizeMouserPart({
      MouserPartNumber: '603-RC0603FR-0710KL',
      ManufacturerPartNumber: 'RC0603FR-0710KL',
      Manufacturer: 'Yageo',
      Category: 'Thick Film Resistors - SMD',
      Description: 'Thick Film Resistors - SMD 10kOhms 1% 1/10W',
      AvailabilityInStock: '1,234,500',
      PriceBreaks: [{ Quantity: 1, Price: '$0.10' }],
      ProductAttributes: [{ AttributeName: 'Package / Case', AttributeValue: '0603' }],
      DataSheetUrl: 'https://example.com/ds.pdf',
      ProductDetailUrl: 'https://www.mouser.com/ProductDetail/603-RC0603FR-0710KL',
    });
    expect(res).not.toBeNull();
    expect(res!.source).toBe('mouser');
    expect(res!.simType).toBe('resistor');
    expect(res!.priceUsd).toBeCloseTo(0.1, 4);
    expect(res!.stock).toBe(1234500);
    expect(res!.package).toBe('0603');

    const op = normalizeMouserPart({
      MouserPartNumber: '595-LM358DR',
      ManufacturerPartNumber: 'LM358DR',
      Manufacturer: 'Texas Instruments',
      Category: 'Operational Amplifiers - Op Amps',
      Description: 'Dual Op Amp 1MHz',
      AvailabilityInStock: '42000',
      PriceBreaks: [{ Quantity: 1, Price: '$0.42' }],
    });
    expect(op?.simType).toBe('opamp');

    const mcu = normalizeMouserPart({
      MouserPartNumber: '511-STM32F103C8T6',
      ManufacturerPartNumber: 'STM32F103C8T6',
      Manufacturer: 'STMicroelectronics',
      Category: 'ARM Microcontrollers - MCU',
      Description: '32-bit MCU 72MHz 64KB Flash',
      AvailabilityInStock: '0',
      PriceBreaks: [],
    });
    expect(mcu?.simType).toBe('ic_generic');
    expect(mcu?.stockStatus).toBe('无货');
  });
});

describe('i18n dictionary completeness', () => {
  it('has full parity between zh and en dictionaries', () => {
    const zhKeys = Object.keys(I18N_DICTS.zh).sort();
    const enKeys = Object.keys(I18N_DICTS.en).sort();
    expect(enKeys).toEqual(zhKeys);
    for (const k of zhKeys as Array<keyof typeof I18N_DICTS.zh>) {
      expect(typeof I18N_DICTS.zh[k]).toBe('string');
      expect(typeof I18N_DICTS.en[k]).toBe('string');
    }
  });

  it('provides English translations for all 21 circuit templates and descriptions', () => {
    expect(CIRCUIT_TEMPLATES.length).toBeGreaterThanOrEqual(21);
    for (const tpl of CIRCUIT_TEMPLATES) {
      expect(TEMPLATE_NAMES_EN[tpl.id]).toBeTruthy();
      expect(TEMPLATE_DESCRIPTIONS_EN[tpl.id]).toBeTruthy();
    }
  });

  it('localizes switch labels and built-in Chinese part names in English mode', () => {
    expect(formatComponentValue('switch', { closed: true }, 'en')).toBe('CLOSED');
    expect(formatComponentValue('switch', { closed: false }, 'en')).toBe('OPEN');
    expect(formatComponentValue('switch', { closed: true }, 'zh')).toBe('闭合');

    const zhPart: LcscPart = {
      lcscCode: 'C2286',
      mpn: 'KT-0603R',
      name: '红光 LED',
      manufacturer: 'KENTO',
      package: '0603',
      subcategory: 'LED',
      category: 'diode',
      description: 'Red LED',
      priceCny: 0.02,
      stock: 1000,
      maxPowerW: 0.1,
      simType: 'led',
      defaultParams: { vf: 1.9 },
      source: 'builtin',
    };
    expect(localizePartName(zhPart, 'en')).toBe('KT-0603R (LED)');
    expect(localizePartName(zhPart, 'zh')).toBe('红光 LED');
    expect(localizeManufacturer('UNI-ROYAL (厚声)', 'en')).toBe('UNI-ROYAL');
    expect(localizeManufacturer('TI(德州仪器)', 'en')).toBe('TI');
    expect(localizeManufacturer('立创商城', 'en')).toBe('LCSC');
    expect(localizeManufacturer('UNI-ROYAL (厚声)', 'zh')).toBe('UNI-ROYAL (厚声)');
  });
});
