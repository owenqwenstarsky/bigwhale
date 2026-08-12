export type Role = "system" | "user" | "assistant" | "tool";

export interface ChatMessage {
  role: Role;
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  reasoning_content?: string | null;
}

export interface ToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  tools?: ToolDefinition[];
  tool_choice?: "auto" | "none" | { type: "function"; function: { name: string } };
  temperature?: number;
  max_tokens?: number;
  stream: true;
  // DeepSeek extensions — verified during Phase 1.1 probe
  // thinking_mode / reasoning_effort etc. may be needed
  [key: string]: unknown;
}

export interface StreamChunk {
  type: "content" | "reasoning" | "tool_call" | "done" | "error";
  content?: string;
  toolCalls?: ToolCall[];
  error?: string;
  usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
}

export interface Provider {
  chatStream(req: ChatRequest, opts: { apiKey: string; baseUrl: string; signal?: AbortSignal }): AsyncIterable<StreamChunk>;
  listModels(opts: { apiKey: string; baseUrl: string }): Promise<string[]>;
}
