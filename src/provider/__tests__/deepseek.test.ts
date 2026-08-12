import { describe, it, expect, vi } from "vitest";
import { DeepSeekProvider } from "../deepseek.js";

function sseBody(lines: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(c) {
      for (const l of lines) c.enqueue(enc.encode(l + "\n"));
      c.close();
    },
  });
}

describe("DeepSeekProvider", () => {
  it("parses content and reasoning_content and tool_calls", async () => {
    const provider = new DeepSeekProvider();
    const sseLines = [
      'data: {"choices":[{"delta":{"reasoning_content":"We need to","content":""},"index":0}]}',
      'data: {"choices":[{"delta":{"content":"Hello"},"index":0}]}',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"read","arguments":"{\\"path\\":\\"README"}}]},"index":0}]}',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":".md\\"}"}}]},"index":0}],"finish_reason":"tool_calls"}',
      'data: [DONE]',
    ];

    const origFetch = globalThis.fetch;
    // @ts-expect-error mock
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      body: sseBody(sseLines),
      text: async () => "",
    }));

    const chunks = [];
    for await (const c of provider.chatStream(
      { model: "deepseek-v4-flash", messages: [{ role: "user", content: "hi" }], stream: true },
      { apiKey: "sk-test", baseUrl: "https://api.deepseek.com" }
    )) {
      chunks.push(c);
    }
    globalThis.fetch = origFetch;

    expect(chunks.some((c) => c.type === "reasoning" && c.content === "We need to")).toBe(true);
    expect(chunks.some((c) => c.type === "content" && c.content === "Hello")).toBe(true);
    const tc = chunks.find((c) => c.type === "tool_call");
    expect(tc?.toolCalls?.[0].function.name).toBe("read");
    expect(tc?.toolCalls?.[0].function.arguments).toContain("README");
  });

  it("returns error chunk on non-ok response", async () => {
    const provider = new DeepSeekProvider();
    const origFetch = globalThis.fetch;
    // @ts-expect-error mock
    globalThis.fetch = vi.fn(async () => ({ ok: false, status: 401, body: null, text: async () => "invalid key" }));
    const chunks = [];
    for await (const c of provider.chatStream(
      { model: "deepseek-v4-flash", messages: [], stream: true },
      { apiKey: "bad", baseUrl: "https://api.deepseek.com" }
    )) chunks.push(c);
    globalThis.fetch = origFetch;
    expect(chunks[0].type).toBe("error");
  });
});
