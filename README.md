English | [简体中文](./README.zh-CN.md)

# Circuit Studio · Interactive SPICE Simulator

A browser-based real-time circuit simulator and SPICE analysis workbench (DC operating point, transient oscilloscope, AC Bode plot, FFT spectrum, parameter sweep & tolerance envelopes). Ships with **21 classic circuit templates**, **75 built-in parts & virtual instruments**, bilingual **EN / 中 UI switching**, and **global component import** via **LCSC Global**, **Mouser Search API**, **SPICE `.model`**, and **BOM CSV**.

![Circuit Studio (English UI)](./docs/screenshots/preview-en.png)

<details>
<summary>View Chinese UI screenshot / 查看中文界面截图</summary>

![电路仿真工坊（中文界面）](./docs/screenshots/preview-zh.png)

</details>

---

## Highlights

- **Real-Time MNA / SPICE Solver (Non-Blocking Web Worker)**
  - Supports **DC operating point**, **transient oscilloscope**, **AC small-signal Bode plot**, and continuous **Live** stepping.
  - Heavy batch transient & AC solves run asynchronously inside a dedicated **Vite ES Module Web Worker** with zero-copy Transferable `Float64Array` buffers, min-max waveform downsampling, and an **8 ms per-frame time budget** in `LiveSimEngine`.
  - High-frequency **RMS / Peak / Instant** meter modes keep digital readouts calm (~4 Hz) while waveforms, LEDs, and current animations run smoothly at **30 fps**.
  - Export clean standard SPICE netlists (`.op` / `.tran` / `.ac`).
- **Global & Overseas Component Sources**
  - **LCSC Global / JLCPCB (No login required)**: Searches English MPNs and values live via `jlcsearch.tscircuit.com` & `wmsc.lcsc.com` (plus optional LCSC CN OAuth 2.0 MCP for Chinese search, official datasheets, alternatives, and spot pre-orders).
  - **Mouser Search API**: Search Mouser Electronics global inventory directly using your own free API key from [mouser.com/api-hub](https://www.mouser.com/api-hub/) (saved locally in browser or via `MOUSER_API_KEY` in `.env`).
  - **SPICE `.model` Import**: Paste standard `.model` statements from TI, ADI, ON Semi, Infineon, or Vishay (`D`, `Zener`, `LED`, `NPN`, `PNP`, `NMOS`, `PMOS`) with 6 one-click real-world presets (`1N4148`, `BZX84C5V1`, `2N2222A`, `2N3906`, `2N7002`, `IRF540N`).
  - **BOM CSV Import**: Import Mouser, DigiKey, JLCPCB/LCSC, or Circuit Studio CSV BOM files directly into your local component library.
- **Proteus-Style Symbols & Practical Device Models**
  - 5-pin Op-Amp / Comparator with real `V+`/`V-` supply rails, positive-feedback Schmitt latch detection, slew-rate & headroom limits.
  - 3-pin inverter / Schmitt trigger / buffer, 2-input logic gates (`AND`/`NAND`/`OR`/`NOR`/`XOR`), 4-pin functional Buck/Boost DC-DC converter, real 8-pin `NE555`, low-power current probe (`nA / µA / mA / A`), internal-resistance batteries, and piezo element source.
- **Instruments & Editing UX**
  - Trigger locking, dual cursors (`T1/T2`), intersection snap & pin, split-lane Y-axis & AC coupling, FFT spectrum (Hann window + THD%), parameter sweep with tolerance bands, and SOA thermal/power checks.
  - Independent draggable labels (double-click to reset), SI unit inputs (`Ω/kΩ/MΩ`, `Hz/kHz/MHz`, `pF/nF/µF/mF`), screen-space flip (`F` / `Shift+F`), rotate (`Space` / `R`), orthogonal wire segment dragging, copy/paste, and deterministic `Ctrl+Z` / `Ctrl+Y` undo/redo.
- **Built-in AI Circuit Copilot**
  - Connects to any OpenAI-compatible API (**DeepSeek / Qwen / SiliconFlow / Kimi / OpenAI / local Ollama**) with one-click circuit generation, fault diagnosis, and part recommendations.

---

## Quick Start

Requires **Node.js 18+**.

```bash
npm install
```

### Production Mode (Recommended)

Builds the frontend and serves both API proxy and static assets from one port:

```bash
npm start
```

Open **`http://localhost:3001`**.

### Development Mode

Starts Vite HMR (`5173`) + Express proxy (`3001`):

```bash
npm run dev
```

Open **`http://localhost:5173`**.

---

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `V` / `W` / `P` / `L` | Select / Wire / Voltage Probe / Net Label (`NET`) |
| `Space` / `R` | Rotate 90° clockwise |
| `F` / `Shift+F` | Flip horizontal / Flip vertical |
| `Esc` | Cancel active placement or wire |
| `Delete` / `Backspace` | Delete selected items |
| `Ctrl+Z` / `Ctrl+Y` | Undo / Redo (flushes pending parameter snapshots safely) |
| `Ctrl+C` / `Ctrl+V` / `Ctrl+A` | Copy / Paste / Select all |
| Middle-drag / `Alt`+drag | Pan canvas |
| Scroll wheel | Zoom canvas or oscilloscope axes |

---

## Optional Environment Variables (`.env`)

Create a `.env` file in the project root (ignored by `.gitignore`) to preconfigure server-side keys:

```env
# Optional Mouser Search API key (free at https://www.mouser.com/api-hub/)
MOUSER_API_KEY=

# Optional AI Copilot endpoint
AI_BASE_URL=
AI_API_KEY=
AI_MODEL=
```

All keys can also be entered directly in the browser UI and stay local.

---

## Commands

```bash
npm run typecheck   # TypeScript type check
npm test            # Run Vitest unit tests
npm run build       # Type check + production Vite build (with Web Worker)
npm start           # Build and start single-port server (http://localhost:3001)
npm run dev         # Start dev mode (http://localhost:5173 + proxy 3001)
```

---

## Project Structure

```text
lcsc-circuit-sim/
├── .github/workflows/ci.yml   # GitHub Actions CI (typecheck / test / build)
├── server/
│   ├── index.mjs              # Express proxy, API routes & static serving
│   ├── aiClient.mjs           # OpenAI-compatible AI copilot proxy
│   ├── lcscMcpClient.mjs      # Optional LCSC CN OAuth 2.0 PKCE + MCP client
│   ├── lcscParser.mjs         # Shared part classifier & parameter parser
│   └── mouserClient.mjs       # Mouser Search API v1 client & normalizer
├── src/
│   ├── components/            # Schematic canvas, library panel, oscilloscope, FFT, AI panel
│   ├── data/                  # 21 circuit templates, 75 built-in parts, pinout maps
│   ├── engine/                # SPICE solver, liveStepper, netlist, SOA, SPICE/BOM importers
│   ├── i18n/                  # Lightweight EN / 中 bilingual dictionary & React context
│   ├── lcsc/                  # Frontend part classifier & engineering unit formatter
│   ├── sim/                   # Web Worker, Transferable protocol, liveStore, paramUndo
│   └── types/                 # Core TypeScript types
├── LICENSE                    # MIT License
└── package.json
```

---

## License

[MIT License](./LICENSE)
