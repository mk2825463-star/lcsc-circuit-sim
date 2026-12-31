import type { LcscPart } from '../types/circuit';
import { classifyPart, inferIcSupply, inferMaxPowerW } from '../lcsc/parser';

/**
 * RFC-4180 compliant CSV parser handling UTF-8 BOM, CRLF/LF newlines, quoted
 * fields, commas inside quotes, and escaped double quotes (`""`).
 */
export function parseCsvRows(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (src[i + 1] === '\n') i += 1;
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((c) => c.length > 0)) rows.push(row);
  }
  return rows;
}

function findColumnIndex(headers: string[], patterns: RegExp[]): number {
  const normalized = headers.map((h) => h.trim().toLowerCase());
  for (const pat of patterns) {
    const idx = normalized.findIndex((h) => pat.test(h));
    if (idx >= 0) return idx;
  }
  return -1;
}

function parsePrice(raw: string): number {
  if (!raw) return 0;
  const cleaned = raw.replace(/[^0-9.,-]/g, '').replace(/,/g, '');
  const n = Number.parseFloat(cleaned);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

export interface BomImportResult {
  parts: LcscPart[];
  skipped: number;
}

/**
 * Parses Mouser, DigiKey, JLCPCB/LCSC, and Circuit Studio BOM CSV exports into
 * ready-to-simulate LcscPart entries.
 */
export function parseBomCsv(csvText: string): BomImportResult {
  const rows = parseCsvRows(csvText);
  if (rows.length < 2) {
    return { parts: [], skipped: 0 };
  }

  const headers = rows[0];
  const mpnIdx = findColumnIndex(headers, [
    /^manufacturer\s*part/i,
    /^mfr\.?\s*part/i,
    /^mpn$/i,
    /^型号$/,
    /^part\s*number$/i,
  ]);
  const descIdx = findColumnIndex(headers, [/^description$/i, /^名称$/, /^comment$/i, /^product$/i]);
  const valueIdx = findColumnIndex(headers, [/^value$/i, /^值$/]);
  const pkgIdx = findColumnIndex(headers, [/^package$/i, /^footprint$/i, /^封装$/, /^case/i]);
  const lcscIdx = findColumnIndex(headers, [/^lcsc/i, /^立创编号$/, /^jlc/i]);
  const mfrIdx = findColumnIndex(headers, [/^manufacturer$/i, /^mfr$/i, /^brand$/i, /^品牌$/]);
  const catIdx = findColumnIndex(headers, [/^category$/i, /^type$/i, /^分类$/]);
  const priceIdx = findColumnIndex(headers, [/unit\s*price/i, /^price/i, /^单价/, /参考单价/]);
  const headerPriceText = priceIdx >= 0 ? headers[priceIdx].toLowerCase() : '';
  const isUsdPrice = headerPriceText.includes('usd') || headerPriceText.includes('$');

  const parts: LcscPart[] = [];
  const seen = new Set<string>();
  let skipped = 0;

  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const mpn = (mpnIdx >= 0 ? r[mpnIdx] : '') || (lcscIdx >= 0 ? r[lcscIdx] : '') || (valueIdx >= 0 ? r[valueIdx] : '');
    const desc = (descIdx >= 0 ? r[descIdx] : '') || (valueIdx >= 0 ? r[valueIdx] : '');
    const value = valueIdx >= 0 ? r[valueIdx] : '';
    const pkg = (pkgIdx >= 0 ? r[pkgIdx] : '') || 'SMD';
    const rawLcsc = lcscIdx >= 0 ? r[lcscIdx] : '';
    const manufacturer = (mfrIdx >= 0 ? r[mfrIdx] : '') || 'BOM Import';
    const category = catIdx >= 0 ? r[catIdx] : '';
    const rawPrice = priceIdx >= 0 ? r[priceIdx] : '';

    if (!mpn && !desc && !rawLcsc) {
      skipped += 1;
      continue;
    }

    const codeBase = (rawLcsc && /^C\d+$/i.test(rawLcsc.trim()))
      ? rawLcsc.trim().toUpperCase()
      : `BOM-${(mpn || desc).replace(/\s+/g, '-').slice(0, 24).toUpperCase()}`;

    if (seen.has(codeBase)) {
      skipped += 1;
      continue;
    }
    seen.add(codeBase);

    const combinedDesc = [value, desc, category].filter(Boolean).join(' ').trim();
    const classified = classifyPart(category, combinedDesc, mpn || desc);
    const parsedPrice = parsePrice(rawPrice);
    const priceIsUsd = isUsdPrice || rawPrice.includes('$');

    const simType = classified ? classified.simType : 'ic_generic';
    const partCategory = classified ? classified.category : 'mcu';
    const defaultParams = classified ? classified.params : inferIcSupply(`${category} ${combinedDesc} ${mpn}`);
    const displayName = classified ? `${classified.label} ${mpn || value}` : `${mpn || desc}`;

    parts.push({
      lcscCode: codeBase,
      mpn: mpn || codeBase,
      name: displayName.trim(),
      manufacturer,
      package: pkg,
      subcategory: category || (classified ? classified.label : 'BOM Import'),
      category: partCategory,
      description: combinedDesc || mpn,
      priceCny: priceIsUsd ? parsedPrice * 7.2 : parsedPrice,
      ...(priceIsUsd && parsedPrice > 0 ? { priceUsd: parsedPrice } : {}),
      stock: 0,
      maxPowerW: inferMaxPowerW(pkg, combinedDesc),
      simType,
      defaultParams,
      source: 'bom_import',
      estimated: classified ? classified.estimated : true,
    });
  }

  return { parts, skipped };
}
