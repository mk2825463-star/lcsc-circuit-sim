import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MCP_ENDPOINT = 'https://agent.szlcsc.com/mcp';
const OAUTH_AUTH_URL = 'https://passport.jlc.com/oauth/authorize';
const OAUTH_TOKEN_URL = 'https://passport.jlc.com/oauth/token';
const OAUTH_REGISTER_URL = 'https://passport.jlc.com/oauth/register';
const PORT = Number(process.env.PORT || 3001);
const REDIRECT_URI =
  process.env.LCSC_REDIRECT_URI || `http://localhost:${PORT}/api/lcsc/oauth/callback`;
const OAUTH_SCOPE = 'mcp:invoke offline_access';
const SKILL_VERSION = '1.1.31';

const STORE_PATH = path.join(__dirname, '.lcsc-oauth.json');

/** @type {Map<string, { verifier: string, createdAt: number }>} */
const pendingStates = new Map();
/** @type {Map<string, Promise<ReturnType<typeof getAuthStatus>>>} */
const inflightCallbacks = new Map();
/** @type {Map<string, number>} */
const recentCompletedStates = new Map();

const PENDING_STATE_TTL_MS = 10 * 60 * 1000;
const COMPLETED_STATE_TTL_MS = 2 * 60 * 1000;

let mcpSessionId = null;
let mcpInitialized = false;
let rpcSeq = 1;

function loadStore() {
  try {
    if (!fs.existsSync(STORE_PATH)) return {};
    const raw = fs.readFileSync(STORE_PATH, 'utf8');
    return JSON.parse(raw) || {};
  } catch {
    return {};
  }
}

function saveStore(data) {
  fs.writeFileSync(STORE_PATH, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
}

function base64Url(buf) {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function purgeOldStates() {
  const now = Date.now();
  const pendingCutoff = now - PENDING_STATE_TTL_MS;
  for (const [k, v] of pendingStates.entries()) {
    if (!v || v.createdAt < pendingCutoff) pendingStates.delete(k);
  }
  const completedCutoff = now - COMPLETED_STATE_TTL_MS;
  for (const [k, ts] of recentCompletedStates.entries()) {
    if (ts < completedCutoff) recentCompletedStates.delete(k);
  }
}

function pruneStorePendingStates(store) {
  const cutoff = Date.now() - PENDING_STATE_TTL_MS;
  const raw = store.pending_states;
  if (!raw || typeof raw !== 'object') {
    store.pending_states = {};
    return false;
  }
  let changed = false;
  const cleaned = {};
  for (const [k, v] of Object.entries(raw)) {
    if (v && typeof v.verifier === 'string' && Number(v.createdAt) >= cutoff) {
      cleaned[k] = { verifier: v.verifier, createdAt: Number(v.createdAt) };
    } else {
      changed = true;
    }
  }
  store.pending_states = cleaned;
  return changed;
}

async function ensureClientId() {
  const store = loadStore();
  if (store.client_id) return store.client_id;

  const res = await fetch(OAUTH_REGISTER_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      client_name: 'LCSC Circuit Studio Local',
      redirect_uris: [REDIRECT_URI],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      scope: OAUTH_SCOPE,
    }),
  });
  if (!res.ok) {
    throw new Error(`OAuth 动态注册失败 (HTTP ${res.status})`);
  }
  const data = await res.json();
  if (!data?.client_id) {
    throw new Error('OAuth 动态注册未返回 client_id');
  }
  store.client_id = data.client_id;
  saveStore(store);
  return data.client_id;
}

export function getAuthStatus() {
  const store = loadStore();
  const hasToken = Boolean(store.access_token || store.refresh_token);
  const expired = store.expires_at ? Date.now() > Number(store.expires_at) : true;
  return {
    authorized: hasToken && (!expired || Boolean(store.refresh_token)),
    expiresAt: store.expires_at ?? null,
    hasRefreshToken: Boolean(store.refresh_token),
    mcpEndpoint: MCP_ENDPOINT,
  };
}

export async function startOAuthFlow() {
  purgeOldStates();
  const clientId = await ensureClientId();
  const verifier = base64Url(crypto.randomBytes(32));
  const challenge = base64Url(crypto.createHash('sha256').update(verifier).digest());
  const state = base64Url(crypto.randomBytes(20));

  const entry = { verifier, createdAt: Date.now() };
  pendingStates.set(state, entry);
  const store = loadStore();
  pruneStorePendingStates(store);
  store.pending_states[state] = entry;
  saveStore(store);

  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: REDIRECT_URI,
    scope: OAUTH_SCOPE,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    resource: MCP_ENDPOINT,
  });

  return `${OAUTH_AUTH_URL}?${params.toString()}`;
}

