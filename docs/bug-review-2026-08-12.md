# Bug review — 2026-08-12

## Fixed

- **Read tool ignored explicit zero values (medium):** `offset` and `limit` were checked for truthiness, so `limit: 0` meant “read to the end” rather than zero lines. Offset/limit handling now distinguishes omitted values, clamps negative values, and floors fractional line arguments. Regression coverage is in `src/tools/__tests__/tools.test.ts`.
- **Session ID path traversal (high):** `--resume` and session loading used user input directly beneath `~/.big-whale/sessions`. A value such as `../../...` could read arbitrary files, and append paths were not guarded. Session IDs are now restricted to the generated format before load/append. Regression coverage is in `src/session/__tests__/store.test.ts`.
- **Corrupt session terminated resume (medium):** one malformed JSONL record caused `loadSession` to throw and abort the CLI. Malformed records are now skipped so the remaining conversation can be resumed.
- **Interactive model switch was a no-op (medium):** `/model name` reported a switch but deliberately retained the original model. The active model is now updated for the next turn and resolved using the configured provider.

## Review notes / remaining risks

- Session appends rewrite the entire JSONL file on every message (`readFileSync` + `writeFileSync`), which is inefficient for long sessions and is not crash-atomic. This is a performance/durability improvement rather than a correctness fix for the current scope.
- Tool paths are intentionally unrestricted because the agent is designed to operate on the current project; write/edit/bash remain powerful by design. The session path was tightened because it is application-owned state and should never accept arbitrary paths.
- Provider SSE parsing handles the common one-line `data:` format. Full SSE multiline `data:` event joining would improve compatibility with unusual OpenAI-compatible proxies, but was not observed as a failing behavior in the current tests.

## Verification

- `npm test -- --run`: 13 tests passed.
- `npm run typecheck`: passed.
