# Big Whale — DeepSeek V4 CLI Agent Plan

**Date:** 2026-08-11
**Goal:** Build `big-whale` — a CLI agent harness for DeepSeek (V4 Flash + V4 Pro) in TypeScript, equivalent in capability to Muse / Codex / Pi, optimized so the *model* can control the harness with minimal friction.

---

## 1. Goal

Ship a `big-whale` CLI (`bw` or `whale`) that:

* Talks to DeepSeek's OpenAI-compatible API (`https://api.deepseek.com/v1`) with first-class support for `deepseek-v4-flash` and `deepseek-v4-pro`.
* Gives the model a tight, discoverable tool loop (read/edit/bash/search + session primitives) with low token overhead and strong error recovery.
* Feels like Muse/Pi to a human (TTY, streaming, session resume, skills/memory, approvals) but is *designed* for model steerability.

---

## 2. Success Criteria

* `npx big-whale` / `npm i -g big-whale` → `whale "fix the failing test"` works with only `DEEPSEEK_API_KEY` set. No extra config.
* Model can autonomously: explore repo, edit files, run commands, verify, and loop — without human scaffolding — via a documented system prompt + tool contract.
* Streaming works for both thinking and non-thinking modes; `reasoning_content` is surfaced correctly, not dropped or mixed into `content`.
* Flash and Pro both work via `--model` / config; switching models mid-session is supported.
* Tests cover harness loop, tool dispatch, streaming parser, and approval gates. CI green.
* Docs: README quickstart, `AGENTS.md` / `WHALE.md` convention, and a `SKILL.md`-compatible skills loader.

---

## 3. Context and Current Facts

* **Workspace:** `/Users/owen/bigwhale` is empty (no `package.json`, no git). Greenfield — decisions are not constrained by legacy code. Verified 2026-08-11.
* **Toolchain:** `node v26.5.0`, `npm 11.17.0` available. `pnpm`/`bun`/`tsx` not installed. Target Node 22+ (LTS) for ESM + `node:fs`/`node:child_process`.
* **DeepSeek V4 surface (from public sources):**
  * Models: `deepseek-v4-flash` (~284B, high-throughput) and `deepseek-v4-pro` (~1.6T MoE flagship). 1M context window. OpenAI-compatible `POST /v1/chat/completions` + streaming SSE.
  * Pricing tiers differ sharply (Flash ~$0.14/1M in, Pro ~$1.74/1M in) — motivates a cheap default (Flash) with easy escalation to Pro.
  * Dual Thinking / Non-Thinking modes and prefix/suffix quirks documented by community harnesses (16 quirks in `deepseek-harness` etc.). Must not assume stock OpenAI SDK behavior is sufficient.
  * Fields: `reasoning_content` (thinking trace) alongside `content` and `tool_calls` in streaming chunks. Needs custom SSE handling.
  * Endpoint: `https://api.deepseek.com` (and third-party routers like DeepInfra, SiliconFlow). Auth via `Bearer DEEPSEEK_API_KEY`.
* **Reference harnesses for patterns:**
  * `pi` (earendil-works/pi): TypeScript, ESM, pluggable providers via OpenAI-compatible abstraction, Ink TUI, tool loop, session persistence, MCP + skills. Best structural reference for Big Whale.
  * `Muse` / Codex: tool-approval gates, plan mode, sub-agents, compaction, slash commands.
* **Sandbox:** Writes allowed under workspace root and `/tmp`; `.git`/`.agents` read-only until initialized.

**Assumptions (mark explicitly):**
* Model names are `deepseek-v4-flash` / `deepseek-v4-pro` on the official API (aliases may be `deepseek-chat`/`deepseek-reasoner` for legacy compat — verify during implementation).
* Thinking mode is controlled via `thinking_mode` or `reasoning_effort` param or implicit in model variant — exact flag needs verification against live API docs (not yet fetched).
* User wants TypeScript only, no Rust/Go sidecars.

---

## 4. Constraints and Non-goals

