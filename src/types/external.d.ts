declare module '*/mouserClient.mjs' {
  import type { LcscPart } from './circuit';
  export function normalizeMouserPart(raw: Record<string, unknown>): LcscPart | null;
  export function searchMouserParts(keyword: string, apiKey: string, limit?: number): Promise<LcscPart[]>;
}
