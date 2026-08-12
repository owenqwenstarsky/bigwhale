import type { ChatRequest, Provider, StreamChunk, ToolCall } from "./types.js";

/**
 * DeepSeek provider — thin fetch + SSE parser.
 * Handles DeepSeek-specific fields: reasoning_content, tool_calls interleaving.
 * See plan §6.2 and deepseek-harness quirks (16 behaviours) — probed in Phase 1.1.
 */
function chatCompletionsUrl(baseUrl: string): string {
  const b = baseUrl.replace(/\/$/, "");
  // baseUrl may already include /v1 (e.g. https://openrouter.ai/api/v1, https://litellm.../v1, https://api.fireworks.ai/inference/v1)
  if (b.endsWith("/v1")) return `${b}/chat/completions`;
  return `${b}/v1/chat/completions`;
}
function modelsUrl(baseUrl: string): string {
  const b = baseUrl.replace(/\/$/, "");
  if (b.endsWith("/v1")) return `${b}/models`;
  return `${b}/v1/models`;
}

export class DeepSeekProvider implements Provider {
  async *chatStream(
    req: ChatRequest,
    opts: { apiKey: string; baseUrl: string; signal?: AbortSignal }
  ): AsyncIterable<StreamChunk> {
    const url = chatCompletionsUrl(opts.baseUrl);
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${opts.apiKey}`,
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify({ ...req, stream: true }),
      signal: opts.signal,
    });

    if (!res.ok || !res.body) {
      const txt = await res.text().catch(() => "");
      yield { type: "error", error: `DeepSeek ${res.status}: ${txt.slice(0, 1000)}` };
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    // Accumulate tool call fragments by index
    const toolCallAccum: Map<number, ToolCall> = new Map();

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith(":")) continue;
        if (!trimmed.startsWith("data:")) continue;
        const data = trimmed.slice(5).trim();
        if (data === "[DONE]") {
          // flush any accumulated tool calls
          if (toolCallAccum.size > 0) {
            yield { type: "tool_call", toolCalls: [...toolCallAccum.values()] };
          }
          yield { type: "done" };
          return;
        }
        let evt: Record<string, unknown>;
        try {
          evt = JSON.parse(data) as Record<string, unknown>;
        } catch {
          continue;
        }
        const choices = (evt.choices as unknown[]) ?? [];
        const first = choices[0] as Record<string, unknown> | undefined;
        if (!first) {
          // usage event sometimes comes outside choices
          const usage = evt.usage as StreamChunk["usage"] | undefined;
          if (usage) yield { type: "done", usage };
          continue;
        }
        const delta = (first.delta ?? first.message ?? {}) as Record<string, unknown>;
        // DeepSeek sends reasoning_content alongside content
        const reasoning = delta.reasoning_content as string | undefined;
        if (reasoning) yield { type: "reasoning", content: reasoning };

        const content = delta.content as string | null | undefined;
        if (typeof content === "string" && content.length > 0) {
          yield { type: "content", content };
        }

        const toolCalls = delta.tool_calls as Array<{
          index: number;
          id?: string;
          type?: string;
          function?: { name?: string; arguments?: string };
        }> | undefined;
        if (toolCalls) {
          for (const tc of toolCalls) {
            const idx = tc.index ?? 0;
            const existing = toolCallAccum.get(idx) ?? {
              id: tc.id ?? `call_${idx}`,
              type: "function" as const,
              function: { name: "", arguments: "" },
            };
            if (tc.id) existing.id = tc.id;
            if (tc.function?.name) existing.function.name = tc.function.name;
            if (tc.function?.arguments) existing.function.arguments += tc.function.arguments;
            toolCallAccum.set(idx, existing);
          }
        }

        // Some providers send finish_reason; flush tool calls then
        const finish = first.finish_reason as string | undefined;
        if (finish === "tool_calls" && toolCallAccum.size > 0) {
          yield { type: "tool_call", toolCalls: [...toolCallAccum.values()] };
          toolCallAccum.clear();
        }
        if (finish && finish !== "tool_calls") {
          const usage = evt.usage as StreamChunk["usage"] | undefined;
          if (usage) yield { type: "done", usage };
          else if (toolCallAccum.size > 0) {
            yield { type: "tool_call", toolCalls: [...toolCallAccum.values()] };
            toolCallAccum.clear();
          }
        }
      }
    }
    // A server is allowed to close the stream without a trailing newline. Parse
    // that final SSE event too; otherwise the last content/tool fragment is lost.
    const finalLine = buf.trim();
    if (finalLine.startsWith("data:")) {
      const data = finalLine.slice(5).trim();
      try {
        const evt = JSON.parse(data) as Record<string, unknown>;
        const first = (evt.choices as unknown[] | undefined)?.[0] as Record<string, unknown> | undefined;
        const delta = (first?.delta ?? first?.message ?? {}) as Record<string, unknown>;
        if (typeof delta.reasoning_content === "string") yield { type: "reasoning", content: delta.reasoning_content };
        if (typeof delta.content === "string" && delta.content) yield { type: "content", content: delta.content };
        const finalCalls = delta.tool_calls as Array<{ index?: number; id?: string; type?: string; function?: { name?: string; arguments?: string } }> | undefined;
        for (const tc of finalCalls ?? []) {
          const idx = tc.index ?? 0;
          const existing = toolCallAccum.get(idx) ?? { id: tc.id ?? `call_${idx}`, type: "function" as const, function: { name: "", arguments: "" } };
          if (tc.id) existing.id = tc.id;
          if (tc.function?.name) existing.function.name = tc.function.name;
          if (tc.function?.arguments) existing.function.arguments += tc.function.arguments;
          toolCallAccum.set(idx, existing);
        }
      } catch {
        // Ignore a malformed trailing event; earlier chunks remain usable.
      }
    }
    if (toolCallAccum.size > 0) yield { type: "tool_call", toolCalls: [...toolCallAccum.values()] };
    yield { type: "done" };
  }

  async listModels(opts: { apiKey: string; baseUrl: string }): Promise<string[]> {
    const url = modelsUrl(opts.baseUrl);
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${opts.apiKey}` },
    });
    if (!res.ok) throw new Error(`listModels ${res.status}: ${await res.text()}`);
    const data = (await res.json()) as { data: Array<{ id: string }> };
    return (data.data ?? []).map((m) => m.id);
  }
}
