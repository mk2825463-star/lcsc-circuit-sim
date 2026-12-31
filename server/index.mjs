import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import {
  normalizeJlcRecord,
  normalizeLcscCode,
  normalizeOfficialMcpProduct,
  translateZhQueryToEn,
} from './lcscParser.mjs';
import {
  callMcpTool,
  getAuthStatus,
  handleOAuthCallback,
  logoutOAuth,
  startOAuthFlow,
} from './lcscMcpClient.mjs';
import { fetchAiModels, getAiStatus, runAiChat } from './aiClient.mjs';
import { searchMouserParts } from './mouserClient.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3001);
const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

const app = express();
app.use(cors());
app.use(express.json());

/** @type {Map<string, { ts: number, payload: unknown }>} */
const cache = new Map();

function setCache(key, payload) {
  if (cache.has(key)) {
    cache.delete(key);
  } else if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  cache.set(key, { ts: Date.now(), payload });
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function fetchJsonWithTimeout(url, timeoutMs = 4500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'LCSC-Circuit-Studio/1.0',
        Accept: 'application/json',
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function extractRawArray(data) {
  if (Array.isArray(data?.components)) return data.components;
  if (Array.isArray(data?.items)) return data.items;
  if (Array.isArray(data)) return data;
  return [];
}

async function fetchFromJlcApiSearch(enQuery, limit = 40) {
  const url = `https://jlcsearch.tscircuit.com/api/search?q=${encodeURIComponent(enQuery)}&limit=${limit}&full=true`;
  const data = await fetchJsonWithTimeout(url, 4500);
  return extractRawArray(data);
}

async function fetchFromJlcListJson(enQuery) {
  const url = `https://jlcsearch.tscircuit.com/components/list.json?search=${encodeURIComponent(enQuery)}&full=true`;
  const data = await fetchJsonWithTimeout(url, 4500);
  return extractRawArray(data);
}

async function fetchFromWmscDetail(code) {
  const normalizedCode = normalizeLcscCode(code);
  const url = `https://wmsc.lcsc.com/ftps/wm/product/detail?productCode=${encodeURIComponent(normalizedCode)}`;
  const data = await fetchJsonWithTimeout(url, 4500);
  const result = data?.result;
  if (!result || !result.productCode) return null;
  return normalizeJlcRecord(result, true);
}

/* ==================== HEALTH & OAUTH 2.0 ==================== */

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'lcsc-circuit-sim-proxy',
    providers: ['agent.szlcsc.com/mcp', 'jlcsearch.tscircuit.com', 'wmsc.lcsc.com', 'api.mouser.com'],
    oauth: getAuthStatus(),
    mouser: { serverConfigured: Boolean(process.env.MOUSER_API_KEY) },
    time: new Date().toISOString(),
  });
});

/* ==================== MOUSER SEARCH API ==================== */

app.get('/api/mouser/status', (_req, res) => {
  res.json({
    ok: true,
    serverConfigured: Boolean(process.env.MOUSER_API_KEY),
  });
});

app.get('/api/mouser/search', async (req, res) => {
  const q = String(req.query.q ?? '').trim();
  const limit = Math.max(1, Math.min(50, Number(req.query.limit) || 30));
  const headerKey = String(req.headers['x-mouser-api-key'] ?? '').trim();
  const apiKey = headerKey || String(process.env.MOUSER_API_KEY ?? '').trim();

  if (!apiKey) {
    res.status(401).json({
      ok: false,
      needsApiKey: true,
      error: 'Missing Mouser API Key',
    });
    return;
  }

  if (!q) {
    res.json({ ok: true, source: 'mouser', items: [] });
    return;
  }

  // Never include the API key inside the cache key
  const cacheKey = `mouser:${q.toLowerCase()}:${limit}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    res.json(cached.payload);
    return;
  }

  try {
    const items = await searchMouserParts(q, apiKey, limit);
    const payload = { ok: true, source: 'mouser', items };
    setCache(cacheKey, payload);
    res.json(payload);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(502).json({ ok: false, source: 'mouser', items: [], error: message });
  }
});

app.get('/api/lcsc/oauth/status', (_req, res) => {
  res.json({ ok: true, ...getAuthStatus() });
});

app.get('/api/lcsc/oauth/start', async (_req, res) => {
  try {
    const authUrl = await startOAuthFlow();
    res.redirect(authUrl);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).send(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><body style="background:#0b0f17;color:#f1f5f9;font-family:'Microsoft YaHei UI',sans-serif;padding:40px;text-align:center;"><h2>无法发起立创官方授权</h2><p>${escapeHtml(msg)}</p></body></html>`);
  }
});