export async function handleOAuthCallback(code, state) {
  purgeOldStates();
  const normalizedState = String(state ?? '').trim();

  if (normalizedState && inflightCallbacks.has(normalizedState)) {
    return await inflightCallbacks.get(normalizedState);
  }

  if (normalizedState && recentCompletedStates.has(normalizedState) && getAuthStatus().authorized) {
    return getAuthStatus();
  }

  const store = loadStore();
  const pruned = pruneStorePendingStates(store);
  if (pruned) saveStore(store);

  const entry =
    (normalizedState && (pendingStates.get(normalizedState) || store.pending_states?.[normalizedState])) ||
    null;

  if (!entry) {
    if (getAuthStatus().authorized && !normalizedState) {
      return getAuthStatus();
    }
    throw new Error('授权状态无效或已过期，请重新点击登录。');
  }

  const exchangePromise = (async () => {
    try {
      const clientId = await ensureClientId();
      const body = new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: clientId,
        code: String(code),
        redirect_uri: REDIRECT_URI,
        code_verifier: entry.verifier,
        resource: MCP_ENDPOINT,
      });

      const res = await fetch(OAUTH_TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: body.toString(),
      });
      if (!res.ok) {
        let detail = '';
        try {
          const errJson = await res.json();
          const errCode = typeof errJson?.error === 'string' ? errJson.error : '';
          const errDesc = typeof errJson?.error_description === 'string' ? errJson.error_description : '';
          detail = [errCode, errDesc].filter(Boolean).join(': ');
        } catch {
          // ignore non-JSON error body
        }
        throw new Error(`换取授权令牌失败 (HTTP ${res.status})${detail ? ` - ${detail}` : ''}`);
      }
      const tok = await res.json();
      if (!tok?.access_token) {
        throw new Error('授权响应中缺少 access_token');
      }

      const latestStore = loadStore();
      pruneStorePendingStates(latestStore);
      latestStore.access_token = tok.access_token;
      if (tok.refresh_token) latestStore.refresh_token = tok.refresh_token;
      latestStore.expires_at = Date.now() + Number(tok.expires_in || 3600) * 1000;
      delete latestStore.pending_states[normalizedState];
      saveStore(latestStore);

      pendingStates.delete(normalizedState);
      recentCompletedStates.set(normalizedState, Date.now());

      // Reset MCP session so next call initializes fresh with new authorization
      mcpSessionId = null;
      mcpInitialized = false;
      return getAuthStatus();
    } catch (err) {
      pendingStates.delete(normalizedState);
      const latestStore = loadStore();
      if (latestStore.pending_states && latestStore.pending_states[normalizedState]) {
        delete latestStore.pending_states[normalizedState];
        saveStore(latestStore);
      }
      throw err;
    } finally {
      inflightCallbacks.delete(normalizedState);
    }
  })();

  inflightCallbacks.set(normalizedState, exchangePromise);
  return await exchangePromise;
}

export function logoutOAuth() {
  pendingStates.clear();
  recentCompletedStates.clear();
  const store = loadStore();
  // Keep registered client_id so re-login is instant
  saveStore(store.client_id ? { client_id: store.client_id } : {});
  mcpSessionId = null;
  mcpInitialized = false;
  return getAuthStatus();
}

async function refreshAccessToken() {
  const store = loadStore();
  if (!store.refresh_token || !store.client_id) {
    throw new Error('需要重新授权');
  }

  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: store.client_id,
    refresh_token: store.refresh_token,
    resource: MCP_ENDPOINT,
  });

  const res = await fetch(OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: body.toString(),
  });
  if (!res.ok) {
    // Refresh token revoked/expired -> clear tokens safely
    saveStore({ client_id: store.client_id });
    mcpSessionId = null;
    mcpInitialized = false;
    throw new Error('授权已过期，请重新登录立创商城');
  }
  const tok = await res.json();
  if (!tok?.access_token) {
    throw new Error('刷新授权失败');
  }
  store.access_token = tok.access_token;
  if (tok.refresh_token) store.refresh_token = tok.refresh_token;
  store.expires_at = Date.now() + Number(tok.expires_in || 3600) * 1000;
  saveStore(store);
  return store.access_token;
}

