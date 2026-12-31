import { classifyPart, inferIcSupply, inferMaxPowerW } from './lcscParser.mjs';

const MOUSER_SEARCH_URL = 'https://api.mouser.com/api/v1/search/keyword';

function extractStock(raw) {
  const text = String(raw?.AvailabilityInStock ?? raw?.Availability ?? '');
  const m = text.match(/[\d,]+/);
  if (!m) return 0;
  const n = Number(m[0].replace(/,/g, ''));
  return Number.isFinite(n) ? n : 0;
}

function extractPriceUsd(raw) {
  const breaks = Array.isArray(raw?.PriceBreaks) ? raw.PriceBreaks : [];
  if (breaks.length === 0) return 0;
  const first = breaks[0]?.Price;
  if (first === undefined || first === null) return 0;
  const n = Number.parseFloat(String(first).replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

function extractPackage(raw) {
  const attrs = Array.isArray(raw?.ProductAttributes) ? raw.ProductAttributes : [];
  for (const a of attrs) {
    const name = String(a?.AttributeName ?? '').toLowerCase();
    if (name.includes('package') || name.includes('case')) {
      const val = String(a?.AttributeValue ?? '').trim();
      if (val) return val;
    }
  }
  return 'SMD';
}

/**
 * Normalizes a Mouser Search API v1 Part record into the simulator's LcscPart shape.
 */
export function normalizeMouserPart(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const mouserPn = String(raw.MouserPartNumber ?? '').trim();
  const mpn = String(raw.ManufacturerPartNumber ?? mouserPn).trim();
  if (!mpn && !mouserPn) return null;

  const manufacturer = String(raw.Manufacturer ?? 'Mouser').trim();
  const category = String(raw.Category ?? '').trim();
  const desc = String(raw.Description ?? '').trim();
  const pkg = extractPackage(raw);
  const stock = extractStock(raw);
  const priceUsd = extractPriceUsd(raw);
  const datasheetUrl = raw.DataSheetUrl ? String(raw.DataSheetUrl) : undefined;
  const mouserUrl = raw.ProductDetailUrl ? String(raw.ProductDetailUrl) : undefined;

  const classified = classifyPart(category, desc, mpn);
  const simType = classified ? classified.simType : 'ic_generic';
  const partCategory = classified ? classified.category : 'mcu';
  const defaultParams = classified ? classified.params : inferIcSupply(`${category} ${desc} ${mpn}`);
  const displayName = classified ? `${mpn} · ${category || classified.label}` : `${mpn}${category ? ` (${category})` : ''}`;

  return {
    lcscCode: mouserPn || mpn,
    mpn,
    name: displayName,
    manufacturer,
    package: pkg,
    subcategory: category || (classified ? classified.label : 'Mouser Part'),
    category: partCategory,
    description: desc || mpn,
    priceUsd,
    priceCny: Number((priceUsd * 7.2).toFixed(4)),
    stock,
    stockStatus: stock > 0 ? '有货' : '无货',
    maxPowerW: inferMaxPowerW(pkg, desc),
    simType,
    defaultParams,
    datasheetUrl,
    mouserUrl,
    source: 'mouser',
    estimated: classified ? classified.estimated : true,
  };
}

/**
 * Searches Mouser Electronics API v1 by keyword/MPN using a user-supplied API key.
 * Throws if the request fails or Mouser reports API errors.
 */
export async function searchMouserParts(keyword, apiKey, limit = 30) {
  const q = String(keyword ?? '').trim();
  if (!q) return [];
  if (!apiKey) {
    throw new Error('Missing Mouser API Key');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const url = `${MOUSER_SEARCH_URL}?apiKey=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        SearchByKeywordRequest: {
          keyword: q,
          records: Math.max(1, Math.min(50, Number(limit) || 30)),
          startingRecord: 0,
          searchOptions: 'None',
          searchWithYourSignUpLanguage: 'English',
        },
      }),
    });
    if (!res.ok) {
      throw new Error(`Mouser HTTP ${res.status}`);
    }
    const data = await res.json();
    const errs = Array.isArray(data?.Errors) ? data.Errors : [];
    if (errs.length > 0 && errs[0]?.Message) {
      throw new Error(String(errs[0].Message));
    }
    const parts = Array.isArray(data?.SearchResults?.Parts) ? data.SearchResults.Parts : [];
    const out = [];
    for (const raw of parts) {
      const norm = normalizeMouserPart(raw);
      if (norm) out.push(norm);
    }
    return out;
  } finally {
    clearTimeout(timer);
  }
}
