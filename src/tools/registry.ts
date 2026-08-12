import { z } from "zod";

export interface ToolResult {
  ok: boolean;
  output: string;
  error?: string;
  truncated?: boolean;
  hint?: string;
}

export interface ToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>; // JSON Schema
  schema: z.ZodTypeAny;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  execute: (args: any) => Promise<ToolResult>;
}

export class ToolRegistry {
  private tools = new Map<string, ToolSpec>();

  register(spec: ToolSpec) {
    this.tools.set(spec.name, spec);
  }

  list(): ToolSpec[] {
    return [...this.tools.values()];
  }

  get(name: string): ToolSpec | undefined {
    return this.tools.get(name);
  }

  toProviderTools() {
    return this.list().map((t) => ({
      type: "function" as const,
      function: {
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      },
    }));
  }

  async dispatch(name: string, argsJson: string): Promise<ToolResult> {
    const spec = this.tools.get(name);
    if (!spec) return { ok: false, output: "", error: `Unknown tool: ${name}`, hint: `Available: ${[...this.tools.keys()].join(", ")}` };
    let args: unknown;
    try {
      args = JSON.parse(argsJson || "{}");
    } catch (e) {
      return { ok: false, output: "", error: `Invalid JSON args: ${e instanceof Error ? e.message : String(e)}` };
    }
    const parsed = spec.schema.safeParse(args);
    if (!parsed.success) {
      return { ok: false, output: "", error: `Invalid args: ${parsed.error.message}`, hint: spec.description };
    }
    try {
      return await spec.execute(parsed.data);
    } catch (e) {
      return { ok: false, output: "", error: e instanceof Error ? e.message : String(e) };
    }
  }
}
