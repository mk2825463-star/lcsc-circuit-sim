# 电路仿真工坊 · Circuit Studio

基于浏览器的实时交互电路仿真与 SPICE 分析平台（DC 工作点 / 瞬态示波器 / AC 波特图 / FFT 频谱 / 参数扫描与容差分析），内置 **21 套经典电路模板**与 **75 款常用内置料号与虚拟仪表/激励源**，支持接入立创商城官方 OAuth 2.0 + MCP（中文直搜、官方数据手册 PDF、替代料一键替换、现货预下单链接）。

---

## 核心特性

- **实时交互仿真 + SPICE 求解器**
  - 支持 DC 静态工作点、瞬态时域分析、AC 小信号波特图与实时动态步进（`Live` 模式）。
  - **高频稳定读数模式**：画布右上角可切换 `稳定读数 (RMS)` / `峰值保持 (Peak)` / `瞬时值`，采用子步无混叠 RMS/峰值统计与 ~4 Hz 万用表节流刷新，避免高频信号下数字乱跳，同时示波器波形、LED 与导线动画保持 **30 fps** 流畅运行。
  - 实时电压/电流流向着色、LED 亮度反馈、拨动开关 / 轻触按键实时交互、继电器吸合动画。
  - 一键导出标准 SPICE 网表（`.op` / `.tran` / `.ac`）。
- **Proteus 风格仿真符号与常用器件模型**
  - 运放 / 比较器、**「左二右一」3 脚反相器 / 施密特触发器 / 缓冲器**（`V+` 悬空自动按 `VOH` 供电，接电源轨则跟随实际电压）。
  - **2 输入逻辑门**（AND / NAND / OR / NOR / XOR，含 `HEF4093` / `74HC132` 等施密特与非门标志）。
  - **4 脚功能型 DC-DC 开关电源**（`VIN` / `EN` / `VOUT` / `GND`，支持 Buck 降压 / Boost 升压及转换效率 `η` 功率守恒）。
  - **真实 8 脚 DIP-8 / SOP-8 `NE555`**（内置 5kΩ/10kΩ `CTRL = 2/3 VCC` 分压链与低有效 `RESET`）。
  - **低功耗电流探针**：支持标准（10mΩ）/ 低功耗（1Ω）双档位，`nA / µA / mA / A` 自动量程并附带电池续航估算。
  - **真实内阻电池与压电陶瓷片激励源**：内置 AA / CR2032 / Li-ion / 9V 预设（模拟真实带载压降），以及支持周期敲击 / 手动点击敲击 / 微弱正弦的压电陶瓷片小信号源。
  - 常见封装自带真实引脚号与对照表，未收录的通用在线 IC 回退为清晰语义 4 脚功能块（`VDD` / `VSS` / `IN` / `OUT`）。
- **示波器与分析仪表盘**
  - **触发锁定**（自动 / 上升沿 / 下降沿）、**双游标 `T1/T2`**（`Δt` / `f` / `ΔV` / `Vrms` / `Δφ`）。
  - **亚采样交点磁吸与钉住读数**、差分电压 `ΔV(A-B)` 与支路电流通道（右轴 `nA / µA / mA / A` 自动量程）。
  - **FFT 频谱分析**（Hann 窗、基波 `f1`、H1–H5 谐波、THD%）。
  - **参数扫描与容差包络**（5 条叠加曲线 + `±1% / 5% / 10% / 20%` 容差带）。
  - **SOA 降额体检**（按封装估算功耗 / 耐压 / 电流裕量与升级建议）。
  - 默认静音的 **Web Audio 波形试听**（`Vin` / `Vout` 安全限幅）。