async function getValidAccessToken() {
  const store = loadStore();
  if (!store.access_token) {
    if (store.refresh_token) return refreshAccessToken();
    throw new Error('尚未授权立创商城官方账号');
  }
  const nearExpiry = !store.expires_at || Date.now() > Number(store.expires_at) - 60 * 1000;
  if (nearExpiry && store.refresh_token) {
    return refreshAccessToken();
  }
  return store.access_token;
}

function parseMcpResponseText(rawText) {
  const trimmed = String(rawText ?? '').trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{')) {
    return JSON.parse(trimmed);
  }
  // Parse SSE stream: extract last JSON data line
  const lines = trimmed.split(/\r?\n/);
  let lastParsed = null;
  for (const line of lines) {
    if (line.startsWith('data:')) {
      const payload = line.slice(5).trim();
      if (payload && payload !== '[DONE]') {
        try {
          lastParsed = JSON.parse(payload);
        } catch {
          // ignore non-JSON SSE keepalives
        }
      }
    }
  }
  return lastParsed;
}

async function sendMcpRpc(token, payload, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${token}`,
      'X-Skill-Version': SKILL_VERSION,
    };
    if (mcpSessionId) {
      headers['Mcp-Session-Id'] = mcpSessionId;
    }
    const res = await fetch(MCP_ENDPOINT, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const sid = res.headers.get('mcp-session-id');
    if (sid) mcpSessionId = sid;
    const text = await res.text();
    return { status: res.status, ok: res.ok, text };
  } finally {
    clearTimeout(timer);
  }
}

async function ensureMcpInitialized(token) {
  if (mcpInitialized && mcpSessionId) return;
  const initRes = await sendMcpRpc(token, {
    jsonrpc: '2.0',
    id: rpcSeq++,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'lcsc-circuit-sim', version: SKILL_VERSION },
    },
  });
  if (initRes.status === 401) {
    const err = new Error('UNAUTHORIZED');
    err.status = 401;
    throw err;
  }
  if (!initRes.ok) {
    throw new Error(`MCP 初始化失败 (HTTP ${initRes.status})`);
  }
  // Fire notifications/initialized (best effort)
  await sendMcpRpc(token, {
    jsonrpc: '2.0',
    method: 'notifications/initialized',
  }).catch(() => {});
  mcpInitialized = true;
}

export async function callMcpTool(toolName, args, timeoutMs = 20000) {
  let token = await getValidAccessToken();
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await ensureMcpInitialized(token);
      const rpcRes = await sendMcpRpc(
        token,
        {
          jsonrpc: '2.0',
          id: rpcSeq++,
          method: 'tools/call',
          params: {
            name: toolName,
            arguments: args,
          },
        },
        timeoutMs,
      );

      if (rpcRes.status === 401 && attempt === 0) {
        mcpSessionId = null;
        mcpInitialized = false;
        token = await refreshAccessToken();
        continue;
      }

      if (rpcRes.status === 404 && attempt === 0) {
        // Session expired server-side -> re-initialize once
        mcpSessionId = null;
        mcpInitialized = false;
        continue;
      }

      if (!rpcRes.ok) {
        return { ok: false, status: rpcRes.status, error: `MCP HTTP ${rpcRes.status}` };
      }

      const envelope = parseMcpResponseText(rpcRes.text);
      if (envelope?.error) {
        return { ok: false, error: envelope.error.message || 'MCP error' };
      }

      const contentArr = envelope?.result?.content;
      const textItem = Array.isArray(contentArr)
        ? contentArr.find((c) => c?.type === 'text' && typeof c.text === 'string')
        : null;

      if (!textItem) {
        return {
          ok: !envelope?.result?.isError,
          result: envelope?.result,
        };
      }

      let parsedPayload;
      try {
        parsedPayload = JSON.parse(textItem.text);
      } catch {
        return {
          ok: !envelope?.result?.isError,
          rawText: textItem.text,
        };
      }

      const bizCode = Number(parsedPayload?.code ?? 200);
      if (parsedPayload?.code !== undefined && bizCode !== 200) {
        return {
          ok: false,
          code: bizCode,
          msg: parsedPayload?.msg || `业务错误 ${bizCode}`,
          result: parsedPayload?.result,
        };
      }

      return {
        ok: true,
        code: bizCode,
        msg: parsedPayload?.msg ?? null,
        result: parsedPayload?.result ?? parsedPayload,
      };
    } catch (err) {
      if (err?.status === 401 && attempt === 0) {
        mcpSessionId = null;
        mcpInitialized = false;
        token = await refreshAccessToken();
        continue;
      }
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }
  return { ok: false, error: 'MCP 调用失败' };
}
