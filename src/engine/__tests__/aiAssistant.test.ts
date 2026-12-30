import { describe, expect, it } from 'vitest';
import {
  applyParamPatches,
  buildCircuitAiContext,
  normalizeAiCircuitDocument,
  parseAiActionBlocks,
} from '../aiAssistant';
import { solveDC } from '../solver';
import type { CircuitDocument } from '../../types/circuit';

describe('AI circuit assistant engine', () => {
  const sampleDoc: CircuitDocument = {
    id: 'ai-sample',
    name: 'LED 限流测试',
    simConfig: {
      mode: 'live',
      tranStop: 0.005,
      tranStep: 0.00002,
      acStartHz: 10,
      acStopHz: 100000,
      acPointsPerDec: 20,
    },
    components: [
      { id: 'v1', designator: 'V1', type: 'vdc', x: 100, y: 200, rotation: 0, params: { voltage: 5 } },
      { id: 'r1', designator: 'R1', type: 'resistor', x: 200, y: 160, rotation: 0, params: { resistance: 1000 } },
      { id: 'g1', designator: 'GND1', type: 'ground', x: 100, y: 260, rotation: 0, params: {} },
    ],
    wires: [
      { id: 'w1', points: [{ x: 100, y: 160 }, { x: 160, y: 160 }] },
      { id: 'w2', points: [{ x: 240, y: 160 }, { x: 240, y: 240 }, { x: 100, y: 240 }] },
    ],
  };

  it('builds context including SPICE netlist and live telemetry', () => {
    const dc = solveDC(sampleDoc);
    const ctx = buildCircuitAiContext(sampleDoc, dc, null);
    expect(ctx).toContain('LED 限流测试');
    expect(ctx).toContain('R1');
    expect(ctx).toContain('SPICE 网表');
    expect(ctx).toContain('.op');
  });

  it('normalizes AI-generated circuit coordinates, hydrates LCSC parts, and validates DC solvability', () => {
    const res = normalizeAiCircuitDocument({
      name: 'AI 5V 分压',
      components: [
        { id: 'v1', type: 'vdc', x: 103, y: 197, rotation: 0, params: { voltage: 5 } },
        { id: 'r1', type: 'resistor', x: 201, y: 162, rotation: 0, params: { resistance: 1000 }, lcscCode: 'C21190' },
        { id: 'u_bad', type: 'not_a_real_part', x: 300, y: 200, rotation: 0, params: {} },
        { id: 'g1', type: 'ground', x: 100, y: 260, rotation: 0, params: {} },
      ],
      wires: [
        { id: 'w1', points: [{ x: 100, y: 160 }, { x: 160, y: 160 }] },
        { id: 'w2', points: [{ x: 240, y: 160 }, { x: 240, y: 240 }, { x: 100, y: 240 }] },
        { id: 'w_short', points: [{ x: 100, y: 160 }] },
      ],
    });
    expect(res).not.toBeNull();
    expect(res!.dcOk).toBe(true);
    expect(res!.circuit.components.length).toBe(3); // invalid type dropped
    expect(res!.circuit.components[0].x).toBe(100);
    expect(res!.circuit.components[0].y).toBe(200);
    expect(res!.circuit.components[1].lcsc?.lcscCode).toBe('C21190');
    expect(res!.circuit.wires.length).toBe(2); // 1-point wire dropped
  });

  it('parses circuit-action blocks and keeps malformed code blocks intact', () => {
    const md = [
      '建议将 R1 增大到 2.2kΩ。',
      '```circuit-action',
      '{"action":"patch_params","summary":"降低电流","patches":[{"designator":"R1","params":{"resistance":2200}}]}',
      '```',
      '同时推荐以下芯片：',
      '```circuit-action',
      '{"action":"recommend_parts","parts":[{"lcscCode":"c311983","mpn":"TPS54302DDCR","reason":"3A 降压"}]}',
      '```',
      '```json',
      '{broken json',
      '```',
    ].join('\n');

    const { displayText, actions } = parseAiActionBlocks(md);
    expect(actions.length).toBe(2);
    expect(actions[0].action).toBe('patch_params');
    expect(actions[1].action).toBe('recommend_parts');
    if (actions[1].action === 'recommend_parts') {
      expect(actions[1].parts[0].lcscCode).toBe('C311983');
    }
    expect(displayText).toContain('建议将 R1 增大到 2.2kΩ');
    expect(displayText).toContain('{broken json');
    expect(displayText).not.toContain('"patch_params"');
  });

  it('applies parameter patches case-insensitively', () => {
    const { nextDoc, applied } = applyParamPatches(sampleDoc, [
      { designator: 'r1', params: { resistance: 4700 } },
      { designator: 'MISSING', params: { resistance: 100 } },
    ]);
    expect(applied).toEqual(['R1']);
    expect(nextDoc.components.find((c) => c.designator === 'R1')?.params.resistance).toBe(4700);
  });
});