- **顺手的原理图编辑与参数调节体验**
  - 位号、参数、立创编号与探针读数框在最顶层渲染，支持**独立拖动与双击复位**，可单独勾选隐藏。
  - **SI 工程单位下拉输入**：阻值（`Ω/kΩ/MΩ`）、频率（`Hz/kHz/MHz`）、电容（`pF/nF/µF/mF`）、电感（`nH/µH/mH/H`）、电压（`mV/V`）告别一串 `0000`。
  - **自由编辑 + 微调数值框**：所有参数输入框均支持自由清空/退格/输入小数不回弹，右侧内置深色 `▲/▼` 增减按钮并支持键盘 `↑/↓` 步进。
  - **多选、框选、批量移动、复制粘贴、撤销/重做**与**无线网络标签 `NET`**。
- **立创商城深度联动**
  - 离线内置 75 款常用料号与虚拟仪表/源（阻容感、二极管/LED/齐纳、MOS/BJT、LDO、DC-DC、运放、74xx/40xx 逻辑、NE555、继电器、蜂鸣器、MCU、低功耗电流探针、电池、压电陶瓷片等）。
  - 联网支持公开检索镜像；登录立创官方 OAuth 2.0 后解锁官方 MCP 中文直搜、PDF 数据手册、替代料一键替换与现货预下单链接。
- **内置 AI 电路助手（通用 OpenAI 兼容接口）**
  - 点击顶部 **「AI 助手」** 展开右侧抽屉，支持 **DeepSeek / 通义千问 / 硅基流动 / Kimi / OpenAI / Ollama 本地免 Key** 及任意自定义兼容接口。
  - **高自由度交互**：支持自由划选复制粘贴、拖拽调整抽屉宽度/宽屏切换、单条消息复制/重试/编辑、中断生成、Temperature 与自定义系统提示词、**「拉取模型」** 自动发现网关可用模型 ID、JSON 粘贴导入与安全 LaTeX 数学公式渲染。
  - **一句话搭电路**：AI 生成 20px 网格对齐的电路 JSON，前端自动做 DC 可解性预检后提供「一键画到画布」（`Ctrl+Z` 可撤销）。
  - **实时故障与过载诊断**：自动附带 SPICE 网表、实时遥测与 SOA 降额状态，返回可一键应用的「参数优化建议」。
  - **立创选型推荐**：推荐具体 `C` 编号并附带「放到画布」按钮（内置秒取，其余自动联网查询立创库）。

---

## 一、运行环境前提

- **操作系统**：Windows / macOS / Linux 均可，**不绑定任何特定设备**
- **Node.js**：**v18 及以上**
- **网络**：
  - 离线或未登录立创账号时：实时仿真、21 套经典电路模板、75 款内置料号与虚拟仪表库均可正常使用（联网可用公开检索镜像）
  - 登录立创官方账号后：解锁官方 MCP 中文直搜、官方数据手册 PDF、替代料查询及现货预下单链接

---

## 二、快速开始

```bash
cd lcsc-circuit-sim
npm install
```

### 方式 1：单端口正式运行（推荐直接体验或分享）

自动构建前端并由 Express 同时提供 API 代理与静态页面：

```bash
npm start
```

启动后在浏览器打开：**`http://localhost:3001`**

### 方式 2：开发模式（修改代码调试用）

同时启动前端 Vite 热更新服务与后端代理服务：

```bash
npm run dev
```

启动后在浏览器打开：**`http://localhost:5173`**（`/api` 请求会自动代理至 `http://localhost:3001`）

---

## 三、常用快捷键与交互

| 操作 / 快捷键 | 功能说明 |
| --- | --- |
| `V` | 切换至选择 / 拖动模式 |
| `W` | 进入导线连接模式 |
| `P` | 放置电压探针 |
| `L` | 放置无线网络标签 `NET`（同名自动连通） |
| `Space` / `R` | 顺时针旋转选中或正在放置的元器件 90° |
| `F` / `Shift+F` | 左右翻转 / 上下翻转选中元器件 |
| `Esc` | 取消当前放置工具或正在绘制的导线 |
| `Delete` / `Backspace` | 删除选中元器件或导线 |
| `Ctrl+Z` / `Ctrl+Y` | 撤销 / 重做 |
| `Ctrl+C` / `Ctrl+V` / `Ctrl+A` | 复制 / 粘贴 / 全选（右侧属性与 AI 面板内保留原生文本复制/粘贴） |
| 左键空白处拖拽 | 框选多个元器件与导线 |
| 中键 / `Alt`+拖拽 | 平移画布 |
| 鼠标滚轮 | 画布 / 示波器缩放调节 |
| 拖动文字 / 双击文字 | 单独移动位号、参数、立创编号、探针框 / 双击复位 |
| 点击开关 / 按住按键 / 点击压电片 | 实时切换开关、触发轻触按键或敲击压电陶瓷片 |

