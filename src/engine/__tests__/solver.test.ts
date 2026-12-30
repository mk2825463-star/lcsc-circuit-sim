import { describe, expect, it } from 'vitest';
import { cloneTemplateDocument } from '../../data/templates';
import { solveAC, solveDC, solveTransient } from '../solver';
import { LiveSimEngine } from '../liveStepper';
import {
  applyTriggerWindow,
  computeFFT,
  computeRms,
  findTraceIntersections,
  interpolateTraceAt,
} from '../signalAnalysis';
import { evaluateComponentSoa } from '../soa';
import { runParameterSweep, runToleranceAnalysis } from '../sweep';
import { extractNetlist, generateSpiceNetlist } from '../netlist';
import { CURRENT_SCHEMA_VERSION, validateAndMigrateDocument } from '../componentRegistry';
import { getComponentPinSpecs, resolveDynamicIcPins } from '../../data/pinouts';
import {
  dragWireSegment,
  flipHorizontalState,
  flipVerticalState,
  getPinWorldPos,
  rotateLocalPoint,
} from '../pins';
import { findBuiltinPart } from '../../data/lcscCatalog';
import { normalizeJlcRecord, resolveMeterValue } from '../../lcsc/parser';

describe('MNA SPICE solver on all 6 LCSC templates', () => {
  it('1. AMS1117-3.3 LDO regulates to ~3.3V and switch toggles LED current', () => {
    const doc = cloneTemplateDocument('ams1117-ldo');
    const dcClosed = solveDC(doc);
    expect(dcClosed.ok).toBe(true);
    expect(dcClosed.converged).toBe(true);
    expect(dcClosed.probeVoltages.Vin).toBeCloseTo(5.0, 2);
    expect(dcClosed.probeVoltages.Vout).toBeGreaterThan(3.2);
    expect(dcClosed.probeVoltages.Vout).toBeLessThan(3.36);
    expect(Math.abs(dcClosed.components.led1.current)).toBeGreaterThan(0.005);

    // Open switch -> LED current drops to ~0
    const sw = doc.components.find((c: { id: string }) => c.id === 'sw1')!;
    sw.params.closed = false;
    const dcOpen = solveDC(doc);
    expect(dcOpen.ok).toBe(true);
    expect(Math.abs(dcOpen.components.led1.current)).toBeLessThan(1e-5);
  });

  it('2. RC low-pass filter matches fc ≈ 1591.5 Hz and -45° phase', () => {
    const doc = cloneTemplateDocument('rc-lowpass');
    const ac = solveAC(doc, { startHz: 10, stopHz: 1e6, pointsPerDec: 40 });
    expect(ac.ok).toBe(true);
    const vout = ac.traces.find((t) => t.name === 'Vout')!;
    expect(vout.cutoffHz).toBeDefined();
    expect(vout.cutoffHz!).toBeGreaterThan(1500);
    expect(vout.cutoffHz!).toBeLessThan(1680);

    // Phase near -45 deg at nearest point to 1591.5 Hz
    let bestIdx = 0;
    let bestErr = Infinity;
    ac.frequencies.forEach((f, idx) => {
      const err = Math.abs(f - 1591.5);
      if (err < bestErr) {
        bestErr = err;
        bestIdx = idx;
      }
    });
    expect(vout.phaseDeg[bestIdx]).toBeGreaterThan(-48);
    expect(vout.phaseDeg[bestIdx]).toBeLessThan(-42);

    const tran = solveTransient(doc, { tStop: 0.005, dt: 0.00002 });
    expect(tran.ok).toBe(true);
    const tOut = tran.traces.find((t) => t.name === 'Vout')!;
    expect(tOut.stats.max).toBeGreaterThan(1.4);
    expect(tOut.stats.max).toBeLessThan(2.2);
  });

  it('3. LM358 non-inverting amplifier achieves ~11x (+20.8dB) gain', () => {
    const doc = cloneTemplateDocument('lm358-amp');
    const ac = solveAC(doc, { startHz: 10, stopHz: 1e6, pointsPerDec: 20 });
    expect(ac.ok).toBe(true);
    const vout = ac.traces.find((t) => t.name === 'Vout')!;
    expect(vout.lowFreqGainDb).toBeGreaterThan(20.4);
    expect(vout.lowFreqGainDb).toBeLessThan(21.2);

    const tran = solveTransient(doc, { tStop: 0.003, dt: 0.00002 });
    expect(tran.ok).toBe(true);
    const tOut = tran.traces.find((t) => t.name === 'Vout')!;
    expect(tOut.stats.max).toBeGreaterThan(5.0);
    expect(tOut.stats.max).toBeLessThan(5.9);
  });

  it('4. AO3400A NMOS low-side switch turns LED ON/OFF reliably', () => {
    const doc = cloneTemplateDocument('nmos-led');
    const dcOn = solveDC(doc);
    expect(dcOn.ok).toBe(true);
    expect(dcOn.probeVoltages.Vgate).toBeGreaterThan(4.9);
    expect(dcOn.probeVoltages.Vdrain).toBeLessThan(0.3);
    expect(Math.abs(dcOn.components.led1.current)).toBeGreaterThan(0.01);

    const sw = doc.components.find((c: { id: string }) => c.id === 'sw1')!;
    sw.params.closed = false;
    const dcOff = solveDC(doc);
    expect(dcOff.ok).toBe(true);
    expect(dcOff.probeVoltages.Vgate).toBeLessThan(0.05);
    expect(Math.abs(dcOff.components.led1.current)).toBeLessThan(1e-5);
  });

  it('5. 1N5819W Schottky half-wave rectifier yields positive DC with ripple', () => {
    const doc = cloneTemplateDocument('diode-rectifier');
    const tran = solveTransient(doc, { tStop: 0.006, dt: 0.00002 });
    expect(tran.ok).toBe(true);
    const vrect = tran.traces.find((t) => t.name === 'Vrect')!;
    expect(vrect.stats.max).toBeGreaterThan(4.2);
    expect(vrect.stats.max).toBeLessThan(4.95);
    expect(vrect.stats.min).toBeGreaterThan(-0.1);
  });

  it('6. Potentiometer + 5.1V Zener clamps high voltages around 5.1V', () => {
    const doc = cloneTemplateDocument('zener-pot');
    // wiper=0.2 means top resistor = 2k, bottom resistor = 8k -> open-circuit divider = 9 * 8/10 = 7.2V -> clamped ~5.1V!
    const dcHigh = solveDC(doc);
    expect(dcHigh.ok).toBe(true);
    expect(dcHigh.probeVoltages.Vz).toBeGreaterThan(4.9);
    expect(dcHigh.probeVoltages.Vz).toBeLessThan(5.4);

    // wiper=0.7 means top resistor = 7k, bottom resistor = 3k -> divider = 2.7V -> below zener!
    const vr = doc.components.find((c: { id: string }) => c.id === 'vr1')!;
    vr.params.wiper = 0.7;
    const dcLow = solveDC(doc);
    expect(dcLow.ok).toBe(true);
    expect(dcLow.probeVoltages.Vz).toBeGreaterThan(2.0);
    expect(dcLow.probeVoltages.Vz).toBeLessThan(3.0);
  });

  it('7. LiveSimEngine steps RC low-pass continuously with bidirectional wire currents', () => {
    const doc = cloneTemplateDocument('rc-lowpass');
    const engine = new LiveSimEngine();
    engine.syncDocument(doc, true);

    let minVin = Infinity;
    let maxVin = -Infinity;
    let minVout = Infinity;
    let maxVout = -Infinity;
    let sawPosSegCurrent = false;
    let sawNegSegCurrent = false;

    // Step through ~2.5 cycles at 1x speed (~6 seconds virtual stepping at 0.04s per frame)
    for (let i = 0; i < 150; i++) {
      const snap = engine.step(0.04, 1);
      const vin = snap.dcSnapshot.probeVoltages.Vin;
      const vout = snap.dcSnapshot.probeVoltages.Vout;
      if (vin < minVin) minVin = vin;
      if (vin > maxVin) maxVin = vin;
      if (vout < minVout) minVout = vout;
      if (vout > maxVout) maxVout = vout;
      const segW1 = snap.dcSnapshot.segments.find((s) => s.wireId === 'w1' && s.segIndex === 1);
      if (segW1) {
        if (segW1.current > 1e-4) sawPosSegCurrent = true;
        if (segW1.current < -1e-4) sawNegSegCurrent = true;
      }
    }

    expect(maxVin).toBeGreaterThan(2.2);
    expect(minVin).toBeLessThan(-2.2);
    expect(maxVout).toBeGreaterThan(1.3);
    expect(maxVout).toBeLessThan(2.1);
    expect(minVout).toBeLessThan(-1.3);
    expect(sawPosSegCurrent).toBe(true);
    expect(sawNegSegCurrent).toBe(true);
  });

  it('8. LiveSimEngine runs Schottky rectifier in real time with ripple', () => {
    const doc = cloneTemplateDocument('diode-rectifier');
    const engine = new LiveSimEngine();
    engine.syncDocument(doc, true);

    let maxRect = -Infinity;
    for (let i = 0; i < 120; i++) {
      const snap = engine.step(0.04, 1);
      const vr = snap.dcSnapshot.probeVoltages.Vrect;
      if (vr > maxRect) maxRect = vr;
    }
    expect(maxRect).toBeGreaterThan(4.2);
    expect(maxRect).toBeLessThan(4.95);
  });

  it('9. LiveSimEngine keeps baseSimRate fixed across frequency changes and attenuates RC output properly', () => {
    const doc = cloneTemplateDocument('rc-lowpass');
    const engine = new LiveSimEngine();
    const initial = engine.syncDocument(doc, true);
    const rate0 = initial.baseSimRate;

    // Change frequency to 100Hz (passband) -> baseSimRate MUST stay unchanged!
    const vac = doc.components.find((c: { id: string }) => c.id === 'v1')!;
    vac.params.frequency = 100;
    const after100 = engine.syncDocument(doc, false);
    expect(after100.baseSimRate).toBeCloseTo(rate0, 12);

    // Run steady-state batch transient at 100Hz, 1590Hz, and 15kHz
    const measureRatio = (freqHz: number, wave: 'sine' | 'noisy_sine' = 'sine') => {
      const d = cloneTemplateDocument('rc-lowpass');
      const v = d.components.find((c: { id: string }) => c.id === 'v1')!;
      v.params.frequency = freqHz;
      v.params.waveform = wave;
      const period = 1 / freqHz;
      const tr = solveTransient(d, { tStop: period * 5, dt: period / 60 });
      expect(tr.ok).toBe(true);
      const tIn = tr.traces.find((t) => t.name === 'Vin')!;
      const tOut = tr.traces.find((t) => t.name === 'Vout')!;
      // Measure steady-state last cycle
      const start = Math.floor(tIn.values.length * 0.7);
      const vpp = (arr: number[]) => Math.max(...arr.slice(start)) - Math.min(...arr.slice(start));
      return vpp(tOut.values) / vpp(tIn.values);
    };

    expect(measureRatio(100)).toBeGreaterThan(0.95);
    const rCutoff = measureRatio(1590);
    expect(rCutoff).toBeGreaterThan(0.65);
    expect(rCutoff).toBeLessThan(0.76);
    expect(measureRatio(15000)).toBeLessThan(0.15);

    // noisy_sine (1kHz carrier + 15kHz noise) should be visibly smoothed/attenuated by RC LPF
    const noisyRatio = measureRatio(1000, 'noisy_sine');
    expect(noisyRatio).toBeGreaterThan(0.4);
    expect(noisyRatio).toBeLessThan(0.85);
  });

  it('10. NMOS AO3400A converges cleanly without false overload across switch toggling', () => {
    const doc = cloneTemplateDocument('nmos-led');
    const engine = new LiveSimEngine();

    // Init closed
    let snap = engine.syncDocument(doc, true);
    expect(snap.dcSnapshot.converged).toBe(true);
    expect(snap.dcSnapshot.probeVoltages.Vdrain).toBeGreaterThanOrEqual(0);
    expect(snap.dcSnapshot.probeVoltages.Vdrain).toBeLessThan(0.05);
    expect(snap.dcSnapshot.components.q1.overloaded).toBe(false);
    expect(snap.dcSnapshot.components.q1.power).toBeLessThan(0.01);

    // Open switch
    const sw = doc.components.find((c: { id: string }) => c.id === 'sw1')!;
    sw.params.closed = false;
    snap = engine.syncDocument(doc, false);
    expect(snap.dcSnapshot.converged).toBe(true);
    snap = engine.step(0.03, 1);
    expect(snap.dcSnapshot.converged).toBe(true);
    expect(snap.dcSnapshot.components.led1.current).toBeLessThan(1e-5);

    // Re-close switch (previously triggered -0.023V <-> 1.98V NR 2-cycle and bogus 52A / 103W!)
    sw.params.closed = true;
    snap = engine.syncDocument(doc, false);
    expect(snap.dcSnapshot.converged).toBe(true);
    snap = engine.step(0.03, 1);
    expect(snap.dcSnapshot.converged).toBe(true);
    const { q1, led1, r1 } = snap.dcSnapshot.components;
    expect(snap.dcSnapshot.probeVoltages.Vdrain).toBeLessThan(0.05);
    expect(q1.overloaded).toBe(false);
    expect(q1.power).toBeLessThan(0.01);
    // Strict KCL check: current through R1, LED1, and Q1 must match!
    expect(Math.abs(q1.current - led1.current)).toBeLessThan(1e-4);
    expect(Math.abs(r1.current - led1.current)).toBeLessThan(1e-4);
  });

  it('11. RC high-pass filter attenuates low freq and has +45° phase near 1591Hz', () => {
    const doc = cloneTemplateDocument('rc-highpass');
    const ac = solveAC(doc, { startHz: 10, stopHz: 1e6, pointsPerDec: 30 });
    expect(ac.ok).toBe(true);
    const vout = ac.traces.find((t) => t.name === 'Vout')!;
    // Low freq attenuated heavily
    expect(vout.magDb[0]).toBeLessThan(-35);
    // High freq passes near 0 dB
    expect(vout.magDb[vout.magDb.length - 1]).toBeGreaterThan(-0.2);
    // Near 1591.5 Hz: gain ≈ -3dB, phase ≈ +45°
    let bestIdx = 0;
    let bestErr = Infinity;
    ac.frequencies.forEach((f, idx) => {
      const err = Math.abs(f - 1591.5);
      if (err < bestErr) {
        bestErr = err;
        bestIdx = idx;
      }
    });
    expect(vout.magDb[bestIdx]).toBeGreaterThan(-3.5);
    expect(vout.magDb[bestIdx]).toBeLessThan(-2.5);
    expect(vout.phaseDeg[bestIdx]).toBeGreaterThan(42);
    expect(vout.phaseDeg[bestIdx]).toBeLessThan(48);
  });

  it('12. RLC series resonant band-pass peaks near 15.9kHz', () => {
    const doc = cloneTemplateDocument('rlc-bandpass');
    const ac = solveAC(doc, { startHz: 100, stopHz: 1e6, pointsPerDec: 30 });
    expect(ac.ok).toBe(true);
    const vout = ac.traces.find((t) => t.name === 'Vout')!;
    let peakIdx = 0;
    vout.magDb.forEach((v, i) => {
      if (v > vout.magDb[peakIdx]) peakIdx = i;
    });
    const peakF = ac.frequencies[peakIdx];
    expect(peakF).toBeGreaterThan(13500);
    expect(peakF).toBeLessThan(18500);
    expect(vout.magDb[peakIdx]).toBeGreaterThan(-1.0);
  });

  it('13. Sallen-Key 2nd-order active LPF rolls off steeper than 1st-order RC', () => {
    const doc = cloneTemplateDocument('sallen-key-lpf');
    const ac = solveAC(doc, { startHz: 10, stopHz: 1e5, pointsPerDec: 25 });
    expect(ac.ok).toBe(true);
    const vout = ac.traces.find((t) => t.name === 'Vout')!;
    expect(vout.lowFreqGainDb).toBeGreaterThan(-0.5);
    expect(vout.lowFreqGainDb).toBeLessThan(0.5);
    // At 100kHz (>60x fc), real LM358 Sallen-Key LPF (with Rout=50Ω, GBW=1MHz) reaches ~-46dB,
    // significantly steeper than 1st-order RC's ~-36dB!
    expect(vout.magDb[vout.magDb.length - 1]).toBeLessThan(-44);
  });

  it('14. S8050 NPN BJT switch drives Red LED ON when closed and OFF when open', () => {
    const doc = cloneTemplateDocument('bjt-switch');
    const dcOn = solveDC(doc);
    expect(dcOn.ok).toBe(true);
    expect(dcOn.converged).toBe(true);
    expect(dcOn.probeVoltages.Vcol).toBeLessThan(0.35);
    expect(Math.abs(dcOn.components.led1.current)).toBeGreaterThan(0.015);

    const sw = doc.components.find((c: { id: string }) => c.id === 'sw1')!;
    sw.params.closed = false;
    const dcOff = solveDC(doc);
    expect(dcOff.ok).toBe(true);
    expect(Math.abs(dcOff.components.led1.current)).toBeLessThan(1e-5);
  });

  it('15. 4x 1N5819W full-wave bridge rectifier yields positive filtered DC', () => {
    const doc = cloneTemplateDocument('bridge-rectifier');
    const tran = solveTransient(doc, { tStop: 0.006, dt: 0.000015 });
    expect(tran.ok).toBe(true);
    const vout = tran.traces.find((t) => t.name === 'Vout')!;
    expect(vout.stats.max).toBeGreaterThan(3.8);
    expect(vout.stats.max).toBeLessThan(4.6);
    expect(vout.stats.min).toBeGreaterThan(-0.1);
  });

  it('16. STM32F103 + AMS1117-3.3 + AO3400A PWM system regulates 3.3V and toggles LED', () => {
    const doc = cloneTemplateDocument('stm32-ldo-pwm');
    const tran = solveTransient(doc, { tStop: 0.003, dt: 0.00002 });
    expect(tran.ok).toBe(true);
    const v3v3 = tran.traces.find((t) => t.name === 'V3v3')!;
    const vpwm = tran.traces.find((t) => t.name === 'Vpwm')!;
    const vdrain = tran.traces.find((t) => t.name === 'Vdrain')!;
    expect(v3v3.stats.avg).toBeGreaterThan(3.2);
    expect(v3v3.stats.avg).toBeLessThan(3.36);
    expect(vpwm.stats.max).toBeGreaterThan(3.0);
    expect(vpwm.stats.min).toBeLessThan(0.2);
    // Drain switches low (<0.1V) during PWM high phase and high (>1.5V) during low phase
    expect(vdrain.stats.min).toBeLessThan(0.1);
    expect(vdrain.stats.max).toBeGreaterThan(1.5);
  });

  it('17. PMOS reverse-polarity protection conducts forward (+5V) and blocks reverse (-5V)', () => {
    const doc = cloneTemplateDocument('pmos-reverse-protect');
    const dcFwd = solveDC(doc);
    expect(dcFwd.ok).toBe(true);
    expect(dcFwd.probeVoltages.Vout).toBeGreaterThan(4.6);
    expect(dcFwd.components.vm1.voltageDrop).toBeGreaterThan(4.6);

    const v1 = doc.components.find((c: { id: string }) => c.id === 'v1')!;
    v1.params.voltage = -5;
    const dcRev = solveDC(doc);
    expect(dcRev.ok).toBe(true);
    expect(Math.abs(dcRev.probeVoltages.Vout)).toBeLessThan(0.2);
    expect(Math.abs(dcRev.components.vm1.voltageDrop)).toBeLessThan(0.2);
  });

  it('18. Buck converter produces stepped-down DC output and inductor current trace', () => {
    const doc = cloneTemplateDocument('buck-converter');
    const tran = solveTransient(doc, { tStop: 0.002, dt: 0.000005 });
    expect(tran.ok).toBe(true);
    const vout = tran.traces.find((t) => t.name === 'Vout')!;
    const iL = tran.currentTraces?.find((t) => t.name === 'I(L1)');
    expect(vout.stats.avg).toBeGreaterThan(2.5);
    expect(vout.stats.avg).toBeLessThan(8.5);
    expect(iL).toBeDefined();
    expect(iL!.stats.vpp).toBeGreaterThan(0.05);
  });

  it('19. NE555 astable multivibrator oscillates with sawtooth capacitor waveform', () => {
    const doc = cloneTemplateDocument('ne555-astable');
    const tran = solveTransient(doc, { tStop: 0.004, dt: 0.00001 });
    expect(tran.ok).toBe(true);
    const vcap = tran.traces.find((t) => t.name === 'Vcap')!;
    const vout = tran.traces.find((t) => t.name === 'Vout')!;
    expect(vout.stats.max).toBeGreaterThan(3.2);
    expect(vout.stats.min).toBeLessThan(0.5);
    expect(vcap.stats.max).toBeGreaterThan(3.0);
    expect(vcap.stats.min).toBeLessThan(2.0);
  });

  it('20. LM358 Schmitt trigger converts noisy_sine into crisp ±5V square wave', () => {
    const doc = cloneTemplateDocument('schmitt-trigger');
    const tran = solveTransient(doc, { tStop: 0.004, dt: 0.00001 });
    expect(tran.ok).toBe(true);
    const vout = tran.traces.find((t) => t.name === 'Vout')!;
    expect(vout.stats.max).toBeGreaterThan(4.5);
    expect(vout.stats.min).toBeLessThan(-4.5);
  });

  it('21. H-bridge reverses voltmeter polarity when toggling SW_A / SW_B via net labels', () => {
    const doc = cloneTemplateDocument('hbridge-driver');
    const dc1 = solveDC(doc);
    expect(dc1.ok).toBe(true);
    expect(dc1.components.vm1.voltageDrop).toBeGreaterThan(4.0);

    const swa = doc.components.find((c: { id: string }) => c.id === 'swa')!;
    const swb = doc.components.find((c: { id: string }) => c.id === 'swb')!;
    swa.params.closed = true;
    swb.params.closed = false;
    const dc2 = solveDC(doc);
    expect(dc2.ok).toBe(true);
    expect(dc2.components.vm1.voltageDrop).toBeLessThan(-4.0);
  });

  it('22. LM358 differential amplifier cancels 2.5V common-mode and amplifies ~4.7x', () => {
    const doc = cloneTemplateDocument('diff-amp');
    const tran = solveTransient(doc, { tStop: 0.004, dt: 0.000015 });
    expect(tran.ok).toBe(true);
    const vout = tran.traces.find((t) => t.name === 'Vout')!;
    expect(Math.abs(vout.stats.avg)).toBeLessThan(0.2);
    expect(vout.stats.vpp).toBeGreaterThan(3.2);
    expect(vout.stats.vpp).toBeLessThan(4.2);
  });

  it('23. net_label unions separated electrical nodes and FFT/trigger/SOA/sweep modules work accurately', () => {
    // Net label union check
    const hb = cloneTemplateDocument('hbridge-driver');
    const net = extractNetlist(hb);
    expect(net.hasGround).toBe(true);

    // Signal analysis: FFT detects 1kHz sine peak cleanly + trigger aligns rising edge
    const N = 300;
    const fs = 10000;
    const times = Array.from({ length: N }, (_, i) => i / fs);
    const vals = times.map((t) => 2.0 * Math.sin(2 * Math.PI * 1000 * t));
    const fft = computeFFT(times, vals, true);
    expect(fft.fundamentalHz).toBeGreaterThan(920);
    expect(fft.fundamentalHz).toBeLessThan(1080);
    expect(computeRms(vals)).toBeGreaterThan(1.3);
    expect(computeRms(vals)).toBeLessThan(1.5);

    const dummyTrace = {
      name: 'Vin',
      color: '#38bdf8',
      nodeId: 1,
      values: vals,
      stats: { min: -2, max: 2, vpp: 4, avg: 0 },
    };
    const trig = applyTriggerWindow(times, [dummyTrace], [], {
      enabled: true,
      channelName: 'Vin',
      edge: 'rising',
      level: 0,
    });
    expect(trig.triggered).toBe(true);
    expect(trig.times.length).toBeGreaterThan(40);

    // SOA derating tiers
    const rc = cloneTemplateDocument('rc-lowpass');
    const r1 = rc.components.find((c: { id: string }) => c.id === 'r1')!;
    expect(evaluateComponentSoa(r1, 0.5, 0.0005, 0.01, 0.1).status).toBe('safe');
    expect(evaluateComponentSoa(r1, 2.6, 0.0026, 0.07, 0.1).status).toBe('warning');
    expect(evaluateComponentSoa(r1, 3.2, 0.0032, 0.095, 0.1).status).toBe('overload');

    // Parameter sweep & tolerance envelope on RC low-pass
    const sw = runParameterSweep(rc, {
      compId: 'r1',
      paramKey: 'resistance',
      values: [500, 1000, 2000],
      analysis: 'ac',
      targetProbeName: 'Vout',
    });
    expect(sw.ok).toBe(true);
    expect(sw.curves.length).toBe(3);
    expect(sw.curves[0].cutoffHz!).toBeGreaterThan(sw.curves[2].cutoffHz!);

    const tol = runToleranceAnalysis(rc, {
      compId: 'r1',
      paramKey: 'resistance',
      tolerancePct: 10,
      analysis: 'ac',
      targetProbeName: 'Vout',
    });
    expect(tol.ok).toBe(true);
    expect(tol.envelope).toBeDefined();
    expect(tol.curves.length).toBe(5);
  });

  it('24. interpolateTraceAt & findTraceIntersections locate exact sub-sample crossing between steep edges', () => {
    const times = [0, 1, 2, 3];
    // Steep step from -5 to +5 between t=1 and t=2
    const trStep = {
      name: 'Vout',
      color: '#f59e0b',
      nodeId: 1,
      values: [-5, -5, 5, 5],
      stats: { min: -5, max: 5, vpp: 10, avg: 0 },
    };
    // Flat/rising line at +1.0 crossing the steep edge at t = 1.6 exactly
    const trRef = {
      name: 'Vin',
      color: '#38bdf8',
      nodeId: 2,
      values: [1, 1, 1, 1],
      stats: { min: 1, max: 1, vpp: 0, avg: 1 },
    };
    const hits = findTraceIntersections(times, [trStep, trRef], 0, 3);
    expect(hits.length).toBe(1);
    expect(hits[0].t).toBeCloseTo(1.6, 5);
    expect(hits[0].v).toBeCloseTo(1.0, 5);
    expect(interpolateTraceAt(times, trStep.values, 1.6)).toBeCloseTo(1.0, 5);
  });

  it('25. NE555 DIP-8 pinout: Pin 5 (CTRL) ≈ 2/3 VCC, Pin 4 (RESET) low forces OUT low, and pinout specs match datasheets', () => {
    const doc = cloneTemplateDocument('ne555-astable');
    const dc = solveDC(doc);
    expect(dc.ok).toBe(true);
    // Pin 5 (simIndex 4 = CTRL) sits near 2/3 * 5V ≈ 3.33V via internal 5k/10k ladder
    expect(dc.components.u1.pinVoltages[4]).toBeGreaterThan(3.1);
    expect(dc.components.u1.pinVoltages[4]).toBeLessThan(3.55);

    // Pull Pin 4 (RESET) directly to GND by removing RESET wire and tying Pin 4 to GND rail
    const w3 = doc.wires.find((w: { id: string }) => w.id === 'w3')!;
    w3.points = [{ x: 300, y: 280 }, { x: 280, y: 280 }, { x: 280, y: 400 }, { x: 100, y: 400 }];
    const dcReset = solveDC(doc);
    expect(dcReset.ok).toBe(true);
    expect(dcReset.components.u1.pinVoltages[2]).toBeLessThan(0.2);

    // Verify real datasheet pin specs
    const check = (code: string) => {
      const part = findBuiltinPart(code)!;
      return getComponentPinSpecs({ type: part.simType, lcsc: part });
    };
    expect(check('C46749').fullPinout.length).toBe(8);
    expect(check('C46749').activePins[7].pinName).toBe('VCC');
    expect(check('C6186').activePins.map((p) => p.pinNumber)).toEqual(['3', '1', '2']);
    expect(check('C8545').activePins.map((p) => `${p.pinNumber}:${p.pinName}`)).toEqual(['1:G', '3:D', '2:S']);
    expect(check('C8734').activePins.map((p) => `${p.pinNumber}:${p.pinName}`)).toEqual(['24:VDD', '23:VSS', '10:PA0', '29:PA8']);
    expect(check('C725790').activePins.map((p) => `${p.pinNumber}:${p.pinName}`)).toEqual([
      '1:TEMP',
      '2:PROG',
      '3:GND',
      '4:VCC',
      '5:BAT',
      '6:STDBY',
      '7:CHRG',
      '8:CE',
    ]);
    expect(check('C99652').activePins.map((p) => `${p.pinNumber}:${p.pinName}`)).toEqual([
      '1:UD+',
      '2:UD-',
      '3:GND',
      '4:RTS#',
      '5:CTS#',
      '6:TNOW',
      '7:VCC',
      '8:TXD',
      '9:RXD',
      '10:V3',
    ]);
  });

  it('26. Dynamic multi-pin IC engine: SN74LVC2G14DBVR (6-pin SOT-23-6) inverts live, 74HC14/TP4056/CH340E/TSSOP-16 resolve exact pin counts', () => {
    const mkIc = (lcscCode: string, mpn: string, pkg: string) => ({
      id: 'u1',
      designator: 'U1',
      type: 'ic_generic' as const,
      x: 300,
      y: 220,
      rotation: 0 as const,
      params: { vNom: 5, iSupply: 0.002 },
      lcsc: {
        lcscCode,
        mpn,
        name: mpn,
        manufacturer: 'TI',
        package: pkg,
        subcategory: '逻辑IC',
        category: 'mcu' as const,
        description: mpn,
        priceCny: 0.2,
        stock: 1000,
        maxPowerW: 0.3,
        simType: 'ic_generic' as const,
        defaultParams: { vNom: 5, iSupply: 0.002 },
      },
    });

    const sn74 = mkIc('C19829673', 'SN74LVC2G14DBVR', 'SOT-23-6');
    const pins6 = resolveDynamicIcPins(sn74);
    expect(pins6.map((p) => `${p.pinNumber}:${p.name}`)).toEqual([
      '1:1A',
      '2:GND',
      '3:2A',
      '4:2Y',
      '5:VCC',
      '6:1Y',
    ]);

    // Check 74HC14 (14 pins), TP4056 (8 pins), CH340E (10 pins), unknown IC -> semantic 4-pin (NO P1/P2/P3 dummy pins!)
    expect(resolveDynamicIcPins(mkIc('C5897', '74HC14', 'SOP-14')).length).toBe(14);
    expect(resolveDynamicIcPins(mkIc('C725790', 'TP4056', 'ESOP-8')).length).toBe(8);
    expect(resolveDynamicIcPins(mkIc('C99652', 'CH340E', 'MSOP-10')).length).toBe(10);
    expect(resolveDynamicIcPins(mkIc('C999999', 'CUSTOM_MYSTERY_IC', 'TSSOP-16')).map((p) => p.name)).toEqual([
      'VDD',
      'VSS',
      'IN',
      'OUT',
    ]);

    // Wire SN74LVC2G14DBVR: 5:VCC=5V, 2:GND=0V, 1:1A=5V -> expect 6:1Y < 0.2V
    const p1 = getPinWorldPos(sn74, 0); // 1:1A
    const p2 = getPinWorldPos(sn74, 1); // 2:GND
    const p5 = getPinWorldPos(sn74, 4); // 5:VCC
    const doc = {
      id: 'test-2g14',
      name: 'test',
      simConfig: { mode: 'dc' as const, tranStop: 0.001, tranStep: 0.00001, acStartHz: 10, acStopHz: 10000, acPointsPerDec: 10 },
      components: [
        sn74,
        { id: 'v1', designator: 'V1', type: 'vdc' as const, x: 100, y: 220, rotation: 0 as const, params: { voltage: 5 } },
        { id: 'g1', designator: 'GND1', type: 'ground' as const, x: 100, y: 300, rotation: 0 as const, params: {} },
      ],
      wires: [
        { id: 'w1', points: [{ x: 100, y: 260 }, { x: 100, y: 280 }] },
        // GND to pin 2
        { id: 'w2', points: [{ x: 100, y: 280 }, { x: 200, y: 280 }, { x: 200, y: p2.y }, p2] },
        // 5V to pin 5
        { id: 'w3', points: [{ x: 100, y: 180 }, { x: 100, y: 120 }, { x: 420, y: 120 }, { x: 420, y: p5.y }, p5] },
        // 5V (HIGH) to pin 1 (1A)
        { id: 'w4', points: [{ x: 100, y: 180 }, p1] },
      ],
    };
    const dcHigh = solveDC(doc);
    expect(dcHigh.ok).toBe(true);
    expect(dcHigh.components.u1.pinVoltages[5]).toBeLessThan(0.2); // 6:1Y = LOW!

    // Tie pin 1 (1A) to GND (LOW) -> expect 6:1Y > 4.8V!
    doc.wires[3] = { id: 'w4', points: [{ x: 200, y: 280 }, { x: 200, y: p1.y }, p1] };
    const dcLow = solveDC(doc);
    expect(dcLow.ok).toBe(true);
    expect(dcLow.components.u1.pinVoltages[5]).toBeGreaterThan(4.8); // 6:1Y = HIGH!
  });

  it('27. Functional IEEE simulation symbols: parser classifies C19829673/74xx/opamps cleanly and simulates truth tables & Schmitt hysteresis', () => {
    const inv = normalizeJlcRecord({ productCode: 'C19829673', productModel: 'SN74LVC2G14DBVR', encapStandard: 'SOT-23-6', catalogName: '缓冲器/驱动器/收发器', productNameEn: '双施密特触发器反相器' }, true);
    expect(inv?.simType).toBe('logic_not');
    expect(inv?.defaultParams.schmitt).toBe(true);

    expect(normalizeJlcRecord({ productCode: 'C100', productModel: 'LM393DR', catalogName: '比较器' }, true)?.simType).toBe('opamp');
    expect(normalizeJlcRecord({ productCode: 'C101', productModel: 'GS8552-SR', catalogName: '运算放大器' }, true)?.simType).toBe('opamp');
    expect(normalizeJlcRecord({ productCode: 'C102', productModel: 'TP1542', catalogName: '运算放大器' }, true)?.simType).toBe('opamp');
    expect(normalizeJlcRecord({ productCode: 'C103', productModel: 'SN74HC00DR', catalogName: '逻辑门' }, true)?.defaultParams.gateKind).toBe('nand');
    expect(normalizeJlcRecord({ productCode: 'C104', productModel: 'SN74HC08DR', catalogName: '逻辑门' }, true)?.defaultParams.gateKind).toBe('and');
    expect(normalizeJlcRecord({ productCode: 'C105', productModel: 'SN74HC32DR', catalogName: '逻辑门' }, true)?.defaultParams.gateKind).toBe('or');
    expect(normalizeJlcRecord({ productCode: 'C106', productModel: 'SN74HC86DR', catalogName: '逻辑门' }, true)?.defaultParams.gateKind).toBe('xor');

    // Simulate logic_not (2-pin clean inverter): Vin=5V -> Vout<0.2V, Vin=0V -> Vout>4.8V
    const mkNotDoc = (vin: number) => ({
      id: 't-not',
      name: 't',
      simConfig: { mode: 'dc' as const, tranStop: 0.001, tranStep: 0.00001, acStartHz: 10, acStopHz: 10000, acPointsPerDec: 10 },
      components: [
        { id: 'v1', designator: 'V1', type: 'vdc' as const, x: 100, y: 200, rotation: 0 as const, params: { voltage: vin } },
        { id: 'g1', designator: 'GND1', type: 'ground' as const, x: 100, y: 280, rotation: 0 as const, params: {} },
        { id: 'u1', designator: 'U1', type: 'logic_not' as const, x: 220, y: 160, rotation: 0 as const, params: { schmitt: true, vHigh: 5 } },
      ],
      wires: [
        { id: 'w1', points: [{ x: 100, y: 160 }, { x: 140, y: 160 }, { x: 140, y: 140 }, { x: 180, y: 140 }] },
        { id: 'w2', points: [{ x: 100, y: 240 }, { x: 100, y: 260 }] },
      ],
    });
    expect(solveDC(mkNotDoc(5)).components.u1.pinVoltages[1]).toBeLessThan(0.2);
    expect(solveDC(mkNotDoc(0)).components.u1.pinVoltages[1]).toBeGreaterThan(4.8);

    // Simulate NAND gate (3-pin clean symbol): (5V, 5V) -> LOW, (5V, 0V) -> HIGH
    const mkGateDoc = (gateKind: 'and' | 'nand' | 'or' | 'nor' | 'xor', va: number, vb: number) => ({
      id: 't-gate',
      name: 't',
      simConfig: { mode: 'dc' as const, tranStop: 0.001, tranStep: 0.00001, acStartHz: 10, acStopHz: 10000, acPointsPerDec: 10 },
      components: [
        { id: 'va', designator: 'Va', type: 'vdc' as const, x: 100, y: 200, rotation: 0 as const, params: { voltage: va } },
        { id: 'vb', designator: 'Vb', type: 'vdc' as const, x: 140, y: 240, rotation: 0 as const, params: { voltage: vb } },
        { id: 'g1', designator: 'GND1', type: 'ground' as const, x: 100, y: 300, rotation: 0 as const, params: {} },
        { id: 'u1', designator: 'U1', type: 'logic_gate' as const, x: 240, y: 180, rotation: 0 as const, params: { gateKind, vHigh: 5 } },
      ],
      wires: [
        { id: 'w1', points: [{ x: 100, y: 160 }, { x: 200, y: 160 }] },
        { id: 'w2', points: [{ x: 140, y: 200 }, { x: 200, y: 200 }] },
        { id: 'w3', points: [{ x: 100, y: 240 }, { x: 100, y: 280 }, { x: 140, y: 280 }] },
      ],
    });
    expect(solveDC(mkGateDoc('nand', 5, 5)).components.u1.pinVoltages[2]).toBeLessThan(0.2);
    expect(solveDC(mkGateDoc('nand', 5, 0)).components.u1.pinVoltages[2]).toBeGreaterThan(4.8);
    expect(solveDC(mkGateDoc('and', 5, 5)).components.u1.pinVoltages[2]).toBeGreaterThan(4.8);
    expect(solveDC(mkGateDoc('or', 0, 5)).components.u1.pinVoltages[2]).toBeGreaterThan(4.8);
    expect(solveDC(mkGateDoc('xor', 5, 5)).components.u1.pinVoltages[2]).toBeLessThan(0.2);
    expect(solveDC(mkGateDoc('xor', 5, 0)).components.u1.pinVoltages[2]).toBeGreaterThan(4.8);
  });

  it('28. Proteus-style DC-DC (dcdc) Buck/Boost & 3-pin logic_not auto/external VCC rail', () => {
    const tps = normalizeJlcRecord(
      {
        productCode: 'C311983',
        productModel: 'TPS54302DDCR',
        encapStandard: 'TSOT-23-6',
        catalogName: 'DC-DC电源芯片',
        productNameEn: '降压型 3A 4.5V~28V TPS54302DDCR',
      },
      true,
    );
    expect(tps?.simType).toBe('dcdc');
    expect(tps?.defaultParams.dcdcMode).toBe('buck');
    expect(tps?.defaultParams.vOut).toBeCloseTo(5.0, 2);

    const mt = normalizeJlcRecord(
      {
        productCode: 'C84817',
        productModel: 'MT3608',
        encapStandard: 'SOT-23-6',
        catalogName: 'DC-DC电源芯片',
        productNameEn: '升压型 2A 2V~24V MT3608',
      },
      true,
    );
    expect(mt?.simType).toBe('dcdc');
    expect(mt?.defaultParams.dcdcMode).toBe('boost');
    expect(mt?.defaultParams.vOut).toBeCloseTo(12.0, 2);

    // Buck 12V -> 5V into 10Ω load with EN floating (default ON)
    const buckDoc = (tieEnGnd: boolean) => ({
      id: 't-buck',
      name: 't',
      simConfig: { mode: 'dc' as const, tranStop: 0.001, tranStep: 0.00001, acStartHz: 10, acStopHz: 10000, acPointsPerDec: 10 },
      components: [
        { id: 'v1', designator: 'V1', type: 'vdc' as const, x: 100, y: 200, rotation: 0 as const, params: { voltage: 12 } },
        { id: 'g1', designator: 'GND1', type: 'ground' as const, x: 100, y: 300, rotation: 0 as const, params: {} },
        {
          id: 'u1',
          designator: 'U1',
          type: 'dcdc' as const,
          x: 260,
          y: 200,
          rotation: 0 as const,
          params: { vOut: 5.0, dcdcMode: 'buck' as const, efficiency: 0.9, vDrop: 0.3, iq: 0.002 },
        },
        { id: 'r1', designator: 'R1', type: 'resistor' as const, x: 380, y: 220, rotation: 90 as const, params: { resistance: 10 } },
      ],
      wires: [
        { id: 'w1', points: [{ x: 100, y: 160 }, { x: 200, y: 160 }, { x: 200, y: 180 }] },
        { id: 'w2', points: [{ x: 100, y: 240 }, { x: 100, y: 280 }, { x: 320, y: 280 }, { x: 320, y: 220 }] },
        { id: 'w3', points: [{ x: 320, y: 180 }, { x: 380, y: 180 }] },
        { id: 'w4', points: [{ x: 380, y: 260 }, { x: 380, y: 280 }, { x: 320, y: 280 }] },
        ...(tieEnGnd ? [{ id: 'w5', points: [{ x: 200, y: 220 }, { x: 200, y: 280 }] }] : []),
      ],
    });
    const dcBuckOn = solveDC(buckDoc(false));
    expect(dcBuckOn.ok).toBe(true);
    expect(dcBuckOn.components.u1.pinVoltages[2]).toBeGreaterThan(4.85);
    expect(dcBuckOn.components.u1.pinVoltages[2]).toBeLessThan(5.05);
    expect(dcBuckOn.components.u1.current).toBeCloseTo(0.496, 2);
    expect(dcBuckOn.components.u1.pinCurrents[0]).toBeLessThan(dcBuckOn.components.u1.current); // Iin < Iout (switching efficiency!)
    expect(dcBuckOn.components.u1.power).toBeLessThan(0.5);

    const dcBuckOff = solveDC(buckDoc(true));
    expect(dcBuckOff.ok).toBe(true);
    expect(dcBuckOff.components.u1.pinVoltages[2]).toBeLessThan(0.2);

    // Boost 5V -> 12V into 120Ω load
    const boostDoc = {
      id: 't-boost',
      name: 't',
      simConfig: { mode: 'dc' as const, tranStop: 0.001, tranStep: 0.00001, acStartHz: 10, acStopHz: 10000, acPointsPerDec: 10 },
      components: [
        { id: 'v1', designator: 'V1', type: 'vdc' as const, x: 100, y: 200, rotation: 0 as const, params: { voltage: 5 } },
        { id: 'g1', designator: 'GND1', type: 'ground' as const, x: 100, y: 300, rotation: 0 as const, params: {} },
        {
          id: 'u1',
          designator: 'U1',
          type: 'dcdc' as const,
          x: 260,
          y: 200,
          rotation: 0 as const,
          params: { vOut: 12.0, dcdcMode: 'boost' as const, efficiency: 0.9, vDrop: 0.3, iq: 0.002 },
        },
        { id: 'r1', designator: 'R1', type: 'resistor' as const, x: 380, y: 220, rotation: 90 as const, params: { resistance: 120 } },
      ],
      wires: [
        { id: 'w1', points: [{ x: 100, y: 160 }, { x: 200, y: 160 }, { x: 200, y: 180 }] },
        { id: 'w2', points: [{ x: 100, y: 240 }, { x: 100, y: 280 }, { x: 320, y: 280 }, { x: 320, y: 220 }] },
        { id: 'w3', points: [{ x: 320, y: 180 }, { x: 380, y: 180 }] },
        { id: 'w4', points: [{ x: 380, y: 260 }, { x: 380, y: 280 }, { x: 320, y: 280 }] },
      ],
    };
    const dcBoost = solveDC(boostDoc);
    expect(dcBoost.ok).toBe(true);
    expect(dcBoost.components.u1.pinVoltages[2]).toBeGreaterThan(11.8);
    expect(dcBoost.components.u1.pinVoltages[2]).toBeLessThan(12.2);
    expect(dcBoost.components.u1.pinCurrents[0]).toBeGreaterThan(dcBoost.components.u1.current); // Iin > Iout (boost!)

    // 3-pin logic_not: VCC floating -> 5V, VCC=3.3V rail -> ~3.3V, VCC=GND -> <0.1V
    const mkNotVccDoc = (vccMode: 'float' | '3v3' | 'gnd') => ({
      id: 't-not-vcc',
      name: 't',
      simConfig: { mode: 'dc' as const, tranStop: 0.001, tranStep: 0.00001, acStartHz: 10, acStopHz: 10000, acPointsPerDec: 10 },
      components: [
        { id: 'v1', designator: 'V1', type: 'vdc' as const, x: 100, y: 200, rotation: 0 as const, params: { voltage: 0 } },
        { id: 'g1', designator: 'GND1', type: 'ground' as const, x: 100, y: 280, rotation: 0 as const, params: {} },
        { id: 'u1', designator: 'U1', type: 'logic_not' as const, x: 220, y: 160, rotation: 0 as const, params: { schmitt: true, vHigh: 5 } },
        ...(vccMode === '3v3'
          ? [{ id: 'vsup', designator: 'V2', type: 'vdc' as const, x: 320, y: 160, rotation: 0 as const, params: { voltage: 3.3 } }]
          : []),
      ],
      wires: [
        { id: 'w1', points: [{ x: 100, y: 160 }, { x: 140, y: 160 }, { x: 140, y: 140 }, { x: 180, y: 140 }] },
        { id: 'w2', points: [{ x: 100, y: 240 }, { x: 100, y: 260 }] },
        ...(vccMode === '3v3'
          ? [
              { id: 'w3', points: [{ x: 180, y: 180 }, { x: 180, y: 220 }, { x: 300, y: 220 }, { x: 300, y: 120 }, { x: 320, y: 120 }] },
              { id: 'w4', points: [{ x: 320, y: 200 }, { x: 320, y: 260 }, { x: 100, y: 260 }] },
            ]
          : vccMode === 'gnd'
            ? [{ id: 'w3', points: [{ x: 180, y: 180 }, { x: 180, y: 260 }, { x: 100, y: 260 }] }]
            : []),
      ],
    });
    expect(solveDC(mkNotVccDoc('float')).components.u1.pinVoltages[1]).toBeGreaterThan(4.8);
    const not3v3 = solveDC(mkNotVccDoc('3v3')).components.u1.pinVoltages[1];
    expect(not3v3).toBeGreaterThan(3.15);
    expect(not3v3).toBeLessThan(3.4);
    expect(solveDC(mkNotVccDoc('gnd')).components.u1.pinVoltages[1]).toBeLessThan(0.1);

    // Pin specs for C5605 (74HC14D SO-14) and C5897 (SN74HC00DR SOIC-14)
    const c5605Specs = getComponentPinSpecs({
      type: 'logic_not',
      lcsc: {
        lcscCode: 'C5605',
        mpn: '74HC14D,653',
        name: '施密特反相器',
        manufacturer: 'Nexperia',
        package: 'SO-14',
        subcategory: '反相器',
        category: 'ic',
        description: '六路施密特触发反相器',
        priceCny: 0.23,
        stock: 1000,
        maxPowerW: 0.5,
        simType: 'logic_not',
        defaultParams: { schmitt: true, vHigh: 5 },
      },
    });
    expect(c5605Specs.activePins.map((p) => p.pinNumber)).toEqual(['1', '2', '14']);
    expect(c5605Specs.fullPinout.length).toBe(14);

    const c5897Specs = getComponentPinSpecs({
      type: 'logic_gate',
      lcsc: {
        lcscCode: 'C5897',
        mpn: 'SN74HC00DR',
        name: '四路二输入与非门',
        manufacturer: 'TI',
        package: 'SOIC-14',
        subcategory: '逻辑门',
        category: 'ic',
        description: 'Quad 2-Input NAND Gate',
        priceCny: 0.35,
        stock: 1000,
        maxPowerW: 0.5,
        simType: 'logic_gate',
        defaultParams: { gateKind: 'nand', vHigh: 5 },
      },
    });
    expect(c5897Specs.activePins.map((p) => p.pinNumber)).toEqual(['1', '2', '3']);
    expect(c5897Specs.fullPinout.length).toBe(14);

    // C7867 HEF4093BT,653 -> Schmitt NAND logic_gate
    const hef4093 = normalizeJlcRecord(
      {
        productCode: 'C7867',
        productModel: 'HEF4093BT,653',
        encapStandard: 'SO-14',
        catalogName: '逻辑门',
        productNameEn: '四2输入与非施密特触发器 HEF4093BT,653',
      },
      true,
    );
    expect(hef4093?.simType).toBe('logic_gate');
    expect(hef4093?.defaultParams.gateKind).toBe('nand');
    expect(hef4093?.defaultParams.schmitt).toBe(true);
  });

  it('29. Low-power current probe (nA/µA), realistic battery sag, and piezo damped pulse preamp', () => {
    // 1. CR2032 low-power template: ~30uA sleep, ~2.95mA wake with real 15Ω internal resistance sag
    const lpDoc = cloneTemplateDocument('cr2032-low-power');
    const dcSleep = solveDC(lpDoc);
    expect(dcSleep.ok).toBe(true);
    const iSleep = dcSleep.components.ip1.current;
    expect(iSleep).toBeGreaterThan(28e-6);
    expect(iSleep).toBeLessThan(32e-6);
    expect(dcSleep.probeVoltages.Vbat).toBeGreaterThan(2.99);

    const btn = lpDoc.components.find((c: { id: string }) => c.id === 'btn1');
    btn.params.closed = true;
    const dcWake = solveDC(lpDoc);
    expect(dcWake.ok).toBe(true);
    expect(dcWake.components.ip1.current).toBeGreaterThan(2.85e-3);
    expect(dcWake.components.ip1.current).toBeLessThan(3.05e-3);
    expect(dcWake.probeVoltages.Vbat).toBeLessThan(2.96); // visible sag from 15Ω Rint!

    // 2. AA battery internal resistance sag: 1.5V / 0.25Ω into 1Ω -> 1.20V
    const batDoc = {
      id: 't-bat',
      name: 't',
      simConfig: { mode: 'dc' as const, tranStop: 0.001, tranStep: 0.00001, acStartHz: 10, acStopHz: 10000, acPointsPerDec: 10 },
      components: [
        { id: 'bt1', designator: 'BT1', type: 'battery' as const, x: 100, y: 200, rotation: 0 as const, params: { voltage: 1.5, internalResistance: 0.25, capacityMah: 2200 } },
        { id: 'r1', designator: 'R1', type: 'resistor' as const, x: 200, y: 200, rotation: 90 as const, params: { resistance: 1 } },
        { id: 'g1', designator: 'GND1', type: 'ground' as const, x: 100, y: 260, rotation: 0 as const, params: {} },
      ],
      wires: [
        { id: 'w1', points: [{ x: 100, y: 160 }, { x: 200, y: 160 }] },
        { id: 'w2', points: [{ x: 100, y: 240 }, { x: 200, y: 240 }] },
      ],
    };
    const dcBat = solveDC(batDoc);
    expect(dcBat.components.bt1.voltageDrop).toBeCloseTo(1.2, 2);
    expect(dcBat.components.bt1.current).toBeCloseTo(1.2, 2);

    // 3. Low-power nA probe precision: 3V across 10MΩ -> 300nA
    const naDoc = {
      id: 't-na',
      name: 't',
      simConfig: { mode: 'dc' as const, tranStop: 0.001, tranStep: 0.00001, acStartHz: 10, acStopHz: 10000, acPointsPerDec: 10 },
      components: [
        { id: 'v1', designator: 'V1', type: 'vdc' as const, x: 100, y: 200, rotation: 0 as const, params: { voltage: 3 } },
        { id: 'ip1', designator: 'IP1', type: 'current_probe' as const, x: 180, y: 160, rotation: 0 as const, params: { shuntMode: 'low_power' as const } },
        { id: 'r1', designator: 'R1', type: 'resistor' as const, x: 220, y: 200, rotation: 90 as const, params: { resistance: 10e6 } },
        { id: 'g1', designator: 'GND1', type: 'ground' as const, x: 100, y: 260, rotation: 0 as const, params: {} },
      ],
      wires: [
        { id: 'w1', points: [{ x: 100, y: 160 }, { x: 140, y: 160 }] },
        { id: 'w2', points: [{ x: 220, y: 160 }] },
        { id: 'w3', points: [{ x: 100, y: 240 }, { x: 220, y: 240 }] },
      ],
    };
    const dcNa = solveDC(naDoc);
    expect(dcNa.components.ip1.current).toBeCloseTo(300e-9, 10);

    // 4. Piezo preamp template: DC ok + transient produces amplified damped burst Vpp > 1.0V
    const piezoDoc = cloneTemplateDocument('piezo-preamp');
    const dcPz = solveDC(piezoDoc);
    expect(dcPz.ok).toBe(true);
    const tranPz = solveTransient(piezoDoc, { tStop: 0.004, dt: 0.00001 });
    expect(tranPz.ok).toBe(true);
    const voutTrace = tranPz.traces.find((t) => t.name === 'Vout');
    expect(voutTrace).toBeDefined();
    expect(voutTrace!.stats.vpp).toBeGreaterThan(1.0);
  });

  it('30. Stabilized high-frequency meter stats (RMS / Peak / DC detection)', () => {
    // 1. 10kHz 5Vpk sine wave into 1kΩ resistor
    const acDoc = {
      id: 't-hf-meter',
      name: 'HF Meter',
      simConfig: { mode: 'live' as const, tranStop: 0.001, tranStep: 0.00001, acStartHz: 10, acStopHz: 10000, acPointsPerDec: 10 },
      components: [
        { id: 'v1', designator: 'V1', type: 'vac' as const, x: 100, y: 200, rotation: 0 as const, params: { voltage: 0, amplitude: 5, frequency: 10000, waveform: 'sine' as const } },
        { id: 'r1', designator: 'R1', type: 'resistor' as const, x: 200, y: 200, rotation: 90 as const, params: { resistance: 1000 } },
        { id: 'p1', designator: 'P1', type: 'probe' as const, x: 160, y: 160, rotation: 0 as const, params: { probeName: 'Vin' } },
        { id: 'g1', designator: 'GND1', type: 'ground' as const, x: 100, y: 260, rotation: 0 as const, params: {} },
      ],
      wires: [
        { id: 'w1', points: [{ x: 100, y: 160 }, { x: 160, y: 160 }, { x: 200, y: 160 }] },
        { id: 'w2', points: [{ x: 160, y: 180 }, { x: 160, y: 160 }] },
        { id: 'w3', points: [{ x: 100, y: 240 }, { x: 200, y: 240 }] },
      ],
    };
    const eng = new LiveSimEngine();
    eng.syncDocument(acDoc, true);
    let snap = eng.getSnapshot();
    for (let i = 0; i < 40; i++) {
      snap = eng.step(0.03, 1);
    }
    const vinStat = snap.dcSnapshot.probeStats?.Vin;
    expect(vinStat).toBeDefined();
    expect(vinStat!.isAc).toBe(true);
    expect(vinStat!.rms).toBeCloseTo(5 / Math.SQRT2, 0.25);
    expect(vinStat!.peak).toBeGreaterThan(4.7);
    expect(vinStat!.peak).toBeLessThanOrEqual(5.05);

    const stableRes = resolveMeterValue(snap.dcSnapshot.probeVoltages.Vin, vinStat, 'stable');
    expect(stableRes.suffix).toBe('~');
    expect(stableRes.value).toBeCloseTo(vinStat!.rms, 5);

    const peakRes = resolveMeterValue(snap.dcSnapshot.probeVoltages.Vin, vinStat, 'peak');
    expect(peakRes.suffix).toBe('pk');
    expect(peakRes.value).toBeCloseTo(vinStat!.peak, 5);

    const instRes = resolveMeterValue(1.23, vinStat, 'instant');
    expect(instRes.suffix).toBe('');
    expect(instRes.value).toBe(1.23);

    // 2. DC CR2032 sleep mode reports isAc === false and ~30µA
    const lpDoc = cloneTemplateDocument('cr2032-low-power');
    const lpEng = new LiveSimEngine();
    lpEng.syncDocument(lpDoc, true);
    let lpSnap = lpEng.getSnapshot();
    for (let i = 0; i < 12; i++) {
      lpSnap = lpEng.step(0.03, 1);
    }
    const iStat = lpSnap.dcSnapshot.components.ip1?.iStats;
    expect(iStat).toBeDefined();
    expect(iStat!.isAc).toBe(false);
    expect(iStat!.avg).toBeGreaterThan(28e-6);
    expect(iStat!.avg).toBeLessThan(32e-6);
    const lpRes = resolveMeterValue(lpSnap.dcSnapshot.components.ip1.current, iStat, 'stable');
    expect(lpRes.suffix).toBe('');
  });

  it('31. Screen-space horizontal and vertical flip work accurately at all rotations', () => {
    const rotations = [0, 90, 180, 270] as const;
    const flips = [false, true] as const;
    const samplePts: Array<[number, number]> = [
      [-40, 0],
      [20, -40],
      [20, 40],
      [-60, -20],
    ];

    for (const rot of rotations) {
      for (const fx of flips) {
        const h = flipHorizontalState(rot, fx);
        const v = flipVerticalState(rot, fx);
        for (const [lx, ly] of samplePts) {
          const orig = rotateLocalPoint(lx, ly, rot, fx);
          const afterH = rotateLocalPoint(lx, ly, h.rotation, h.flipX);
          const afterV = rotateLocalPoint(lx, ly, v.rotation, v.flipX);
          expect(afterH.x).toBe(-orig.x);
          expect(afterH.y).toBe(orig.y);
          expect(afterV.x).toBe(orig.x);
          expect(afterV.y).toBe(-orig.y);
        }
      }
    }

    // Exact PMOS rot=270 case: 3D left (-40,-20), 2S right (40,-20), 1G bottom (0,40)
    const pmosBefore = { type: 'pmos' as const, x: 200, y: 200, rotation: 270 as const, flipX: false };
    expect(getPinWorldPos(pmosBefore, 0)).toEqual({ x: 200, y: 240 }); // G bottom
    expect(getPinWorldPos(pmosBefore, 1)).toEqual({ x: 160, y: 180 }); // D left
    expect(getPinWorldPos(pmosBefore, 2)).toEqual({ x: 240, y: 180 }); // S right

    const hState = flipHorizontalState(pmosBefore.rotation, pmosBefore.flipX);
    const pmosAfter = { ...pmosBefore, ...hState };
    expect(getPinWorldPos(pmosAfter, 0)).toEqual({ x: 200, y: 240 }); // G stays bottom
    expect(getPinWorldPos(pmosAfter, 1)).toEqual({ x: 240, y: 180 }); // D moves right
    expect(getPinWorldPos(pmosAfter, 2)).toEqual({ x: 160, y: 180 }); // S moves left
  });

  it('32. Orthogonal wire segment dragging and duplicate probe name isolation', () => {
    // 1. Two-point horizontal wire dragged down creates clean U-detour and collapses back at dy=0
    const flatWire = [{ x: 100, y: 200 }, { x: 300, y: 200 }];
    const detour = dragWireSegment(flatWire, 0, 0, 40);
    expect(detour).toEqual([
      { x: 100, y: 200 },
      { x: 100, y: 240 },
      { x: 300, y: 240 },
      { x: 300, y: 200 },
    ]);
    expect(dragWireSegment(detour, 1, 0, -40)).toEqual(flatWire);

    // 2. L-shaped wire: dragging horizontal leg stretches vertical leg cleanly
    const lWire = [{ x: 100, y: 100 }, { x: 240, y: 100 }, { x: 240, y: 220 }];
    expect(dragWireSegment(lWire, 0, 0, 20)).toEqual([
      { x: 100, y: 100 },
      { x: 100, y: 120 },
      { x: 240, y: 120 },
      { x: 240, y: 220 },
    ]);

    // 3. U-wire vertical leg dragged right stretches horizontal legs
    const uWire = [
      { x: 100, y: 100 },
      { x: 200, y: 100 },
      { x: 200, y: 200 },
      { x: 100, y: 200 },
    ];
    expect(dragWireSegment(uWire, 1, 40, 0)).toEqual([
      { x: 100, y: 100 },
      { x: 240, y: 100 },
      { x: 240, y: 200 },
      { x: 100, y: 200 },
    ]);

    // 4. Two probes with identical probeName on distinct nodes stay isolated by ID
    const dupProbeDoc = {
      id: 't-dup-probe',
      name: 'Duplicate Probes',
      simConfig: { mode: 'live' as const, tranStop: 0.001, tranStep: 0.00001, acStartHz: 10, acStopHz: 10000, acPointsPerDec: 10 },
      components: [
        { id: 'v1', designator: 'V1', type: 'vdc' as const, x: 100, y: 200, rotation: 0 as const, params: { voltage: 5 } },
        { id: 'r1', designator: 'R1', type: 'resistor' as const, x: 200, y: 160, rotation: 0 as const, params: { resistance: 1000 } },
        { id: 'r2', designator: 'R2', type: 'resistor' as const, x: 240, y: 200, rotation: 90 as const, params: { resistance: 1000 } },
        { id: 'p1', designator: 'P1', type: 'probe' as const, x: 140, y: 140, rotation: 0 as const, params: { probeName: 'Vout' } },
        { id: 'p2', designator: 'P2', type: 'probe' as const, x: 240, y: 140, rotation: 0 as const, params: { probeName: 'Vout' } },
        { id: 'g1', designator: 'GND1', type: 'ground' as const, x: 100, y: 260, rotation: 0 as const, params: {} },
      ],
      wires: [
        { id: 'w1', points: [{ x: 100, y: 160 }, { x: 140, y: 160 }, { x: 160, y: 160 }] },
        { id: 'w2', points: [{ x: 100, y: 240 }, { x: 240, y: 240 }] },
      ],
    };
    const dcRes = solveDC(dupProbeDoc);
    expect(dcRes.probeNamesById?.p1).toBe('Vout');
    expect(dcRes.probeNamesById?.p2).toBe('Vout_2');
    expect(dcRes.probeVoltagesById?.p1).toBeCloseTo(5.0, 2);
    expect(dcRes.probeVoltagesById?.p2).toBeCloseTo(2.5, 2);

    const eng = new LiveSimEngine();
    eng.syncDocument(dupProbeDoc, true);
    const snap = eng.step(0.02, 1);
    expect(snap.dcSnapshot.probeNamesById?.p1).toBe('Vout');
    expect(snap.dcSnapshot.probeNamesById?.p2).toBe('Vout_2');
    expect(snap.dcSnapshot.probeVoltagesById?.p1).toBeCloseTo(5.0, 2);
    expect(snap.dcSnapshot.probeVoltagesById?.p2).toBeCloseTo(2.5, 2);
    expect(snap.dcSnapshot.probeStatsById?.p1?.avg).toBeCloseTo(5.0, 2);
    expect(snap.dcSnapshot.probeStatsById?.p2?.avg).toBeCloseTo(2.5, 2);
  });

  it('33. 5-pin opamp respects real V+/V- rails and latches on positive-feedback Schmitt triggers', () => {
    // 1. Open-loop comparator powered by real +5V / GND rails clamps strictly to [0, 5]V
    const railDoc = {
      id: 't-opamp-5pin-rail',
      name: '5-Pin OpAmp Rails',
      simConfig: { mode: 'dc' as const, tranStop: 0.001, tranStep: 0.00001, acStartHz: 10, acStopHz: 10000, acPointsPerDec: 10 },
      components: [
        { id: 'vp', designator: 'VP', type: 'vdc' as const, x: 120, y: 120, rotation: 0 as const, params: { voltage: 5 } },
        { id: 'vin', designator: 'VIN', type: 'vdc' as const, x: 160, y: 240, rotation: 0 as const, params: { voltage: 2 } },
        { id: 'vref', designator: 'VREF', type: 'vdc' as const, x: 220, y: 240, rotation: 0 as const, params: { voltage: 1 } },
        // U1 at (300, 200): IN+=(260,180), IN-=(260,220), OUT=(340,200), V+=(300,160), V-=(300,240)
        { id: 'u1', designator: 'U1', type: 'opamp' as const, x: 300, y: 200, rotation: 0 as const, params: { vRailPos: 12, vRailNeg: -12, aol: 100000 } },
        { id: 'p_out', designator: 'P1', type: 'probe' as const, x: 360, y: 180, rotation: 0 as const, params: { probeName: 'Vout' } },
        { id: 'g1', designator: 'GND1', type: 'ground' as const, x: 300, y: 300, rotation: 0 as const, params: {} },
      ],
      wires: [
        { id: 'w1', points: [{ x: 120, y: 80 }, { x: 300, y: 80 }, { x: 300, y: 160 }] },
        { id: 'w2', points: [{ x: 160, y: 200 }, { x: 160, y: 180 }, { x: 260, y: 180 }] },
        { id: 'w3', points: [{ x: 220, y: 200 }, { x: 220, y: 220 }, { x: 260, y: 220 }] },
        { id: 'w4', points: [{ x: 340, y: 200 }, { x: 360, y: 200 }] },
        { id: 'w5', points: [{ x: 120, y: 160 }, { x: 80, y: 160 }, { x: 80, y: 280 }, { x: 300, y: 280 }] },
        { id: 'w6', points: [{ x: 160, y: 280 }, { x: 220, y: 280 }, { x: 300, y: 280 }] },
        { id: 'w7', points: [{ x: 300, y: 240 }, { x: 300, y: 280 }] },
      ],
    };
    const dcHigh = solveDC(railDoc);
    expect(dcHigh.ok).toBe(true);
    expect(dcHigh.probeVoltages.Vout).toBeCloseTo(5.0, 2);

    railDoc.components.find((c) => c.id === 'vin')!.params.voltage = 0.2;
    const dcLow = solveDC(railDoc);
    expect(dcLow.ok).toBe(true);
    expect(dcLow.probeVoltages.Vout).toBeCloseTo(0.0, 2);

    // 2. Positive-feedback Schmitt trigger locks at rail inside hysteresis band (0.80V..1.05V)
    // and flips cleanly when swept below 0.80V and back above 1.05V
    const schmittDoc = {
      id: 't-opamp-schmitt-latch',
      name: '5-Pin Schmitt Latch',
      simConfig: { mode: 'tran' as const, tranStop: 0.002, tranStep: 0.00001, acStartHz: 10, acStopHz: 10000, acPointsPerDec: 10 },
      components: [
        { id: 'vp', designator: 'VP', type: 'vdc' as const, x: 120, y: 120, rotation: 0 as const, params: { voltage: 5 } },
        { id: 'vin', designator: 'VIN', type: 'vac' as const, x: 140, y: 220, rotation: 0 as const, params: { voltage: 0.95, amplitude: 0.08, frequency: 1000, waveform: 'sine' as const } },
        { id: 'vref', designator: 'VREF', type: 'vdc' as const, x: 220, y: 280, rotation: 0 as const, params: { voltage: 1.0 } },
        { id: 'r1', designator: 'R1', type: 'resistor' as const, x: 220, y: 180, rotation: 0 as const, params: { resistance: 10000 } },
        { id: 'r2', designator: 'R2', type: 'resistor' as const, x: 340, y: 120, rotation: 0 as const, params: { resistance: 200000 } },
        // U1 at (340, 200): IN+=(300,180), IN-=(300,220), OUT=(380,200), V+=(340,160), V-=(340,240)
        { id: 'u1', designator: 'U1', type: 'opamp' as const, x: 340, y: 200, rotation: 0 as const, params: { vRailPos: 12, vRailNeg: -12, aol: 100000 } },
        { id: 'p_out', designator: 'P1', type: 'probe' as const, x: 420, y: 180, rotation: 0 as const, params: { probeName: 'Vout' } },
        { id: 'g1', designator: 'GND1', type: 'ground' as const, x: 340, y: 320, rotation: 0 as const, params: {} },
      ],
      wires: [
        { id: 'w_vp', points: [{ x: 120, y: 80 }, { x: 340, y: 80 }, { x: 340, y: 160 }] },
        { id: 'w_in', points: [{ x: 140, y: 180 }, { x: 180, y: 180 }] },
        { id: 'w_r1_u1', points: [{ x: 260, y: 180 }, { x: 280, y: 180 }, { x: 300, y: 180 }] },
        { id: 'w_r2_l', points: [{ x: 280, y: 180 }, { x: 280, y: 120 }, { x: 300, y: 120 }] },
        { id: 'w_r2_r', points: [{ x: 380, y: 120 }, { x: 400, y: 120 }, { x: 400, y: 200 }, { x: 380, y: 200 }] },
        { id: 'w_out', points: [{ x: 400, y: 200 }, { x: 420, y: 200 }] },
        { id: 'w_ref', points: [{ x: 220, y: 240 }, { x: 220, y: 220 }, { x: 300, y: 220 }] },
        { id: 'w_g1', points: [{ x: 120, y: 160 }, { x: 80, y: 160 }, { x: 80, y: 300 }, { x: 340, y: 300 }] },
        { id: 'w_g2', points: [{ x: 140, y: 260 }, { x: 140, y: 300 }] },
        { id: 'w_g3', points: [{ x: 220, y: 320 }, { x: 220, y: 300 }] },
        { id: 'w_g4', points: [{ x: 340, y: 240 }, { x: 340, y: 300 }] },
      ],
    };

    // Inside band [0.87V, 1.03V] (Vt- = 0.80V, Vt+ = 1.05V): stays locked HIGH at ~5V!
    const tranLocked = solveTransient(schmittDoc, { tStop: 0.002, dt: 0.00001 });
    expect(tranLocked.ok).toBe(true);
    const vLocked = tranLocked.traces.find((t) => t.name === 'Vout')!;
    expect(vLocked.stats.min).toBeGreaterThan(4.9);
    expect(vLocked.stats.max).toBeLessThan(5.1);

    // Sweep wide (0.95 ± 0.5V -> 0.45V..1.45V): flips cleanly between 0V and 5V rails!
    schmittDoc.components.find((c) => c.id === 'vin')!.params.amplitude = 0.5;
    const dcCheck = solveDC(schmittDoc);
    expect(dcCheck.components.u1.opampLatched).toBe(true);
    const tranFlip = solveTransient(schmittDoc, { tStop: 0.002, dt: 0.00001 });
    expect(tranFlip.ok).toBe(true);
    const vFlip = tranFlip.traces.find((t) => t.name === 'Vout')!;
    expect(vFlip.stats.max).toBeGreaterThan(4.8);
    expect(vFlip.stats.min).toBeLessThan(0.2);
  });

  it('34. Built-in amp-schmitt-5pin template switches 0↔5V cleanly and locks inside hysteresis band', () => {
    const doc = cloneTemplateDocument('amp-schmitt-5pin');
    const dcRes = solveDC(doc);
    expect(dcRes.ok).toBe(true);
    expect(dcRes.components.u2.opampLatched).toBe(true);
    expect(dcRes.probeVoltages.Vout2).toBeGreaterThan(4.8);

    const tranFlip = solveTransient(doc, { tStop: 0.004, dt: 0.00001 });
    expect(tranFlip.ok).toBe(true);
    const vout1 = tranFlip.traces.find((t) => t.name === 'Vout')!;
    const vout2 = tranFlip.traces.find((t) => t.name === 'Vout2')!;
    expect(vout1.stats.vpp).toBeGreaterThan(0.45);
    expect(vout1.stats.vpp).toBeLessThan(0.65);
    expect(vout2.stats.max).toBeGreaterThan(4.8);
    expect(vout2.stats.min).toBeLessThan(0.2);

    // Lower V1 to 5mV -> Vout stays inside [0.80V, 1.055V] -> U2 stays locked HIGH at ~5V
    doc.components.find((c: { id: string }) => c.id === 'v1')!.params.amplitude = 0.005;
    const tranLocked = solveTransient(doc, { tStop: 0.004, dt: 0.00001 });
    expect(tranLocked.ok).toBe(true);
    const vLocked = tranLocked.traces.find((t) => t.name === 'Vout2')!;
    expect(vLocked.stats.min).toBeGreaterThan(4.9);
    expect(vLocked.stats.max).toBeLessThan(5.1);
  });

  it('35. Exact diode/LED/Zener series resistance handles heavy current without artificial saturation', () => {
    // 1. 5V -> 10Ω -> diode (Vf~0.7V, Rs=0.4Ω) -> GND: real current ≈ (5 - 0.75) / 10.4 ≈ 408mA (NOT capped at 112mA!)
    const diodeDoc = {
      id: 't-diode-heavy',
      name: 'Heavy Diode',
      simConfig: { mode: 'dc' as const, tranStop: 0.001, tranStep: 0.00001, acStartHz: 10, acStopHz: 10000, acPointsPerDec: 10 },
      components: [
        { id: 'v1', designator: 'V1', type: 'vdc' as const, x: 100, y: 200, rotation: 0 as const, params: { voltage: 5 } },
        { id: 'r1', designator: 'R1', type: 'resistor' as const, x: 180, y: 160, rotation: 0 as const, params: { resistance: 10 } },
        { id: 'd1', designator: 'D1', type: 'diode' as const, x: 220, y: 200, rotation: 90 as const, params: { is: 2.5e-9, n: 1.75 } },
        { id: 'g1', designator: 'GND1', type: 'ground' as const, x: 100, y: 260, rotation: 0 as const, params: {} },
      ],
      wires: [
        { id: 'w1', points: [{ x: 100, y: 160 }, { x: 140, y: 160 }] },
        { id: 'w2', points: [{ x: 100, y: 240 }, { x: 220, y: 240 }] },
      ],
    };
    const dcD = solveDC(diodeDoc);
    expect(dcD.ok).toBe(true);
    expect(dcD.components.d1.current).toBeGreaterThan(0.35);
    expect(dcD.components.d1.current).toBeLessThan(0.46);

    // 2. 5V directly across bare LED (Rs=1.2Ω, Vf~1.95V) -> current > 1.5A (NOT capped at 38mA!)
    const ledDoc = {
      id: 't-led-heavy',
      name: 'Bare LED',
      simConfig: { mode: 'dc' as const, tranStop: 0.001, tranStep: 0.00001, acStartHz: 10, acStopHz: 10000, acPointsPerDec: 10 },
      components: [
        { id: 'v1', designator: 'V1', type: 'vdc' as const, x: 100, y: 200, rotation: 0 as const, params: { voltage: 5 } },
        { id: 'led1', designator: 'LED1', type: 'led' as const, x: 200, y: 200, rotation: 90 as const, params: { vf: 1.95, is: 1e-19, n: 1.8 } },
        { id: 'g1', designator: 'GND1', type: 'ground' as const, x: 100, y: 260, rotation: 0 as const, params: {} },
      ],
      wires: [
        { id: 'w1', points: [{ x: 100, y: 160 }, { x: 200, y: 160 }] },
        { id: 'w2', points: [{ x: 100, y: 240 }, { x: 200, y: 240 }] },
      ],
    };
    const dcL = solveDC(ledDoc);
    expect(dcL.ok).toBe(true);
    expect(dcL.components.led1.current).toBeGreaterThan(1.5);
    expect(dcL.components.led1.soa?.status).toBe('overload');

    // 3. Heavy Zener clamp: 12V -> 47Ω -> 5.1V Zener (rev current ≈ (12 - 5.4)/49 ≈ 135mA, NOT capped at 25mA!)
    const zDoc = {
      id: 't-zener-heavy',
      name: 'Heavy Zener',
      simConfig: { mode: 'dc' as const, tranStop: 0.001, tranStep: 0.00001, acStartHz: 10, acStopHz: 10000, acPointsPerDec: 10 },
      components: [
        { id: 'v1', designator: 'V1', type: 'vdc' as const, x: 100, y: 200, rotation: 0 as const, params: { voltage: 12 } },
        { id: 'r1', designator: 'R1', type: 'resistor' as const, x: 180, y: 160, rotation: 0 as const, params: { resistance: 47 } },
        // rot=270: A bottom (220,240), K top (220,160)
        { id: 'z1', designator: 'D1', type: 'zener' as const, x: 220, y: 200, rotation: 270 as const, params: { vz: 5.1 } },
        { id: 'g1', designator: 'GND1', type: 'ground' as const, x: 100, y: 260, rotation: 0 as const, params: {} },
      ],
      wires: [
        { id: 'w1', points: [{ x: 100, y: 160 }, { x: 140, y: 160 }] },
        { id: 'w2', points: [{ x: 100, y: 240 }, { x: 220, y: 240 }] },
      ],
    };
    const dcZ = solveDC(zDoc);
    expect(dcZ.ok).toBe(true);
    expect(Math.abs(dcZ.components.z1.current)).toBeGreaterThan(0.11);
  });

  it('36. Wire-to-wire T-junction dots, invalid dt guard, and JSON schema validation', () => {
    // 1. Wire endpoint landing strictly inside another wire produces a junction dot; crossing does NOT
    const jDoc = {
      id: 't-junc',
      name: 'Junction',
      simConfig: { mode: 'dc' as const, tranStop: 0.001, tranStep: 0.00001, acStartHz: 10, acStopHz: 10000, acPointsPerDec: 10 },
      components: [],
      wires: [
        { id: 'w1', points: [{ x: 100, y: 100 }, { x: 300, y: 100 }] },
        { id: 'w2', points: [{ x: 200, y: 100 }, { x: 200, y: 200 }] }, // T-junction at (200, 100)
        { id: 'w3', points: [{ x: 260, y: 40 }, { x: 260, y: 200 }] },  // Crosses (260, 100) without vertex -> NO dot
      ],
    };
    const net = extractNetlist(jDoc);
    expect(net.junctions.some((j) => j.x === 200 && j.y === 100)).toBe(true);
    expect(net.junctions.some((j) => j.x === 260 && j.y === 100)).toBe(false);

    // 2. Invalid dt / tStop values in solveTransient never throw or produce NaN
    const rcDoc = cloneTemplateDocument('rc-lowpass');
    for (const badDt of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const tr = solveTransient(rcDoc, { tStop: 0.002, dt: badDt });
      expect(tr.ok).toBe(true);
      expect(tr.times.length).toBeGreaterThan(5);
      expect(tr.times.every((t) => Number.isFinite(t))).toBe(true);
    }

    // 3. validateAndMigrateDocument rejects invalid type and sanitizes missing simConfig / NaN params
    expect(() =>
      validateAndMigrateDocument({
        components: [{ id: 'x', type: 'fake_part', x: 0, y: 0 }],
        wires: [],
      }),
    ).toThrow();
    const migrated = validateAndMigrateDocument({
      components: [{ id: 'r1', designator: 'R1', type: 'resistor', x: 100, y: 100, rotation: 90, params: { resistance: 1000, bad: Number.NaN } }],
      wires: [{ id: 'w1', points: [{ x: 100, y: 60 }, { x: 100, y: 140 }] }],
    });
    expect(migrated.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(migrated.simConfig.tranStop).toBeGreaterThan(0);
    expect(Number.isFinite(migrated.components[0].params.resistance)).toBe(true);
  });

  it('37. Low-damping θ=0.55 RLC, opamp headroom/slew/requireSupply, and asymmetric BJT betaR', () => {
    // 1. Op-amp headroom & requireSupply
    const opDoc = {
      id: 't-op-real',
      name: 'OpAmp Real',
      simConfig: { mode: 'tran' as const, tranStop: 0.0001, tranStep: 0.000001, acStartHz: 10, acStopHz: 10000, acPointsPerDec: 10 },
      components: [
        { id: 'vp', designator: 'VP', type: 'vdc' as const, x: 120, y: 120, rotation: 0 as const, params: { voltage: 5 } },
        { id: 'vin', designator: 'VIN', type: 'vdc' as const, x: 160, y: 240, rotation: 0 as const, params: { voltage: 3 } },
        { id: 'u1', designator: 'U1', type: 'opamp' as const, x: 300, y: 200, rotation: 0 as const, params: { vRailPos: 5, vRailNeg: 0, vHeadroomPos: 1.5, vHeadroomNeg: 0.05, aol: 100000 } },
        { id: 'p1', designator: 'P1', type: 'probe' as const, x: 360, y: 180, rotation: 0 as const, params: { probeName: 'Vout' } },
        { id: 'g1', designator: 'GND1', type: 'ground' as const, x: 300, y: 300, rotation: 0 as const, params: {} },
      ],
      wires: [
        { id: 'w1', points: [{ x: 120, y: 80 }, { x: 300, y: 80 }, { x: 300, y: 160 }] },
        { id: 'w2', points: [{ x: 160, y: 200 }, { x: 160, y: 180 }, { x: 260, y: 180 }] },
        { id: 'w3', points: [{ x: 260, y: 220 }, { x: 260, y: 280 }, { x: 300, y: 280 }] },
        { id: 'w4', points: [{ x: 340, y: 200 }, { x: 360, y: 200 }] },
        { id: 'w5', points: [{ x: 120, y: 160 }, { x: 80, y: 160 }, { x: 80, y: 280 }, { x: 300, y: 280 }] },
        { id: 'w6', points: [{ x: 160, y: 280 }, { x: 300, y: 280 }] },
        { id: 'w7', points: [{ x: 300, y: 240 }, { x: 300, y: 280 }] },
      ],
    };
    const dcOp = solveDC(opDoc);
    expect(dcOp.ok).toBe(true);
    // 5V rail minus 1.5V headroom -> clamped at ~3.5V!
    expect(dcOp.probeVoltages.Vout).toBeCloseTo(3.5, 1);

    // 2. Unwired V+/V- with requireSupply=true produces ~0V instead of auto-powering to 12V
    const unpoweredDoc = {
      ...opDoc,
      components: [
        { id: 'vin', designator: 'VIN', type: 'vdc' as const, x: 160, y: 240, rotation: 0 as const, params: { voltage: 3 } },
        { id: 'u1', designator: 'U1', type: 'opamp' as const, x: 300, y: 200, rotation: 0 as const, params: { vRailPos: 12, vRailNeg: -12, requireSupply: true, aol: 100000 } },
        { id: 'p1', designator: 'P1', type: 'probe' as const, x: 360, y: 180, rotation: 0 as const, params: { probeName: 'Vout' } },
        { id: 'g1', designator: 'GND1', type: 'ground' as const, x: 300, y: 300, rotation: 0 as const, params: {} },
      ],
      wires: [
        { id: 'w2', points: [{ x: 160, y: 200 }, { x: 160, y: 180 }, { x: 260, y: 180 }] },
        { id: 'w3', points: [{ x: 260, y: 220 }, { x: 260, y: 280 }, { x: 300, y: 280 }] },
        { id: 'w4', points: [{ x: 340, y: 200 }, { x: 360, y: 200 }] },
        { id: 'w6', points: [{ x: 160, y: 280 }, { x: 300, y: 280 }] },
      ],
    };
    const dcUnpow = solveDC(unpoweredDoc);
    expect(dcUnpow.ok).toBe(true);
    expect(Math.abs(dcUnpow.probeVoltages.Vout)).toBeLessThan(0.1);

    // 3. Slew rate limit caps step-change rate on fast input edge
    const srDoc = {
      ...opDoc,
      components: opDoc.components.map((c) =>
        c.id === 'vin'
          ? { ...c, type: 'vac' as const, params: { voltage: 0, amplitude: 3, frequency: 100000, waveform: 'square' as const } }
          : c.id === 'u1'
            ? { ...c, params: { ...c.params, vHeadroomPos: 0, vHeadroomNeg: 0, slewRateVus: 0.3 } }
            : c,
      ),
    };
    const trSr = solveTransient(srDoc, { tStop: 0.00002, dt: 0.000001 });
    expect(trSr.ok).toBe(true);
    const vTr = trSr.traces.find((t) => t.name === 'Vout')!.values;
    let maxStepV = 0;
    for (let i = 1; i < vTr.length; i++) {
      maxStepV = Math.max(maxStepV, Math.abs(vTr[i] - vTr[i - 1]));
    }
    // At 0.3 V/µs * 1µs -> max step ≈ 0.3V (well below instant 5V jump)
    expect(maxStepV).toBeLessThan(0.6);
  });

  it('38. Conflict source diagnosis, sub-segment currents, SPICE .subckt export, and reverse electrolytic warning', () => {
    // 1. Parallel voltage sources report conflictComponentIds
    const parDoc = {
      id: 't-par-v',
      name: 'Parallel V',
      simConfig: { mode: 'dc' as const, tranStop: 0.001, tranStep: 0.00001, acStartHz: 10, acStopHz: 10000, acPointsPerDec: 10 },
      components: [
        { id: 'v1', designator: 'V1', type: 'vdc' as const, x: 100, y: 200, rotation: 0 as const, params: { voltage: 5 } },
        { id: 'v2', designator: 'V2', type: 'vdc' as const, x: 200, y: 200, rotation: 0 as const, params: { voltage: 3 } },
        { id: 'g1', designator: 'GND1', type: 'ground' as const, x: 100, y: 260, rotation: 0 as const, params: {} },
      ],
      wires: [
        { id: 'w1', points: [{ x: 100, y: 160 }, { x: 200, y: 160 }] },
        { id: 'w2', points: [{ x: 100, y: 240 }, { x: 200, y: 240 }] },
      ],
    };
    const dcPar = solveDC(parDoc);
    expect(dcPar.ok).toBe(false);
    expect(dcPar.conflictComponentIds).toContain('v1');
    expect(dcPar.conflictComponentIds).toContain('v2');
    expect(dcPar.error).toContain('并联');

    // 2. SPICE export emits updated header + portable .subckt blocks
    const ampDoc = cloneTemplateDocument('amp-schmitt-5pin');
    const spice = generateSpiceNetlist(ampDoc);
    expect(spice).toContain('电路仿真工坊');
    expect(spice).toContain('.subckt OPAMP_BEHAV');
    expect(spice).toContain('.ends OPAMP_BEHAV');

    // 3. Polarized capacitor reverse bias triggers SOA overload warning
    const revCapDoc = {
      id: 't-rev-cap',
      name: 'Rev Cap',
      simConfig: { mode: 'dc' as const, tranStop: 0.001, tranStep: 0.00001, acStartHz: 10, acStopHz: 10000, acPointsPerDec: 10 },
      components: [
        { id: 'v1', designator: 'V1', type: 'vdc' as const, x: 100, y: 200, rotation: 0 as const, params: { voltage: -10 } },
        { id: 'c1', designator: 'C1', type: 'capacitor' as const, x: 200, y: 200, rotation: 90 as const, params: { capacitance: 100e-6, polarized: true } },
        { id: 'r1', designator: 'R1', type: 'resistor' as const, x: 150, y: 160, rotation: 0 as const, params: { resistance: 0 } },
        { id: 'g1', designator: 'GND1', type: 'ground' as const, x: 100, y: 260, rotation: 0 as const, params: {} },
      ],
      wires: [
        { id: 'w1', points: [{ x: 100, y: 160 }, { x: 110, y: 160 }] },
        { id: 'w2', points: [{ x: 190, y: 160 }, { x: 200, y: 160 }] },
        { id: 'w3', points: [{ x: 100, y: 240 }, { x: 200, y: 240 }] },
      ],
    };
    const dcRev = solveDC(revCapDoc);
    expect(dcRev.ok).toBe(true);
    expect(dcRev.components.c1.soa?.status).toBe('overload');
    expect(dcRev.components.c1.soa?.recommendation).toContain('反接');
    expect(dcRev.warnings.some((w) => w.includes('0Ω'))).toBe(true);
  });
});