**Constraints:**
* TypeScript, Node-first. ESM modules. Minimal native deps.
* Must run on macOS + Linux without Docker.
* Token-efficient: every harness message/tool description counts against 1M but pricing still matters — keep system prompt + tool schemas compact.
* Approval/sandbox behavior must be explicit — never silently `rm -rf`.

**Non-goals for v1:**
* No self-hosted vLLM / local inference (cloud API only; leave provider abstraction seam for later).
* No VS Code extension — CLI only.
* No fine-tuning or eval harness.
* No multi-model routing in v1 (Flash/Pro only; architecture allows adding more later).
* No Windows-first TUI edge cases (best-effort).

---

## 5. Key Decisions

| # | Decision | Recommendation | Alternatives Rejected | Why |
|---|----------|----------------|----------------------|-----|
| D1 | **Runtime & package manager** | Node 22+ ESM, `npm` + `tsc`, `tsx` for dev. Ship as single `bin: whale`. | Bun-only, pnpm-only | Node 26 already present; npm is universal. Bun can be supported later. |
| D2 | **API client** | Thin `fetch`-based client over OpenAI Chat Completions SSE, with custom DeepSeek extensions (`reasoning_content`, `thinking_mode`). Don't depend on `openai` SDK as sole parser. | `openai` SDK directly | SDK hides `reasoning_content` and swallows DeepSeek-specific streaming quirks; community harnesses document 16 quirks that need raw handling. Keep SDK as optional fallback. |
| D3 | **TUI framework** | `ink` (React for TUIs) + `ink-select-input` for interactive mode; plain `stdout` streaming for non-TTY / `--print` mode. | `blessed`, custom ANSI, no TUI | Ink is what Pi and Codex forks use; well-tested for streaming + tool status. Non-TTY fallback keeps piping simple. |
| D4 | **Agent loop** | Single main loop: `system + messages -> stream -> tool_calls -> execute -> append tool results -> repeat` until `stop` or max turns. Sub-agents as second loop (optional v1.1). | Graph / state-machine orchestrator | Matches Muse/Pi mental model; model controls flow via tools, not harness magic. Easier for model to reason about. |
| D5 | **Tool design for model steerability** | Small, orthogonal tools with `description` optimized for model comprehension: `read`, `edit`, `write`, `bash`, `search` (ripgrep), `glob`, `todo` — plus harness tools `compact`, `ask_user`. Each tool returns structured `{ ok, output, error, truncated }` and hints on failure. | Many granular tools (20+) or one mega-tool | Few tools = fewer tokens, faster tool selection, less confusion. Provide JSON Schema strictly. |
| D6 | **File edits** | Exact-match `edit` (like Muse's `edit_file`): `path + find + replace` must be unique; `write` for new files. No fuzzy patch. | Diff/patch apply, `apply_patch` | Exact match is predictable for models and prevents silent corruption. Add `read` before edit convention in system prompt. |
| D7 | **Approvals & sandbox** | Three modes: `read-only`, `ask` (default), `yolo` (`--yolo`/`--dangerously-bypass-approvals`). Bash allowlist for safe commands. Sandbox via cwd restriction + no `sudo`. | Always ask, or no approvals | `ask` default balances safety and autonomy; `yolo` matches Codex/Pi convention users expect. |
| D8 | **Session persistence** | `~/.big-whale/sessions/<id>/session.jsonl` append-only log + `state.json`. Resume via `whale --resume <id>` / `--continue`. | SQLite, no persistence | JSONL is debuggable, replayable, and matches Muse/Codex. |
| D9 | **Context management** | 1M window but still compact: auto-compact at 70% via summarization call (Flash for summary), manual `/compact`, and tool-output truncation (cap 20k chars per tool result with overflow file). | No compaction / always full history | Even 1M fills with bash outputs; Flash is cheap for summarization. |
| D10 | **Config & secrets** | `~/.big-whale/config.json` + `DEEPSEEK_API_KEY` env + `--api-key` flag. Never log keys. Models configured as `deepseek-v4-flash` (default) / `deepseek-v4-pro`. Support `baseUrl` override for routers. | `.env` only | Env var is standard for DeepSeek; config file allows model/baseUrl persistence. |
| D11 | **Skills / extensibility** | Filesystem skills: `~/.big-whale/skills/*/SKILL.md` + project `.big-whale/skills/` + `WHALE.md`/`AGENTS.md` project memory. Slash commands from markdown. MCP optional v1.1. | MCP-first | Skills are simpler, match Pi/Muse, and are model-discoverable via `read` tool. MCP adds complexity. |
| D12 | **Provider abstraction** | Internal `Provider` interface (`chatStream(messages, tools, opts) -> AsyncIterable<Chunk>`) with single `DeepSeekProvider` impl. | Multiple providers day one | Keeps code clean for future DeepSeek router / OpenRouter without overbuilding. |

---

## 6. Recommended Approach

### 6.1 Architecture Overview

```
whale (bin) -> CLI (commander/yargs) -> Session -> AgentLoop
                                          |-> DeepSeekProvider (fetch + SSE)
                                          |-> ToolRegistry -> Tools (read/edit/write/bash/search/glob/todo)
                                          |-> TUI (ink) or PrintRenderer
                                          |-> SessionStore (JSONL)
                                          |-> Config + Auth
```

**Data flow:**
1. CLI parses `whale [prompt] [--model flash|pro] [--yolo] [--print]`.
2. Loads `config.json` + env, resolves model + baseUrl + key.
3. Bootstraps `Session` (new or resume), loads `WHALE.md`/`AGENTS.md` + skills into system prompt.
4. `AgentLoop` sends `messages + tools` to `DeepSeekProvider.chatStream`.
5. Renderer streams `reasoning_content` (dim) + `content` (normal) + tool calls.
6. On `tool_calls`, dispatch via `ToolRegistry` in parallel (respecting `ask` gate), append `tool_results`, loop.
7. On `stop` or user interrupt, persist session, print summary.

### 6.2 DeepSeek-Specific Handling

* **Streaming parser:** Custom SSE parser that merges `choices[0].delta.{content, reasoning_content, tool_calls}`. Accumulate `reasoning_content` separately; do not conflate with `content`. Flush on `[DONE]`.
* **Thinking mode:** Expose `--thinking` / `--no-thinking` / `--thinking-effort low|medium|high` (map to API field once verified). Default: `on` for Pro, `off` for Flash — configurable.
* **Tool calling:** DeepSeek tools are OpenAI-compatible but have quirks (tool_call `id` prefix, empty `content` vs `null`, `tool` role naming). Normalize both directions.
* **Quirks documented by `deepseek-harness` (16):** Probe these during implementation with a live API fixture test; don't assume parity.

### 6.3 Optimizing for Model Control (core requirement)

This is the differentiator vs a generic chat CLI:

* **System prompt is a contract:** Short, imperative, with harness state diagram. Include: cwd, git status snippet, available tools with one-line examples, and "you control the harness — call tools, not ask permission."
* **Tool descriptions are model UX:** Each tool's `description` is < 400 chars, includes when to use, arg shapes, and failure hints. E.g., `edit` says "find must match exactly once; read first."
* **Tool results are actionable:** On error, return `hint: "file not found — did you mean ...? glob found: [...]"` so model self-corrects without extra turn.
* **Discoverability:** `glob` + `read` for skills; `bash --help` not needed — model sees tool list every turn.
* **Low overhead:** No verbose harness chatter in message history; collapse tool results > 20k chars to file ref.
* **Explicit control surface:** `/model`, `/thinking`, `/compact`, `/yolo` as slash commands the model can *suggest* and the human can type — and also as tools the model can invoke if needed.

---

## 7. Work Plan

Ordered, dependency-aware units. Each is a shippable slice.

### Phase 0 — Project Bootstrap (1–2 days)

* **0.1** `npm init`, `tsconfig` (ESM, `NodeNext`, strict), `eslint`+`prettier`, `vitest`. `bin: {whale: dist/cli.js}` with `commander`.
* **0.2** `git init`, `.gitignore`, `README.md` skeleton, `LICENSE` (MIT), `docs/plans/` convention.
* **0.3** Minimal `whale --help` + `whale --version` working. CI stub (GitHub Actions: `npm ci && npm test && npm run build`).
* **Depends on:** nothing.

### Phase 1 — Core Harness Loop (MVP, 1 week)

* **1.1 Provider:** `DeepSeekProvider` — `fetch` + SSE, streaming `content` + `reasoning_content` + `tool_calls`, `baseUrl` override, error mapping (429/500 retries with backoff). Unit-test with mocked SSE fixtures. Verify against live API with fixture recorder.
* **1.2 ToolRegistry + Tools:** `read`, `write`, `edit`, `bash`, `search`/`grep`, `glob`, `todo_write`. Each with JSON Schema, Zod validation, and structured result. `bash` with timeout, cwd, `yieldTimeMs`, truncation.
* **1.3 AgentLoop:** message history, tool-call loop, max turns (default 50), interrupt (`Ctrl-C` → graceful stop), token usage tracking.
* **1.4 Config & Auth:** `~/.big-whale/config.json` (model, baseUrl, thinking), env `DEEPSEEK_API_KEY`, `whale config set/get`, `whale auth login` (prompt for key, verify with `GET /v1/models`).
* **1.5 SessionStore:** JSONL append, `whale --resume`, `--continue`, `whale sessions list`.
* **Depends on:** 0.x.

### Phase 2 — Human Interface (1 week)

* **2.1 Print mode (`--print`):** Non-interactive streaming to stdout, suitable for piping and for model-eval scripts. No Ink needed.
* **2.2 Interactive TUI (Ink):** Streaming display with `reasoning` (dim italic) vs `content`, tool call list with spinner/status, input box, slash commands (`/help`, `/model`, `/thinking`, `/compact`, `/clear`, `/yolo`, `/exit`).
* **2.3 Approvals:** `ask` gate — before `bash`/`edit`/`write`, show diff/command and prompt `y/n/a` (yes / all for session / no). `read-only` and `yolo` modes. Persist `allowlist`.
* **2.4 System prompt + skills:** Load `WHALE.md` / `AGENTS.md` / `CLAUDE.md` (compat), `~/.big-whale/memory.md`, and `SKILL.md` discovery. Inject compact context header (cwd, git status, file tree shallow).
* **Depends on:** 1.x.

### Phase 3 — Context & Polish (1 week)

* **3.1 Compaction:** Auto-compact at 70% of context (estimate via tiktoken-ish or char/4 heuristic + API usage field). Summarize via Flash, preserve tool results. `/compact` command.
* **3.2 Truncation & overflow:** Tool outputs >20k chars → write to `~/.big-whale/tmp/<session>/tool-<id>.txt` and return preview + path. Model can `read` the file.
* **3.3 Error recovery:** Provider retries, tool failure hints, `bash` non-zero exit surfaced as structured error not crash. Rate-limit backoff.
* **3.4 Observability:** `whale --verbose`, `--debug` logs, `session.jsonl` viewer (`whale sessions show <id>`).
* **Depends on:** 2.x.

### Phase 4 — Packaging & Docs (3–5 days)

* **4.1 Packaging:** `npm publish` config, `npx big-whale` smoke test, `brew` tap optional, `install.sh`. Binary via `pkg` or `bun compile` optional.
* **4.2 Docs:** README (quickstart, models, thinking mode, tools, config, skills), `docs/tools.md`, `docs/config.md`, example `WHALE.md`.
* **4.3 E2E harness tests:** Live API smoke (Flash) + recorded fixtures for CI without key. `vitest` + `msw` for provider mocks.
* **Depends on:** 3.x.

### Phase 5 — Stretch (post-v1, optional)

* **5.1 Sub-agents:** `delegate` tool spawning child AgentLoops (like Muse sub-agents) for parallel exploration.
* **5.2 MCP client:** Connect to MCP servers as tools.
* **5.3 Router support:** OpenRouter / DeepInfra / SiliconFlow via `baseUrl`; model alias map.
* **5.4 Plugins:** `whale plugin add <npm>` for custom tools.

---

## 8. Validation Plan

| Slice | Command / Check | Expected Evidence |
|-------|----------------|-------------------|
| 0.x Bootstrap | `npm run build && node dist/cli.js --help` | Help text, version. CI green. |
| 1.1 Provider | `npm test -- provider` (mocked SSE + live `DEEPSEEK_API_KEY` smoke `whale --print "hi" --model flash`) | Streaming `content` + `reasoning_content` both render; tool_calls parsed. No dropped chunks. |
| 1.2 Tools | `npm test -- tools` + manual `whale --print "create foo.txt then read it"` | Tools execute, structured results, truncation works. |
| 1.3 Loop | `npm test -- loop` + `whale "add a test for calc.ts and make it pass" --yolo` on fixture repo | Loop terminates on `stop`, tool results feed back, no infinite loop. |
| 1.4 Config | `DEEPSEEK_API_KEY=xxx whale config get model` | Resolves correctly; fallback to env. |
| 1.5 Sessions | `whale --print "hi" && whale --continue "continue"` | Second turn resumes history. |
| 2.2 TUI | Manual TTY test: `whale` interactive, verify streaming + spinners at 60fps | No Ink flicker, Ctrl-C graceful. |
| 2.3 Approvals | `whale` (ask mode) → `edit` triggers prompt | `y` proceeds, `n` returns tool error to model. |
| 3.1 Compaction | Fill context to 80% (synthetic long file) → trigger auto-compact | History summarized, no context overflow error. |
| 4.3 E2E | `npm run e2e` (recorded) + live smoke in CI with secret | Fixtures deterministic, live smoke passes with real key. |

**Highest-risk validation:** DeepSeek streaming quirks (reasoning_content + tool_calls interleaving). Must validate with live Flash/Pro calls early (1.1), not with mocks alone.

---

## 9. Risks / Rollback

| Risk | Mitigation | Rollback |
|------|------------|----------|
| DeepSeek API differs from docs (thinking flag, tool_call id) | Early live probe in 1.1; record fixtures; keep `baseUrl` override | Pin to known-good model alias; fallback to OpenAI SDK path |
| 1M context still overflows via tool outputs | Aggressive truncation + overflow files + compaction | Increase truncation threshold via config |
| Ink TUI complexity delays MVP | Ship `--print` first (2.1 before 2.2) | Disable TUI, use print-only v1 |
| Model control loop loops infinitely | Max turns + `todo` tool + system prompt "stop when done" + user interrupt | Lower max turns, improve prompt |
| Key leakage in logs/sessions | Redact `api_key` everywhere, never persist key in session.jsonl | Rotate key, patch redaction |

**Compatibility:** v1 config schema versioned (`configVersion: 1`). Future provider additions are additive.

---

## 10. Open Questions

1. **Exact thinking-mode API field:** Is it `thinking_mode`, `reasoning_effort`, or model-implicit? → Resolve by reading `https://api-docs.deepseek.com` live during 1.1. If not documented, probe with test calls.
2. **Model name aliases:** Should we support `deepseek-chat` / `deepseek-reasoner` aliases for backward compat? → Yes, map aliases to V4 Flash/Pro in config.
3. **CLI name:** `whale` vs `bw` vs `big-whale`? → Recommend `whale` primary, `bw` alias, package `big-whale` (since `whale` is taken on npm). Verify npm availability.
4. **License preference:** MIT vs Apache-2.0? → Assume MIT unless you prefer otherwise.
5. **Approvals default:** `ask` (recommended) vs `read-only` for first run? → `ask` matches Codex/Pi expectations.

---

## 11. Immediate Next Steps (if approved)

1. Answer open questions (especially #1, #3, #5).
2. Execute Phase 0 bootstrap (`package.json`, `tsconfig`, `git init`).
3. Start Phase 1.1 with live DeepSeek probe (requires `DEEPSEEK_API_KEY`).

---

*No file was created outside `docs/plans/2026-08-11-big-whale-plan.md`. No code was edited.*