---

## 四、关闭与端口清理

### 正常关闭

在运行服务的终端窗口中按下 **`Ctrl + C`**（Windows 若提示 `终止批处理操作吗(Y/N)?`，输入 **`Y`** 后回车）。

### 端口残留时强制关闭

- **Windows PowerShell**：

```powershell
Get-NetTCPConnection -LocalPort 3001,5173 -State Listen -ErrorAction SilentlyContinue | Select-Object LocalPort,OwningProcess
Stop-Process -Id <PID> -Force
```

- **macOS / Linux**：

```bash
lsof -i :3001 -i :5173
kill -9 <PID>
```

---

## 五、切换立创账号 & 开源/交接安全清单

### 1. 切换成其他立创账号

- **方法一（推荐）**：点击左侧栏绿色「立创官方 MCP 已就绪」提示条右侧的 **「退出」**，再点击 **「立创官方登录 (OAuth 2.0 授权)」** 登录新账号。
- **方法二**：关闭服务，删除 `server/.lcsc-oauth.json`，重启后重新授权。

### 2. 推送到 GitHub 或手动打包前必查

> **安全提醒**：`server/.lcsc-oauth.json` 保存着你个人的立创 OAuth 登录令牌，**切勿提交到 GitHub 或随压缩包外传**！

`.gitignore` 已默认忽略 `server/.lcsc-oauth.json`、`node_modules/`、`dist/`、`.env*` 等文件。首次推送前建议检查：

```bash
git init
git add .
git status   # 确认列表中没有 server/.lcsc-oauth.json
```

别人克隆仓库后**无需修改任何账号配置**：直接 `npm install && npm start` 即可使用全部仿真功能；点击登录后会自动向立创动态注册并授权对方自己的账号。

---

## 六、技术栈与目录结构

- **前端**：React 18、TypeScript、Vite、Tailwind CSS、Lucide Icons
- **后端**：Node.js、Express（本地代理 + 立创 OAuth 2.0 / MCP 客户端）
- **测试与 CI**：Vitest（48 项自动化测试）、GitHub Actions（`.github/workflows/ci.yml`）

```text
lcsc-circuit-sim/
├── .github/workflows/ci.yml   # GitHub Actions CI（typecheck / test / build）
├── .env.example               # 可选的服务端 AI 接口配置示例
├── server/
│   ├── index.mjs              # Express 代理、API 路由与静态托管
│   ├── aiClient.mjs           # OpenAI 兼容 AI 助手后端转发代理
│   ├── lcscMcpClient.mjs      # 立创官方 OAuth 2.0 PKCE + MCP 客户端
│   └── lcscParser.mjs         # 后端元器件分类与参数解析器
├── src/
│   ├── components/            # 画布、符号库、示波器、FFT、参数扫描、属性栏、AI 助手等 UI
│   ├── data/                  # 21 套经典模板、75 款内置料号与封装引脚库
│   ├── engine/                # SPICE 求解器、实时步进、网表、SOA、FFT、AI 解析与测试
│   ├── lcsc/                  # 前端解析器与测试（与 server/lcscParser.mjs 保持同步）
│   └── types/                 # TypeScript 核心类型定义
├── LICENSE                    # MIT 开源协议
└── package.json
```

---

## 七、AI 电路助手配置

提供两种方式（二选一，**Key 均不进入 Git 仓库**）：

