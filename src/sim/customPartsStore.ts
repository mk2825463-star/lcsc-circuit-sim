import type { LcscPart } from '../types/circuit';

const STORAGE_KEY = 'circuit_studio_custom_parts';

export function loadCustomParts(): LcscPart[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LcscPart[]) : [];
  } catch {
    return [];
  }
}

export function saveCustomParts(parts: LcscPart[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(parts));
  } catch {
    // ignore quota errors
  }
}

export function mergeCustomParts(existing: LcscPart[], incoming: LcscPart[]): LcscPart[] {
  const byCode = new Map<string, LcscPart>();
  for (const p of existing) {
    byCode.set(p.lcscCode.toUpperCase(), p);
  }
  for (const p of incoming) {
    byCode.set(p.lcscCode.toUpperCase(), p);
  }
  const merged = Array.from(byCode.values());
  saveCustomParts(merged);
  return merged;
}

export function removeCustomPart(existing: LcscPart[], code: string): LcscPart[] {
  const target = code.toUpperCase();
  const next = existing.filter((p) => p.lcscCode.toUpperCase() !== target);
  saveCustomParts(next);
  return next;
}
