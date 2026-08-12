import type { ChatMessage, ToolDefinition } from "../provider/types.js";
import type { DeepSeekProvider } from "../provider/deepseek.js";
import { ToolRegistry } from "../tools/registry.js";
import { loadConfig, getApiKey, resolveModel, effectiveReasoningEffort, getApiKeyEnvHint } from "../config/index.js";
import { Renderer } from "../tui/renderer.js";

export interface AgentOptions {
  prompt: string;
  model?: string;
  baseUrl?: string;
  apiKey?: string;
  thinking?: boolean;
  reasoningEffort?: string;
  yolo?: boolean;
  printMode?: boolean;
  maxTurns?: number;
}

export async function runAgent(opts: AgentOptions) {
  const cfg = loadConfig();
  const modelInput = opts.model ?? cfg.model;
  const { full: model } = resolveModel(modelInput, cfg.provider);
  const baseUrl = opts.baseUrl ?? cfg.baseUrl;
  const reasoningEffort = effectiveReasoningEffort(cfg, opts.reasoningEffort);
  const apiKey = getApiKey({ apiKey: opts.apiKey, provider: cfg.provider });
  if (!apiKey) {
    const hint = getApiKeyEnvHint(cfg.provider);
    console.error(`Missing API key for provider "${cfg.provider}". Set ${hint} or pass --api-key.`);
    if (cfg.provider === "deepseek") console.error("Get a key at https://platform.deepseek.com/api_keys");
    if (cfg.provider === "openrouter") console.error("Get a key at https://openrouter.ai/keys");
    if (cfg.provider === "fireworks") console.error("Get a key at https://app.fireworks.ai/api-keys");
    if (cfg.provider === "custom") console.error(`Custom provider baseUrl: ${cfg.baseUrl}`);
    process.exit(1);
  }

  const { DeepSeekProvider } = await import("../provider/deepseek.js");
  const provider = new DeepSeekProvider();
  const { allTools } = await import("../tools/definitions.js");
  const registry = new ToolRegistry();
  for (const t of allTools()) registry.register(t);

  const renderer = new Renderer({ printMode: Boolean(opts.printMode) });
  renderer.header(model, cfg.provider, baseUrl, reasoningEffort, registry.list().length);
  renderer.userPrompt(opts.prompt);

  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt(model, reasoningEffort) },
    { role: "user", content: opts.prompt },
  ];

  const tools: ToolDefinition[] = registry.toProviderTools() as ToolDefinition[];
  let turns = 0;
  const maxTurns = opts.maxTurns ?? cfg.maxTurns ?? 50;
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

    const stream = provider.chatStream(
      { model, messages, tools, stream: true, ...extra },
      { apiKey, baseUrl }
    );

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
        return;
      } else if (chunk.type === "done") {
        break;
      }
    }
    renderer.endContent();

    if (toolCalls && toolCalls.length > 0) {
      messages.push({ role: "assistant", content: contentBuf || null, tool_calls: toolCalls, reasoning_content: reasoningBuf || null });
      for (const tc of toolCalls) {
        renderer.toolStart(tc.function.name, tc.function.arguments);
        const start = Date.now();
        const result = await registry.dispatch(tc.function.name, tc.function.arguments);
        const elapsed = Date.now() - start;
        renderer.toolEnd(tc.function.name, result, elapsed);
        const toolOutput = result.ok ? result.output : `Error: ${result.error ?? ""}\n${result.hint ?? ""}\n${result.output}`;
        messages.push({ role: "tool", content: toolOutput, tool_call_id: tc.id });
      }
      renderer.toolGroupEnd();
      renderer.startAssistant();
    } else {
      messages.push({ role: "assistant", content: contentBuf, reasoning_content: reasoningBuf || null });
      renderer.turnEnd(turns, maxTurns);
      break;
    }
  }
  if (turns >= maxTurns) renderer.turnEnd(turns, maxTurns);
}

function systemPrompt(model: string, reasoningEffort: string): string {
  return `You are Big Whale, a CLI agent for DeepSeek ${model}, running inside the user's terminal.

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
