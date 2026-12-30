import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ENV_PATH = path.resolve(__dirname, '../.env');

/** Softly load ../.env without adding dotenv dependency or overwriting existing process.env */
function loadDotEnv() {
  try {
    if (!fs.existsSync(ENV_PATH)) return;
    const raw = fs.readFileSync(ENV_PATH, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (!(key in process.env)) {
        process.env[key] = val;
      }
    }
  } catch {
    // ignore malformed .env
  }
}

loadDotEnv();

const DEFAULT_BASE_URL = 'https://api.deepseek.com/v1';
const DEFAULT_MODEL = 'deepseek-chat';

export function getAiStatus() {
  return {
    serverConfigured: Boolean((process.env.AI_API_KEY || '').trim()),
    defaultBaseUrl: (process.env.AI_BASE_URL || DEFAULT_BASE_URL).trim(),
    defaultModel: (process.env.AI_MODEL || DEFAULT_MODEL).trim(),
  };
}

function isLocalhostUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    return (
      u.hostname === 'localhost' ||
      u.hostname === '127.0.0.1' ||
      u.hostname === '::1' ||
      u.hostname === '0.0.0.0'
    );
  } catch {
    return false;
  }
}

export function buildSystemPrompt(circuitContext, customSystemPrompt) {
  const sections = [
    '你是「立创仿真工坊 · LCSC Circuit Studio」的内置 AI 电路工程师助手，擅长模拟/数字电路设计、SPICE 仿真故障诊断、波形分析与立创商城（LCSC）元器件选型。',
    '回答请简洁专业、使用中文，先给结论再给依据或计算公式；公式请优先使用简洁易读的纯文本工程写法（如 fc = 1 / (2πRC)、V_TH ≈ (R1 / Rf) × V_SAT = (10kΩ / 47kΩ) × 4.97V ≈ 1.06V），避免冗长多行的 LaTeX \\[ ... \\] 标记。',
    '',
    '### 画布坐标与引脚几何规范（20px 网格，严格遵守以便连线准确）',
    '旋转 rotation=0 时，每个元件的本地引脚偏移 (dx, dy) 如下；世界坐标 = (comp.x + dx, comp.y + dy)（顺时针旋转 90°: (dx,dy)->(-dy,dx)）：',
    '- 两端横向元件 (resistor, capacitor, inductor, diode, led, zener, switch, pushbutton, buzzer, current_probe, voltmeter): pin0=(-40,0), pin1=(40,0)',
    '- 电源 (vdc, vac, idc, battery, piezo): pin0(+)=(0,-40), pin1(-)=(0,40)  (battery: voltage, internalResistance, capacityMah; piezo: amplitude, frequency, capacitance, internalResistance, dampingMs, piezoMode: pulse|tap|sine)',
    '- current_probe: pin0=(−40,0), pin1=(40,0)  (params.shuntMode: standard|low_power，low_power 为 1Ω 高精度 nA/µA 低功耗档)',
    '- ground: pin0=(0,-20)  |  probe: pin0=(0,20)  |  net_label: pin0=(0,0)',
    '- potentiometer: pin0(1)=(-40,0), pin1(W)=(0,-40), pin2(3)=(40,0)',
    '- nmos / pmos / npn / pnp: pin0(G/B)=(-40,0), pin1(D/C)=(20,-40), pin2(S/E)=(20,40)',
    '- opamp: pin0(IN+)=(-40,-20), pin1(IN-)=(-40,20), pin2(OUT)=(40,0), pin3(V+)=(0,-40), pin4(V-)=(0,40) (V+/V- floating auto-powered by vRailPos/vRailNeg)',
    '- logic_not / logic_buf (左二右一): pin0(IN)=(-40,-20), pin1(OUT)=(40,0), pin2(VCC)=(-40,20)  (VCC悬空自动按vHigh供电)',
    '- logic_gate: pin0(A)=(-40,-20), pin1(B)=(-40,20), pin2(Y)=(40,0)  (params.gateKind: and|nand|or|nor|xor, schmitt?: boolean)',
    '- ldo: pin0(IN)=(-40,0), pin1(GND)=(0,40), pin2(OUT)=(40,0)  (params: vOut, vDrop, iq)',
    '- dcdc: pin0(VIN)=(-60,-20), pin1(EN)=(-60,20), pin2(VOUT)=(60,-20), pin3(GND)=(60,20)  (params: dcdcMode: buck|boost, vOut, efficiency; EN悬空默认开启)',
    '- relay: pin0(COIL+)=(-60,-20), pin1(COIL-)=(-60,20), pin2(COM)=(60,-20), pin3(NO)=(60,20)',
    '- ne555 (DIP-8): 1:GND=(-60,-60), 2:TRIG=(-60,-20), 3:OUT=(-60,20), 4:RESET=(-60,60), 5:CTRL=(60,60), 6:THRES=(60,20), 7:DISCH=(60,-20), 8:VCC=(60,-60)',
    '',
    '### 可执行动作输出格式（前端会自动解析为可点击卡片）',
    '当用户要求「搭建/生成/重画电路」、「修改参数/修复过载/优化数值」或「推荐立创元器件」时，请在文字说明后附带对应的 ```circuit-action JSON 代码块（确保严格合法 JSON，不要注释，不要尾逗号）：',
    '',
    '1) 搭建或替换整张电路（所有坐标必须是 20 的倍数，建议 x: 100~560, y: 120~360，必须包含 ground 和至少一个 probe，确保每条导线端点精准落在引脚世界坐标上）：',
    '```circuit-action',
    '{"action":"replace_circuit","circuit":{"name":"电路名称","description":"简短说明","simConfig":{"mode":"live","tranStop":0.005,"tranStep":0.00002,"acStartHz":10,"acStopHz":100000,"acPointsPerDec":20},"components":[{"id":"v1","designator":"V1","type":"vdc","x":120,"y":200,"rotation":0,"params":{"voltage":5}}],"wires":[{"id":"w1","points":[{"x":120,"y":160},{"x":240,"y":160}]}]}}',
    '```',
    '',
    '2) 仅调整当前电路元件参数（如修复过载、调整电阻/电容/频率/占空比/DC-DC输出电压）：',
    '```circuit-action',
    '{"action":"patch_params","summary":"将 R1 增大至 1kΩ 以降低 LED 电流","patches":[{"designator":"R1","params":{"resistance":1000}}]}',
    '```',
    '',
    '3) 推荐立创商城具体型号（填写真实常见 C 编号）：',
    '```circuit-action',
    '{"action":"recommend_parts","parts":[{"lcscCode":"C311983","mpn":"TPS54302DDCR","reason":"3A 4.5~28V 同步降压 DC-DC，TSOT-23-6 封装，高效率"}]}',
    '```',
    '',
    '常见立创参考料号：C25804(10kΩ 0603), C21190(1kΩ 0603), C22935(330Ω 0603), C25879(220Ω 0603), C14663(100nF 0603), C19702(10µF 0805), C24112(10µH), C2286(红LED), C72043(绿LED), C81598(1N4148), C2480(SS14), C8545(AO3400A N-MOS), C15127(AO3401A P-MOS), C2146(S8050 NPN), C6186(AMS1117-3.3), C311983(TPS54302DDCR Buck), C84817(MT3608 Boost), C7972(LM358DR), C5605(74HC14D 施密特反相), C19829673(SN74LVC2G14DBVR), C7867(HEF4093BT), C5897(SN74HC00DR), C46749(NE555P), C35449(HK4100F 继电器), C96069(MLT-7525 蜂鸣器)。',
    '如果只是普通问答且不需要改图或推荐料号，则无需输出 circuit-action 代码块。',
  ];

  if (circuitContext && typeof circuitContext === 'string' && circuitContext.trim()) {
    sections.push('', '### 当前画布电路与实时仿真数据', circuitContext.trim().slice(0, 14000));
  }
  if (customSystemPrompt && typeof customSystemPrompt === 'string' && customSystemPrompt.trim()) {
    sections.push('', '### 用户自定义偏好与额外指令', customSystemPrompt.trim().slice(0, 4000));
  }
  return sections.join('\n');
}

