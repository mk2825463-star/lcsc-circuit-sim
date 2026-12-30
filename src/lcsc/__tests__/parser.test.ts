import { describe, expect, it } from 'vitest';
import {
  extractPriceCny,
  inferMaxPowerW,
  normalizeJlcRecord,
  parseEngineeringValue,
  translateZhQueryToEn,
} from '../parser';

describe('LCSC parser utilities', () => {
  it('translates Chinese EDA keywords and units into ASCII search terms', () => {
    expect(translateZhQueryToEn('10k电阻')).toContain('resistor');
    expect(translateZhQueryToEn('100nF电容')).toContain('capacitor');
    expect(translateZhQueryToEn('肖特基二极管')).toContain('schottky');
    expect(translateZhQueryToEn('运放')).toContain('op amp');
    expect(translateZhQueryToEn('贴片电阻 4.7千欧')).toMatch(/resistor.*4\.7k/);
  });

  it('parses tiered LCSC price strings accurately', () => {
    const cny = extractPriceCny({ price: '1-499:0.0091,500-2999:0.0073' });
    expect(cny).toBeCloseTo(0.0091 * 7.2, 4);
  });

  it('parses resistance, capacitance, inductance, and voltage values', () => {
    expect(parseEngineeringValue('4.7kΩ ±1% 0603', 'resistance')).toBeCloseTo(4700, 1);
    expect(parseEngineeringValue('4R7 ±1%', 'resistance')).toBeCloseTo(4.7, 3);
    expect(parseEngineeringValue('0R Jumper', 'resistance')).toBeCloseTo(0.05, 3);
    expect(parseEngineeringValue('100nF 50V X7R', 'capacitance')).toBeCloseTo(1e-7, 12);
    expect(parseEngineeringValue('22pF 50V NP0', 'capacitance')).toBeCloseTo(22e-12, 15);
    expect(parseEngineeringValue('10uH ±20% Shielded', 'inductance')).toBeCloseTo(10e-6, 10);
    expect(parseEngineeringValue('BZT52C5V1 5.1V Zener', 'voltage')).toBeCloseTo(5.1, 3);
  });

  it('infers realistic package power ratings', () => {
    expect(inferMaxPowerW('0603')).toBeCloseTo(0.1, 3);
    expect(inferMaxPowerW('SOT-223')).toBeCloseTo(1.0, 3);
    expect(inferMaxPowerW('0805', '125mW Resistor')).toBeCloseTo(0.125, 3);
  });

  it('normalizes jlcsearch component payloads', () => {
    const res = normalizeJlcRecord({
      lcsc: 25804,
      mfr: '0603WAF1002T5E',
      package: '0603',
      subcategory_name: 'Chip Resistor - Surface Mount',
      description: '10kΩ ±1% 100mW 0603',
      price: 0.001,
      stock: 5000000,
    });
    expect(res).not.toBeNull();
    expect(res?.lcscCode).toBe('C25804');
    expect(res?.simType).toBe('resistor');
    expect(res?.defaultParams.resistance).toBe(10000);

    const ldo = normalizeJlcRecord({
      lcsc: 'C6186',
      mfr: 'AMS1117-3.3',
      package: 'SOT-223',
      subcategory_name: 'Linear Voltage Regulators (LDO)',
      description: '3.3V 1A LDO Voltage Regulator',
      price: 0.04,
      stock: 100000,
    });
    expect(ldo?.simType).toBe('ldo');
    expect(ldo?.defaultParams.vOut).toBeCloseTo(3.3, 2);

    const nmos = normalizeJlcRecord({
      lcsc: 'C8545',
      mfr: 'AO3400A',
      package: 'SOT-23',
      subcategory_name: 'MOSFETs',
      description: 'N-Channel 30V 5.7A MOSFET',
      price: 0.02,
      stock: 200000,
    });
    expect(nmos?.simType).toBe('nmos');
  });

  it('classifies STM32 (including Cortex-M7), ESP32, CH340, and wmsc payloads as ic_generic/mcu', () => {
    const f103 = normalizeJlcRecord({
      lcsc: 8734,
      mfr: 'STM32F103C8T6',
      package: 'LQFP-48(7x7)',
      description: 'ARM Cortex-M3 72MHz 64KB 2V~3.6V Microcontrollers (MCU/MPU/SOC)',
      stock: 110356,
      price: 1.526,
    }, true);
    expect(f103?.lcscCode).toBe('C8734');
    expect(f103?.simType).toBe('ic_generic');
    expect(f103?.category).toBe('mcu');

    // Regression: Cortex-M7 must NEVER be misclassified as diode (old bare "m7" bug)
    const h743 = normalizeJlcRecord({
      lcsc: 1857444,
      mfr: 'STM32H743VIH6TR',
      package: 'TFBGA-100',
      description: 'ARM Cortex-M7 480MHz 1.71V~3.6V Microcontrollers (MCU/MPU/SOC)',
      stock: 5000,
      price: 6.2,
    }, true);
    expect(h743?.simType).toBe('ic_generic');
    expect(h743?.category).toBe('mcu');

    const esp = normalizeJlcRecord({
      lcsc: 701341,
      mfr: 'ESP32-WROOM-32E-N4',
      package: 'SMD,25.5x18mm',
      description: 'WiFi Modules Bluetooth4.2 3V~3.6V',
      stock: 39594,
      price: 3.76,
    }, true);
    expect(esp?.simType).toBe('ic_generic');
    expect(esp?.category).toBe('mcu');

    const ch = normalizeJlcRecord({
      productCode: 'C99652',
      productModel: 'CH340E',
      brandNameEn: 'WCH',
      encapStandard: 'MSOP-10',
      catalogName: 'USB Converters',
      productIntroEn: 'USB 2.0 UART Transceiver 3.3V 5V',
      stockNumber: 70045,
      productPriceList: [{ productPrice: 0.7049 }],
      pdfUrl: 'https://datasheet.lcsc.com/ch340e.pdf',
    }, true);
    expect(ch?.lcscCode).toBe('C99652');
    expect(ch?.simType).toBe('ic_generic');
    expect(ch?.datasheetUrl).toContain('ch340e.pdf');
    expect(ch?.manufacturer).toBe('WCH');
  });
});
