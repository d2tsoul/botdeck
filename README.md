# Ghost

**A local-first macOS desktop AI workspace.** Ghost runs your agents on your own machine — Claude Code, Antigravity, or any bring-your-own-key model — with local memory, rich chat surfaces, and a quiet monochrome interface.

Built with Next.js 16, React 19 and Electron in the monochrome **"A · Quiet"** design system.

- [Key features](#key-features)
- [Download & run](#download--run)
- [Development](#development)
- [Open-source repos & credits](#open-source-repos--credits)
- [License](#license)

## Key features

- **Native CLI harnesses** — drive the **Claude Code** (`claude`) and **Antigravity** (`agy`) CLIs directly, alongside BYOK provider keys, **OpenRouter** and local **Ollama** models.
- **Two-level local memory (SQLite)** — private per-bot memory shared across all of a bot's threads, plus a shared cross-bot workspace memory. Everything stays on your disk.
- **Rich chat surfaces** on a `#0E0E10` ground:
  - `TableCard` with Copy, CSV download and Expand
  - `CodeCard`
  - live `PriceCard` (Binance / CoinGecko sparkline with `1H` / `4H` / `1D` ranges and pull-to-refresh)
  - `MetricCard`
  - live forming `ImageCard`
  - `TodoList`
  - `FileCard` with a preview modal
- **Workspace layout** — persistent, resizable left sidebar; right-hand Activity & Files workbench; Linear-style Issues List and Board.
- **Desktop companion** — a detached floating mascot (`Verdia` / `GPT-chan`) that roams across your macOS displays.
- **Live voice calls** — a Voice Call Bar powered by ElevenLabs (`eleven_flash_v2_5`, English + Russian) with post-call briefs.
- **Composer model & effort selector** — switch the model and reasoning effort for each message right from the chat composer.
- **In-chat 1-click installer** — missing **Claude Code** or **Antigravity**? Ghost offers to install it with one click inside the chat.
- **Model-created tasks** — bots can create tasks that show up in the **Issues** tab.
- **Local speech-to-text** — built-in Whisper dictation and voice input in **Russian + English**, running entirely on your Mac.
- **Optional integrations** — a Spotify Web API (OAuth PKCE) `NowPlaying` sidebar widget, shown only when connected, and zero-key **Exa MCP** web search.

## Download & run

### Option 1 (Easiest — macOS one-line install)

Open the **Terminal** app (press `⌘ Space`, type "Terminal", press Return), paste this line and press Return:

```bash
curl -fsSL https://raw.githubusercontent.com/d2tsoul/botdeck/main/scripts/install-mac.sh | bash
```

It downloads the latest Ghost `.dmg`, moves **Ghost** into **Applications**, clears the macOS Gatekeeper "downloaded from the internet" warning, and opens Ghost for you. On first launch, click **Start chatting** — Ghost creates your first bot and offers a 1-click install for Claude Code or Antigravity right in the chat if you don't have them yet.

### Option 2 (Manual macOS `.dmg`)

1. Download the latest `Ghost-*-arm64.dmg` from [GitHub Releases](https://github.com/d2tsoul/botdeck/releases).
2. Open the `.dmg` and drag **Ghost** into **Applications**.
3. Open **Ghost** from Applications. If macOS says it can't verify the app, Right-click **Ghost** → **Open** → **Open** (only needed once).

### Build the `.dmg` from source

Requires Node.js 20.9+ on an Apple Silicon Mac.

```bash
git clone https://github.com/d2tsoul/botdeck.git
cd botdeck
npm install
npm run dist:mac
```

Output: `dist/Ghost-0.8.0-arm64.dmg`.

## Development

Run Ghost locally in Electron (builds the Next.js app, then launches the desktop shell):

```bash
npm install
npm run desktop:build
```

Other useful scripts:

| Command             | Purpose                                   |
| ------------------- | ----------------------------------------- |
| `npm run dev`       | Next.js dev server on `127.0.0.1:6796`    |
| `npm run typecheck` | TypeScript type check                     |
| `npm run lint`      | ESLint                                    |
| `npm test`          | Vitest test suite                         |
| `npm run dist:mac`  | Package the macOS `.dmg` into `dist/`     |

Model providers are documented in [docs/providers.md](docs/providers.md) and the architecture in [docs/architecture.md](docs/architecture.md).

## Open-source repos & credits

Ghost is forked from and built upon these open-source projects:

- [**SouravBeraAkaSpeed/xiryn**](https://github.com/SouravBeraAkaSpeed/xiryn) — the upstream open-source personal agent workspace Ghost is forked from (Next.js App Router, Drizzle/SQLite runtime, AI SDK agent loop, Docker workstation, encrypted vault, Telegram bridge; MIT License).
- [**OrangeOrcaDraws/gpt-chan-codex-pet**](https://github.com/OrangeOrcaDraws/gpt-chan-codex-pet) — floating desktop companion character assets, sprite-sheet states and roaming mascot inspiration (`GPT-chan` & `Verdia`).
- [**d2tsoul/ghost**](https://github.com/d2tsoul/ghost) — the autonomous multi-agent orchestrator used to plan, implement, review and merge milestones in this repository.

Core open-source libraries and integrations:

- [**vercel/next.js**](https://github.com/vercel/next.js)
- [**electron/electron**](https://github.com/electron/electron)
- [**electron-userland/electron-builder**](https://github.com/electron-userland/electron-builder)
- [**vercel/ai**](https://github.com/vercel/ai) (AI SDK)
- [**vercel/streamdown**](https://github.com/vercel/streamdown)
- [**motiondivision/motion**](https://github.com/motiondivision/motion) (Framer Motion)
- [**drizzle-team/drizzle-orm**](https://github.com/drizzle-team/drizzle-orm)
- [**WiseLibs/better-sqlite3**](https://github.com/WiseLibs/better-sqlite3)
- [**mui/base-ui**](https://github.com/mui/base-ui)
- [**lucide-icons/lucide**](https://github.com/lucide-icons/lucide)
- **Exa MCP**, **ElevenLabs** and the **Spotify Web API**

Thank you to every maintainer and contributor of these projects.

## License

Ghost is released under the [MIT License](LICENSE).

Ghost is a fork of [Xiryn](https://github.com/SouravBeraAkaSpeed/xiryn), copyright © 2026 Sourav Bera, used under the MIT License. The original copyright and permission notice are preserved in [LICENSE](LICENSE). Third-party projects listed above are the property of their respective owners and are used under their own licenses.