export async function fetchAiModels(body) {
  const cfg = body && typeof body === 'object' ? body : {};
  const baseUrlRaw = String(cfg.baseUrl || process.env.AI_BASE_URL || DEFAULT_BASE_URL).trim();
  if (!/^https?:\/\//i.test(baseUrlRaw)) {
    return { ok: false, status: 400, error: 'Base URL 必须以 http:// 或 https:// 开头' };
  }
  const cleanBaseUrl = baseUrlRaw.replace(/\/+$/, '').replace(/\/chat\/completions$/i, '');
  const apiKey = String(cfg.apiKey || process.env.AI_API_KEY || '').trim();
  if (!apiKey && !isLocalhostUrl(cleanBaseUrl)) {
    return { ok: false, status: 400, error: '请先填写 API Key 再拉取模型列表（本地 Ollama 可留空）。' };
  }

  const endpoint = `${cleanBaseUrl}/models`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const headers = { Accept: 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    const res = await fetch(endpoint, { method: 'GET', headers, signal: controller.signal });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const upstreamMsg = data?.error?.message || data?.message || `HTTP ${res.status}`;
      return { ok: false, status: res.status, error: `拉取模型列表失败：${upstreamMsg}` };
    }
    const rawList = Array.isArray(data?.data)
      ? data.data
      : Array.isArray(data?.models)
        ? data.models
        : [];
    const ids = Array.from(
      new Set(
        rawList
          .map((item) => (typeof item === 'string' ? item : item?.id || item?.name || ''))
          .map((s) => String(s).trim())
          .filter(Boolean),
      ),
    ).sort((a, b) => a.localeCompare(b));
    if (ids.length === 0) {
      return { ok: false, status: 502, error: '接口未返回任何可用模型 ID，请手动填写模型名。' };
    }
    return { ok: true, models: ids };
  } catch (err) {
    if (err?.name === 'AbortError') {
      return { ok: false, status: 504, error: '拉取模型列表超时（15s）。' };
    }
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, status: 502, error: `无法连接模型接口：${msg}` };
  } finally {
    clearTimeout(timer);
  }
}

