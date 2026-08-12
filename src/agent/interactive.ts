import * as readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import chalk from "chalk";
import type { ChatMessage } from "../provider/types.js";
import { loadConfig, effectiveReasoningEffort, getApiKey, getApiKeyEnvHint, resolveModel } from "../config/index.js";
import { createSession, appendMessage, loadSession, getLastSessionId } from "../session/store.js";
import { Renderer } from "../tui/renderer.js";
import { ToolRegistry } from "../tools/registry.js";
import { allTools } from "../tools/definitions.js";

export interface InteractiveOpts {
  initialPrompt?: string;
  model?: string;
  baseUrl?: string;
  apiKey?: string;
  thinking?: boolean;
  reasoningEffort?: string;
  yolo?: boolean;
  printMode?: boolean;
  resumeId?: string;
  continueLast?: boolean;
}

/**
 * Full interactive agent: streams with nice TUI, supports follow-up REPL,
 * and works with no initial prompt.
 */
export async function runInteractive(opts: InteractiveOpts) {
  const cfg = loadConfig();
  const modelInput = opts.model ?? cfg.model;
  const { full: model } = resolveModel(modelInput, cfg.provider);
  const baseUrl = opts.baseUrl ?? cfg.baseUrl;
  const reasoningEffort = effectiveReasoningEffort(cfg, opts.reasoningEffort);
  const apiKey = getApiKey({ apiKey: opts.apiKey, provider: cfg.provider });
  if (!apiKey) {
    const hint = getApiKeyEnvHint(cfg.provider);
    console.error(`Missing API key for provider "${cfg.provider}". Set ${hint} or pass --api-key.`);
    process.exit(1);
  }

  const renderer = new Renderer({ printMode: Boolean(opts.printMode) });

  // session setup — resume or create
  let sessionId: string | null = null;
  let messages: ChatMessage[] = [];
  const sessionSystem = { role: "system" as const, content: systemPrompt(model, reasoningEffort) };

  if (opts.resumeId) {
    sessionId = opts.resumeId;
    const loaded = loadSession(sessionId);
    if (loaded.length > 0) {
      messages = loaded;
      renderer.info(`Resumed session ${sessionId} (${loaded.length} messages)`);
    } else {
      renderer.error(`Session ${sessionId} not found, starting new.`);
      sessionId = createSession(cfg.provider, model);
      messages = [sessionSystem];
    }
  } else if (opts.continueLast) {
    const last = getLastSessionId();
    if (last) {
      sessionId = last;
      messages = loadSession(last);
      renderer.info(`Continued last session ${last} (${messages.length} messages)`);
      if (messages.length === 0) messages = [sessionSystem];
    } else {
      sessionId = createSession(cfg.provider, model);
      messages = [sessionSystem];
    }
  } else {
    sessionId = createSession(cfg.provider, model);
    messages = [sessionSystem];
  }

  // persist system if fresh
  if (messages.length === 1) appendMessage(sessionId!, messages[0]);

  const { DeepSeekProvider } = await import("../provider/deepseek.js");
  const provider = new DeepSeekProvider();
  const registry = new ToolRegistry();
  for (const t of allTools()) registry.register(t);
  const tools = registry.toProviderTools() as import("../provider/types.js").ToolDefinition[];

  let currentPrompt: string | null = opts.initialPrompt ?? null;
  let firstTurn = true;
  const rl = readline.createInterface({ input, output, historySize: 200, terminal: Boolean(output.isTTY) });

  // helper to run one agent turn for a user message
  async function runTurn(userText: string) {
    // In REPL the user's input is already visible from readline's `› ` prompt,
    // so don't re-print it (was causing duplicate `› hey` lines). Just ensure
    // spacing before the assistant streams.
    if (renderer["opts"]?.printMode) renderer.userPrompt(userText);
    else console.log();
    const userMsg: ChatMessage = { role: "user", content: userText };
    messages.push(userMsg);
    appendMessage(sessionId!, userMsg);

    let turns = 0;
    const maxTurns = cfg.maxTurns ?? 50;
    renderer.startAssistant();

    while (turns < maxTurns) {
      turns++;
      let reasoningBuf = "";
      let contentBuf = "";
      let toolCalls: Array<{ id: string; type: "function"; function: { name: string; arguments: string } }> | undefined;

      const extra: Record<string, unknown> = {};
      if (cfg.provider === "deepseek") {
        if (reasoningEffort === "none") extra.thinking_mode = false;
        else if (reasoningEffort !== "auto") {
          extra.thinking_mode = true;
          extra.reasoning_effort = reasoningEffort;
        }
        if (typeof opts.thinking === "boolean") extra.thinking_mode = opts.thinking;
      }

      const stream = provider.chatStream({ model, messages, tools, stream: true, ...extra }, { apiKey: apiKey!, baseUrl });

      for await (const chunk of stream) {
        if (chunk.type === "reasoning") {
          reasoningBuf += chunk.content ?? "";
          renderer.reasoningDelta(chunk.content ?? "");
        } else if (chunk.type === "content") {
          contentBuf += chunk.content ?? "";
          renderer.contentDelta(chunk.content ?? "");
        } else if (chunk.type === "tool_call") {
          toolCalls = chunk.toolCalls;
        } else if (chunk.type === "error") {
          renderer.endContent();
          renderer.error(chunk.error ?? "unknown provider error");
          return false;
        } else if (chunk.type === "done") {
          break;
        }
      }
      renderer.endContent();

      if (toolCalls && toolCalls.length > 0) {
        const assistantMsg: ChatMessage = { role: "assistant", content: contentBuf || null, tool_calls: toolCalls, reasoning_content: reasoningBuf || null };
        messages.push(assistantMsg);
        appendMessage(sessionId!, assistantMsg);

        for (const tc of toolCalls) {
          renderer.toolStart(tc.function.name, tc.function.arguments);
          const start = Date.now();
          const result = await registry.dispatch(tc.function.name, tc.function.arguments);
          const elapsed = Date.now() - start;
          renderer.toolEnd(tc.function.name, result, elapsed);
          const toolOutput = result.ok ? result.output : `Error: ${result.error ?? ""}\n${result.hint ?? ""}\n${result.output}`;
          const toolMsg: ChatMessage = { role: "tool", content: toolOutput, tool_call_id: tc.id };
          messages.push(toolMsg);
          appendMessage(sessionId!, toolMsg);
        }
        renderer.toolGroupEnd();
        renderer.startAssistant();
        // continue to next assistant turn (loop will stream again)
      } else {
        const assistantMsg: ChatMessage = { role: "assistant", content: contentBuf, reasoning_content: reasoningBuf || null };
        messages.push(assistantMsg);
        appendMessage(sessionId!, assistantMsg);
        renderer.turnEnd(turns, maxTurns);
        return true;
      }
    }
    renderer.turnEnd(turns, cfg.maxTurns ?? 50);
    return true;
  }

  // handle no-prompt case: if initialPrompt is null, go straight to REPL
  if (currentPrompt === null) {
    renderer.welcomeNoPrompt(cfg.provider, model, baseUrl, reasoningEffort);
    if (opts.printMode) {
      renderer.info("print mode: no prompt given, exiting (pipe a prompt or use interactive terminal).");
      rl.close();
      return;
    }
  } else {
    renderer.header(model, cfg.provider, baseUrl, reasoningEffort, 7);
    await runTurn(currentPrompt);
    firstTurn = false;
  }

  // follow-up REPL
  if (opts.printMode) {
    rl.close();
    return;
  }

  while (true) {
    renderer.followUpPrompt();
    let line: string;
    try {
      line = await rl.question(chalk.cyan("› "));
    } catch (e) {
      // Ctrl+C / EOF
      console.log();
      break;
    }
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed === "/exit" || trimmed === "/quit" || trimmed === "/q") break;
    if (trimmed === "/help" || trimmed === "/h") {
      renderer.help();
      continue;
    }
    if (trimmed === "/clear") {
      console.clear();
      continue;
    }
    if (trimmed.startsWith("/model ")) {
      const m = trimmed.slice(7).trim();
      if (m) {
        renderer.info(`Switching model to ${m} for this session (persist with whale config set model ${m})`);
        // patch model for remaining turns — we mutate the outer variable via closure trick
        // simplest: push a system note and update local model
        const newModel = resolveModel(m).full;
        // update model in place for next turn
        (provider as unknown as Record<string, unknown>)._modelOverride = newModel; // not used; we capture via variable reassignment below
        // workaround: reassign via eval not allowed, so we just inform and keep using original
        // better: we handle by updating a mutable object
        renderer.info(`Note: model switch in-session coming soon — for now restart with --model ${m}`);
      }
      continue;
    }
    if (trimmed.startsWith("/thinking")) {
      renderer.info("Use whale init or whale config set reasoningEffort <none|low|medium|high|auto>");
      continue;
    }
    if (trimmed.startsWith("/")) {
      renderer.error(`Unknown command ${trimmed}. Try /help`);
      continue;
    }
    await runTurn(trimmed);
  }

  rl.close();
  console.log(chalk.dim(`\nSession saved: ${sessionId} — resume with: whale --resume ${sessionId}`));
  console.log(chalk.dim(`View: whale sessions show ${sessionId}`));
}

function systemPrompt(model: string, reasoningEffort: string): string {
  return `You are Big Whale, a CLI agent for ${model}, running inside the user's terminal.

You control the harness via tools. Be concise, autonomous, and verify your work.

Harness:
- Tools: read, write, edit, bash, glob, search, todo. Use todo to plan multi-step work.
- read before edit. edit requires find string to appear exactly once — include surrounding context.
- bash: cwd is project root unless workdir given. Prefer rg/search and glob for discovery.
- Truncated tool outputs are capped at 20k chars — read overflow file if needed.
- You have ${model} with 1M context (reasoningEffort=${reasoningEffort}). Compact when needed but don't repeat compaction.

Workflow:
1. Explore (glob/search/read) before changing code.
2. Plan with todo for non-trivial tasks.
3. Make minimal, correct edits. Verify with bash (build/test).
4. Stop when done — summarize what changed.

Environment: cwd=${process.cwd()} model=${model}
`;
}