app.get('/api/lcsc/oauth/callback', async (req, res) => {
  const code = String(req.query.code ?? '');
  const state = String(req.query.state ?? '');
  const error = String(req.query.error ?? '');

  if (error) {
    res.status(400).send(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><body style="background:#0b0f17;color:#f1f5f9;font-family:'Microsoft YaHei UI',sans-serif;padding:40px;text-align:center;"><h2 style="color:#fb7185;">授权已取消或失败</h2><p>${escapeHtml(error)}</p><button onclick="window.close()" style="margin-top:16px;padding:8px 20px;border-radius:6px;background:#334155;color:#fff;border:none;cursor:pointer;">关闭窗口</button></body></html>`);
    return;
  }

  try {
    await handleOAuthCallback(code, state);
    cache.clear();
    res.send(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>立创官方授权成功</title><body style="background:#0b0f17;color:#f1f5f9;font-family:'Microsoft YaHei UI',sans-serif;padding:48px;text-align:center;"><h2 style="color:#34d399;">✓ 立创商城官方授权成功</h2><p style="color:#cbd5e1;margin-top:12px;">已安全连接立创商城官方搜索、替代料与现货下单能力，本窗口将自动关闭。</p><script>if(window.opener){window.opener.postMessage({type:'lcsc-oauth-success'},'*');}setTimeout(()=>window.close(),1200);</script></body></html>`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(400).send(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><body style="background:#0b0f17;color:#f1f5f9;font-family:'Microsoft YaHei UI',sans-serif;padding:40px;text-align:center;"><h2 style="color:#fb7185;">授权回调处理失败</h2><p>${escapeHtml(msg)}</p><button onclick="window.close()" style="margin-top:16px;padding:8px 20px;border-radius:6px;background:#334155;color:#fff;border:none;cursor:pointer;">关闭窗口</button></body></html>`);
  }
});

app.post('/api/lcsc/oauth/logout', (_req, res) => {
  cache.clear();
  res.json({ ok: true, ...logoutOAuth() });
});

/* ==================== AI ASSISTANT PROXY (OpenAI-Compatible) ==================== */

app.get('/api/ai/status', (_req, res) => {
  res.json({ ok: true, ...getAiStatus() });
});

app.post('/api/ai/models', async (req, res) => {
  const result = await fetchAiModels(req.body);
  if (!result.ok) {
    res.status(result.status || 502).json({ ok: false, error: result.error });
    return;
  }
  res.json(result);
});

app.post('/api/ai/chat', async (req, res) => {
  const result = await runAiChat(req.body);
  if (!result.ok) {
    res.status(result.status || 502).json({ ok: false, error: result.error });
    return;
  }
  res.json(result);
});

/* ==================== OFFICIAL MCP + FALLBACK SEARCH ==================== */

app.get('/api/lcsc/search', async (req, res) => {
  const q = String(req.query.q ?? '').trim();
  const category = String(req.query.category ?? 'all').trim();
  const limit = Math.min(50, Math.max(1, Number(req.query.limit ?? 30) || 30));

  if (!q) {
    res.json({ ok: true, source: 'fallback', items: [] });
    return;
  }

  const auth = getAuthStatus();
  const cacheKey = `${auth.authorized ? 'official' : 'pub'}::${q.toLowerCase()}::${category}::${limit}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    res.json(cached.payload);
    return;
  }

  const errors = [];

  // 1. Official LCSC MCP search when OAuth authorized (native Chinese/English/params!)
  if (auth.authorized) {
    try {
      const mcp = await callMcpTool('search_components', {
        keyword: q.slice(0, 52),
        original_query: q,
        page_size: limit,
      });
      if (mcp.ok) {
        const list = mcp.result?.searchResult?.productRecordList ?? [];
        let officialItems = list
          .map((item) => normalizeOfficialMcpProduct(item))
          .filter(Boolean);
        if (category && category !== 'all') {
          const filtered = officialItems.filter((it) => it.category === category);
          if (filtered.length > 0) officialItems = filtered;
        }
        if (officialItems.length > 0) {
          const payload = { ok: true, source: 'official', items: officialItems.slice(0, limit) };
          setCache(cacheKey, payload);
          res.json(payload);
          return;
        }
      } else {
        errors.push(`official-mcp: ${mcp.msg || mcp.error || 'failed'}`);
      }
    } catch (err) {
      errors.push(`official-mcp: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // 2. Fallback: public wmsc (exact C-code) + jlcsearch mirror
  const isCode = /^C\d+$/i.test(q);
  const enQuery = isCode ? q.toUpperCase() : translateZhQueryToEn(q);
  const itemsByCode = new Map();

  if (isCode) {
    try {
      const detail = await fetchFromWmscDetail(q);
      if (detail) itemsByCode.set(detail.lcscCode, detail);
    } catch (err) {
      errors.push(`wmsc: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const rawByCode = new Map();
  if (enQuery && (!isCode || itemsByCode.size === 0)) {
    try {
      const apiRows = await fetchFromJlcApiSearch(enQuery, limit);
      for (const r of apiRows) {
        const code = normalizeLcscCode(r.lcsc ?? r.productCode);
        if (code && !rawByCode.has(code)) rawByCode.set(code, r);
      }
    } catch (err) {
      errors.push(`jlc-api: ${err instanceof Error ? err.message : String(err)}`);
    }

    if (rawByCode.size < 5) {
      try {
        const listRows = await fetchFromJlcListJson(enQuery);
        for (const r of listRows) {
          const code = normalizeLcscCode(r.lcsc ?? r.productCode);
          if (code && !rawByCode.has(code)) rawByCode.set(code, r);
        }
      } catch (err) {
        errors.push(`jlc-list: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  for (const r of rawByCode.values()) {
    const parsed = normalizeJlcRecord(r, true);
    if (parsed && !itemsByCode.has(parsed.lcscCode)) {
      itemsByCode.set(parsed.lcscCode, parsed);
    }
  }

  let items = Array.from(itemsByCode.values());
  if (category && category !== 'all') {
    const filtered = items.filter((it) => it.category === category);
    if (filtered.length > 0) items = filtered;
  }

  const source = items.length > 0 ? 'live' : 'fallback';
  const payload = {
    ok: true,
    source,
    items: items.slice(0, limit),
    ...(enQuery && enQuery.toLowerCase() !== q.toLowerCase() ? { translatedQuery: enQuery } : {}),
    ...(errors.length > 0 ? { notice: errors.join('; ') } : {}),
  };

  if (source === 'live') {
    setCache(cacheKey, payload);
  }
  res.json(payload);
});

app.get('/api/lcsc/part/:code', async (req, res) => {
  const code = normalizeLcscCode(req.params.code);
  if (!/^C\d+$/i.test(code)) {
    res.status(400).json({ ok: false, error: 'Invalid LCSC C-code' });
    return;
  }

  const auth = getAuthStatus();
  const cacheKey = `part::${auth.authorized ? 'official' : 'pub'}::${code}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    res.json(cached.payload);
    return;
  }

  // 1. Official MCP detail + datasheet info when authorized
  if (auth.authorized) {
    try {
      const [detailRes, dsRes] = await Promise.all([
        callMcpTool('get_component_detail', { product_code: code }),
        callMcpTool('get_datasheet_info', { product_code: code }),
      ]);
      if (detailRes.ok && detailRes.result) {
        const rec = detailRes.result.productRecord ?? detailRes.result;
        const paramList = detailRes.result.paramList ?? [];
        const paramMap = {};
        if (Array.isArray(paramList)) {
          for (const p of paramList) {
            const k = p?.paramName ?? p?.paramCode ?? p?.name;
            const v = p?.paramValue ?? p?.value;
            if (k && v) paramMap[k] = v;
          }
        }
        const part = normalizeOfficialMcpProduct({
          productVO: rec,
          paramLinkedMap: paramMap,
        });
        if (part) {
          // Attach datasheet PDF URL from get_datasheet_info if returned
          const fileGroups = dsRes.ok ? dsRes.result?.files?.fileTypeVOList ?? [] : [];
          for (const grp of fileGroups) {
            const firstFile = grp?.detailVOList?.[0];
            if (firstFile?.urlSign || firstFile?.linkAddress) {
              part.datasheetUrl = firstFile.urlSign || firstFile.linkAddress;
              break;
            }
          }
          const payload = { ok: true, source: 'official', item: part };
          setCache(cacheKey, payload);
          res.json(payload);
          return;
        }
      }
    } catch {
      // fall through to wmsc
    }
  }

  // 2. Fallback: wmsc.lcsc.com official public detail -> jlcsearch
  let part = null;
  try {
    part = await fetchFromWmscDetail(code);
  } catch {
    // ignore
  }
  if (!part) {
    try {
      const rows = await fetchFromJlcApiSearch(code, 5);
      const exact = rows.find((it) => normalizeLcscCode(it.lcsc ?? it.productCode) === code) ?? rows[0];
      if (exact) part = normalizeJlcRecord(exact, true);
    } catch {
      // ignore
    }
  }

  if (!part) {
    res.status(404).json({ ok: false, source: 'fallback', error: 'Part not found online' });
    return;
  }

  const payload = { ok: true, source: 'live', item: part };
  setCache(cacheKey, payload);
  res.json(payload);
});

app.get('/api/lcsc/alternatives/:code', async (req, res) => {
  const code = normalizeLcscCode(req.params.code);
  if (!/^C\d+$/i.test(code)) {
    res.status(400).json({ ok: false, error: '无效的立创编号' });
    return;
  }
  if (!getAuthStatus().authorized) {
    res.status(401).json({ ok: false, needsAuth: true, error: '请先登录立创官方账号以查询替代料' });
    return;
  }

  try {
    const mcp = await callMcpTool('find_alternatives', {
      product_code: code,
      limit: 15,
      original_query: `查找 ${code} 的替代料`,
    });
    if (!mcp.ok) {
      res.json({ ok: false, error: mcp.msg || mcp.error || '未查询到替代料' });
      return;
    }

    const r = mcp.result || {};
    const groups = ['all', 'domestic', 'internation', 'sameBrand'];
    const seen = new Set();
    const items = [];
    for (const g of groups) {
      const arr = Array.isArray(r[g]) ? r[g] : [];
      for (const entry of arr) {
        const parsed = normalizeOfficialMcpProduct(entry);
        if (parsed && !seen.has(parsed.lcscCode)) {
          seen.add(parsed.lcscCode);
          items.push(parsed);
        }
      }
    }
    res.json({ ok: true, source: 'official', items });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/lcsc/preorder', async (req, res) => {
  if (!getAuthStatus().authorized) {
    res.status(401).json({ ok: false, needsAuth: true, error: '请先登录立创官方账号以生成现货下单链接' });
    return;
  }
  const products = Array.isArray(req.body?.products) ? req.body.products : [];
  const validProducts = products
    .filter((p) => p?.product_code && Number(p?.purchase_number) > 0)
    .map((p) => ({
      product_code: normalizeLcscCode(p.product_code),
      purchase_number: Math.max(1, Math.round(Number(p.purchase_number))),
    }));

  if (validProducts.length === 0) {
    res.status(400).json({ ok: false, error: 'BOM 中没有可下单的立创物料' });
    return;
  }

  try {
    const mcp = await callMcpTool('get_spot_pre_order_url', {
      products: validProducts,
      original_query: '生成立创现货下单链接',
    });
    if (!mcp.ok || !mcp.result?.pcUrl) {
      res.json({ ok: false, error: mcp.msg || mcp.error || '生成下单链接失败' });
      return;
    }
    res.json({
      ok: true,
      pcUrl: mcp.result.pcUrl,
      expireTime: mcp.result.expireTime ?? null,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

// Optional static serve for production builds
const distDir = path.resolve(__dirname, '../dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

app.listen(PORT, () => {
  console.log(`[LCSC Proxy] Listening on http://localhost:${PORT}`);
});
