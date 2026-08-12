# 🐳 Big Whale

**CLI agent for DeepSeek V4 Flash & Pro** — like Muse, Codex, and Pi, but built for DeepSeek.

> `whale "fix the failing test"` — with only `DEEPSEEK_API_KEY` set.

---

## Quickstart

```bash
npm i -g big-whale
export DEEPSEEK_API_KEY=sk-...   # from https://platform.deepseek.com/api_keys
whale "explain this repo and add a test"
```

Or try without installing:

```bash
npx big-whale "hello"
```

### Models

| Alias | Full name | Notes |
|-------|-----------|-------|
| `flash` (default) | `deepseek-v4-flash` | Fast, cheap, great for iteration |
| `pro` | `deepseek-v4-pro` | 1.6T MoE flagship, stronger reasoning |

```bash
whale --model pro "hard problem"
whale --model deepseek-v4-flash --no-thinking "quick edit"
```

Thinking mode is `auto` by default (on for Pro, off for Flash). Override with `--thinking` / `--no-thinking`.

---

## CLI

```
whale [prompt] [options]
  -m, --model <model>   flash | pro | full name
  --base-url <url>      override API base (for routers)
  --api-key <key>       or set DEEPSEEK_API_KEY
  -p, --print           non-interactive (pipe-friendly)
  --yolo                bypass approvals
  --continue            continue last session
  --resume <id>         resume session
  --verbose --debug

whale config list|get <key>|set <key> <value>|path
whale sessions list|show <id>
whale auth --check
```

---

## How it works

```
whale -> CLI -> AgentLoop -> DeepSeekProvider (fetch + SSE)
                -> ToolRegistry (read/edit/write/bash/search/glob/todo)
                -> TUI (ink) or PrintRenderer
                -> SessionStore (JSONL at ~/.big-whale/sessions/<id>/)
```

The harness is designed so the **model controls it** — minimal, orthogonal tools with actionable error hints, streaming `reasoning_content` + `content`, and compact session management for the 1M context window.

---

## Config

`~/.big-whale/config.json` + env:

```json
{
  "model": "deepseek-v4-flash",
  "baseUrl": "https://api.deepseek.com",
  "thinking": "auto",
  "maxTurns": 50
}
```

`DEEPSEEK_API_KEY` takes precedence. Use `--base-url` for OpenRouter/DeepInfra/SiliconFlow.

---

## Development

```bash
npm install
npm run build
npm test
node dist/cli.js --help
```

Requires Node >=22.

---

## Roadmap

- [x] Phase 0 — bootstrap (help, version, config)
- [ ] Phase 1 — DeepSeek streaming provider + tool loop
- [ ] Phase 2 — Ink TUI + approvals + skills (WHALE.md)
- [ ] Phase 3 — compaction, truncation, retries
- [ ] Phase 4 — packaging + E2E tests

See [docs/plans/2026-08-11-big-whale-plan.md](docs/plans/2026-08-11-big-whale-plan.md).

---

## License

MIT