1. **网页端配置（推荐）**：点击顶部 **「AI 助手」** → 右上角齿轮图标，选择预设（DeepSeek / 通义千问 / 硅基流动 / Kimi / OpenAI / **Ollama 本地免 Key**）并填入 API Key。若使用 CC Switch / OneAPI / NewAPI 等第三方网关或中转站，建议填入 `Base URL` 与 Key 后点击 **「拉取模型」** 自动选择有效模型 ID（避免填成渠道备注名报错）。Key 仅保存在你的浏览器 `localStorage`，经本地 Node 代理转发。
2. **服务端 `.env` 预置**：复制 `.env.example` 为 `.env`（已被 `.gitignore` 忽略），填入 `AI_BASE_URL`、`AI_API_KEY`、`AI_MODEL` 后重启服务即可。

---

## 八、自定义修改速查

| 想修改的内容 | 文件路径 | 说明 |
| --- | --- | --- |
| 浏览器标签页标题 | `index.html` | `<title>` 标签 |
| 左上角品牌名与副标题 | `src/components/TopToolbar.tsx` | 品牌文字 `电路仿真工坊` / `Circuit Studio` |
| OAuth 应用名 / 回调地址 | `server/lcscMcpClient.mjs` | `client_name` / `REDIRECT_URI`（默认跟随 `PORT`，可用 `LCSC_REDIRECT_URI` 覆盖） |
| 后端监听端口 | `server/index.mjs` | `PORT` 环境变量（默认 `3001`） |
| 前端开发端口与代理 | `vite.config.ts` | `server.port`（`5173`）与 `proxy['/api'].target` |
| 21 套经典电路模板 | `src/data/templates.ts` | 新增或编辑模板电路、参数与默认连线 |
| 75 款内置料号与虚拟仪表库 | `src/data/lcscCatalog.ts` | 维护离线内置料号、电池、压电片、探针与默认仿真参数 |
| 封装引脚对照表与芯片库 | `src/data/pinouts.ts` | 添加或修改真实数据手册引脚映射 |
| 左侧快捷搜索标签 | `src/components/LcscLibraryPanel.tsx` | `QUICK_TAGS` 数组 |
| SPICE 求解器与实时步进 | `src/engine/solver.ts`、`src/engine/liveStepper.ts` | DC / 瞬态 / AC / 实时仿真算法 |
| 立创物料分类与参数解析 | `src/lcsc/parser.ts`、`server/lcscParser.mjs` | 分类规则须前后端保持同步 |

> **修改端口联动提醒**：若通过 `PORT` 更改后端端口（默认 `3001`），OAuth 回调地址 `REDIRECT_URI` 会自动跟随 `PORT`；同时更新 `vite.config.ts` 中的 `proxy['/api'].target`（开发模式用），并**删除 `server/.lcsc-oauth.json`** 后重启重新授权即可。

---

## 九、常用命令

```bash
npm run typecheck   # TypeScript 类型检查
npm test            # 运行 48 项自动化测试（Vitest）
npm run build       # 类型检查 + 生产打包
npm start           # 构建并启动单端口服务 (http://localhost:3001)
npm run dev         # 启动前后端开发模式 (http://localhost:5173)
```

---

## 十、常见问题（FAQ）

1. **提示端口被占用 / 启动失败**
   - 参考本文「四、关闭与端口清理」结束占用 `3001` 或 `5173` 的进程后重启。
2. **不登录立创账号能用吗？**
   - 可以。全部仿真功能、21 套经典模板、75 款内置料号与虚拟仪表及公开检索均可直接使用。
3. **修改了 `REDIRECT_URI` 或 `client_name` 没生效？**
   - 本地已缓存旧的 `client_id`。删除 `server/.lcsc-oauth.json` 后重启服务重新授权即可。
4. **可以直接部署到公网给多人共用吗？**
   - 当前版本为**本地单机单用户架构**（本地仅维护一份 `.lcsc-oauth.json`）。如需多人在线共用，请将回调改为公网域名并按用户 Session 隔离各自令牌。

---

## 开源协议

本项目采用 [MIT License](./LICENSE) 开源。