export async function runAiChat(body) {
  const rawMessages = Array.isArray(body?.messages) ? body.messages : [];
  const circuitContext = typeof body?.circuitContext === 'string' ? body.circuitContext : '';
  const cfg = body?.config && typeof body.config === 'object' ? body.config : {};

  const baseUrlRaw = String(cfg.baseUrl || process.env.AI_BASE_URL || DEFAULT_BASE_URL).trim();
  if (!/^https?:\/\//i.test(baseUrlRaw)) {
    return {
      ok: false,
      status: 400,
      error: 'Base URL 必须以 http:// 或 https:// 开头',
    };
  }
  const cleanBaseUrl = baseUrlRaw.replace(/\/+$/, '');
  const model = String(cfg.model || process.env.AI_MODEL || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
  const apiKey = String(cfg.apiKey || process.env.AI_API_KEY || '').trim();

  if (!apiKey && !isLocalhostUrl(cleanBaseUrl)) {
    return {
      ok: false,
      status: 400,
      error: '请先点击 AI 面板右上角「设置」填写 API Key（或切换至本地 Ollama 模型免 Key 使用）。',
    };
  }

  const sanitizedMessages = rawMessages
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .slice(-16)
    .map((m) => ({
      role: m.role,
      content: m.content.slice(0, 12000),
    }));

  if (sanitizedMessages.length === 0) {
    return { ok: false, status: 400, error: '消息内容不能为空' };
  }

  const rawTemp = Number(cfg.temperature);
  const temperature = Number.isFinite(rawTemp) ? Math.min(1.5, Math.max(0, rawTemp)) : 0.3;
  const customSystemPrompt = typeof cfg.customPrompt === 'string' ? cfg.customPrompt : '';

  const endpoint = cleanBaseUrl.endsWith('/chat/completions')
    ? cleanBaseUrl
    : `${cleanBaseUrl}/chat/completions`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60000);

  try {
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        model,
        temperature,
        messages: [
          { role: 'system', content: buildSystemPrompt(circuitContext, customSystemPrompt) },
          ...sanitizedMessages,
        ],
      }),
    });

    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const upstreamMsg = data?.error?.message || data?.message || `HTTP ${res.status}`;
      if (res.status === 401 || res.status === 403) {
        return { ok: false, status: res.status, error: `API Key 无效或无权限（${upstreamMsg}），请检查设置。` };
      }
      if (res.status === 404) {
        return { ok: false, status: res.status, error: `接口地址或模型名不存在（${upstreamMsg}），请检查 Base URL 与 Model。` };
      }
      if (res.status === 429) {
        return { ok: false, status: res.status, error: `请求频率超限或余额不足（${upstreamMsg}）。` };
      }
      return { ok: false, status: res.status, error: `AI 服务返回错误：${upstreamMsg}` };
    }

    const reply = data?.choices?.[0]?.message?.content;
    if (typeof reply !== 'string' || !reply.trim()) {
      return { ok: false, status: 502, error: 'AI 服务未返回有效文本内容，请检查模型配置。' };
    }

    return {
      ok: true,
      reply: reply.trim(),
      model: data?.model || model,
      usage: data?.usage ?? null,
    };
  } catch (err) {
    if (err?.name === 'AbortError') {
      return { ok: false, status: 504, error: 'AI 响应超时（60s），请稍后重试或切换更快的模型。' };
    }
    const msg = err instanceof Error ? err.message : String(err);
    if (isLocalhostUrl(cleanBaseUrl) && /ECONNREFUSED|fetch failed/i.test(msg)) {
      return {
        ok: false,
        status: 502,
        error: `无法连接本地模型服务 ${cleanBaseUrl}，请确认 Ollama 等服务已启动。`,
      };
    }
    return { ok: false, status: 502, error: `请求 AI 服务失败：${msg}` };
  } finally {
    clearTimeout(timer);
  }
}
