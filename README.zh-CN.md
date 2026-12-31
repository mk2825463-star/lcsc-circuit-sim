[English](./README.md) | 简体中文

# 电路仿真工坊 · Circuit Studio

基于浏览器的实时交互电路仿真与 SPICE 分析平台（DC 工作点 / 瞬态示波器 / AC 波特图 / FFT 频谱 / 参数扫描与容差分析），内置 **21 套经典电路模板**与 **75 款常用内置料号与虚拟仪表/激励源**，支持界面 **`中 / EN` 双语切换**，并提供 **立创全球库 / LCSC**、**Mouser Search API**、**SPICE `.model` 导入**与 **BOM CSV 导入** 四种海内外元器件入口。

![电路仿真工坊（中文界面）](./docs/screenshots/preview-zh.png)

<details>
<summary>查看英文界面截图 / View English UI screenshot</summary>

![Circuit Studio (English UI)](./docs/screenshots/preview-en.png)

</details>

---

## 核心特性

- **实时交互仿真 + Web Worker 异步求解**
  - 支持 DC 静态工作点、瞬态时域分析、AC 小信号波特图与实时动态步进（`Live` 模式）。
  - 批求解已迁入独立 **Vite ES Module Web Worker**，配合 `Float64Array` Transferable 零拷贝传输、波形分桶下采样与 `liveStepper` 单帧 **8ms 时间预算**，彻底告别主线程卡顿。
  - **高频稳定读数模式**：画布右上角切换 `稳定读数 (RMS)` / `峰值保持 (Peak)` / `瞬时值`，示波器与 LED 始终保持 **30 fps** 流畅运行。
  - 一键导出标准 SPICE 网表（`.op` / `.tran` / `.ac`）。
- **海内外元器件多源入口**
  - **立创/全球库（免登录可用）**：输入中英文型号/阻容值即可通过 `jlcsearch.tscircuit.com` & `wmsc.lcsc.com` 在线检索；登录立创官方 OAuth 2.0 后解锁中文直搜、官方数据手册 PDF、替代料与现货预下单链接。
  - **Mouser Search API**：填入自己在 [mouser.com/api-hub](https://www.mouser.com/api-hub/) 免费申请的 API Key（本地浏览器存储或 `.env` 中设置 `MOUSER_API_KEY`），直接检索欧美现货器件并按美元显示参考单价。
  - **SPICE `.model` 导入**：直接粘贴 TI / ADI / ON Semi / Infineon / Vishay 官网的 `.model` 语句（支持 `D / Zener / LED / NPN / PNP / NMOS / PMOS`），内置 6 款常用一键预设（`1N4148`、`BZX84C5V1`、`2N2222A`、`2N3906`、`2N7002`、`IRF540N`）。
  - **BOM CSV 导入**：支持导入 Mouser / DigiKey / JLCPCB / 立创 / 本平台导出的 BOM CSV 文件到左侧「已导入」料库。
- **Proteus 风格仿真符号与实用编辑体验**
  - 5 脚带真实供电轨运放/比较器、3 脚反相器/施密特/缓冲器、2 输入逻辑门、4 脚 Buck/Boost DC-DC、真实 8 脚 `NE555`、低功耗电流探针（`nA / µA / mA / A`）、真实内阻电池与压电陶瓷片激励源。
  - 示波器支持触发锁定、双游标 `T1/T2`、亚采样交点磁吸、独立纵轴、AC 耦合、FFT 频谱与参数扫描容差带。
  - 支持 `Space`/`R` 旋转、`F`/`Shift+F` 翻转、导线正交分段拖动、独立文字拖动、复制粘贴、以及同步 flush 防抖快照的 `Ctrl+Z` / `Ctrl+Y` 撤销/重做。
- **内置 AI 电路助手（通用 OpenAI 兼容接口）**
  - 支持 DeepSeek / 通义千问 / 硅基流动 / Kimi / OpenAI / Ollama 本地免 Key 及自定义中转站，支持一键搭电路、故障诊断与参数优化。

---

## 快速开始

需要 **Node.js 18+**。

```bash
npm install
npm start     # 构建并启动单端口服务：http://localhost:3001
npm run dev   # 开发模式（Vite HMR 5173 + Express 代理 3001）
```

---

## 常用快捷键

| 快捷键 | 功能 |
| --- | --- |
| `V` / `W` / `P` / `L` | 选择 / 连线 / 电压探针 / 网络标签 `NET` |
| `Space` / `R` | 顺时针旋转 90° |
| `F` / `Shift+F` | 左右翻转 / 上下翻转 |
| `Esc` | 取消当前工具或导线 |
| `Delete` / `Backspace` | 删除选中对象 |
| `Ctrl+Z` / `Ctrl+Y` | 撤销 / 重做 |
| `Ctrl+C` / `Ctrl+V` / `Ctrl+A` | 复制 / 粘贴 / 全选 |
| 中键 / `Alt`+拖拽 | 平移画布 |
| 鼠标滚轮 | 缩放画布 / 示波器 |

---

## 可选环境变量（`.env`）

在项目根目录新建 `.env`（已被 `.gitignore` 忽略）：

```env
# 可选：Mouser Search API Key（可在 https://www.mouser.com/api-hub/ 免费申请）
MOUSER_API_KEY=

# 可选：服务端预置 AI 助手配置
AI_BASE_URL=
AI_API_KEY=
AI_MODEL=
```

---

## 常用命令

```bash
npm run typecheck   # TypeScript 类型检查
npm test            # 运行自动化测试（Vitest）
npm run build       # 类型检查 + 生产构建
npm start           # 构建并启动服务 (http://localhost:3001)
npm run dev         # 启动开发模式 (http://localhost:5173)
```

---

## 目录结构

```text
lcsc-circuit-sim/
├── .github/workflows/ci.yml   # GitHub Actions CI（typecheck / test / build）
├── server/
│   ├── index.mjs              # Express 代理、API 路由与静态托管
│   ├── aiClient.mjs           # OpenAI 兼容 AI 助手代理
│   ├── lcscMcpClient.mjs      # 可选的立创官方 OAuth 2.0 + MCP 客户端
│   ├── lcscParser.mjs         # 后端元器件分类与参数解析器
│   └── mouserClient.mjs       # Mouser Search API v1 客户端与归一化
├── src/
│   ├── components/            # 画布、元器件库、示波器、FFT、参数扫描、AI 助手等
│   ├── data/                  # 21 套模板、75 款内置料号与封装引脚库
│   ├── engine/                # SPICE 求解器、实时步进、网表、SPICE/BOM 导入与测试
│   ├── i18n/                  # 轻量中英文双语字典与 React Context
│   ├── lcsc/                  # 前端解析器与工程单位格式化
│   ├── sim/                   # Web Worker、Transferable 协议、liveStore、撤销控制
│   └── types/                 # TypeScript 类型定义
├── LICENSE                    # MIT 开源协议
└── package.json
```

---

## 切换立创账号

- **方法一（推荐）**：点击左侧栏「立创官方 MCP 已就绪」右侧的 **「退出」**，再点击授权登录新账号。
- **方法二**：关闭服务，删除 `server/.lcsc-oauth.json`，重启后重新授权。

---

## 开源协议

本项目采用 [MIT License](./LICENSE) 开源。
