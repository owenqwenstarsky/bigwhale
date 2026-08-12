import { z } from "zod";
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { execSync, spawn } from "node:child_process";
import type { ToolSpec, ToolResult } from "./registry.js";

const MAX_OUTPUT = 20_000;

function truncate(s: string): { text: string; truncated: boolean } {
  if (s.length <= MAX_OUTPUT) return { text: s, truncated: false };
  return { text: s.slice(0, MAX_OUTPUT) + `\n...[truncated ${s.length - MAX_OUTPUT} chars, total ${s.length}]`, truncated: true };
}

export function makeReadTool(): ToolSpec {
  return {
    name: "read",
    description: "Read a file. Prefer this before editing. Returns content or error with hint. Args: path (required), offset/limit for window.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "file path relative to cwd or absolute" },
        offset: { type: "number", description: "1-based start line" },
        limit: { type: "number", description: "max lines" },
      },
      required: ["path"],
      additionalProperties: false,
    },
    schema: z.object({ path: z.string(), offset: z.number().optional(), limit: z.number().optional() }),
    execute: async ({ path, offset, limit }: { path: string; offset?: number; limit?: number }): Promise<ToolResult> => {
      try {
        const raw = readFileSync(path, "utf-8");
        const lines = raw.split("\n");
        // Treat 0 as an explicit value (it means no lines), while keeping the
        // public offset 1-based. Negative values are clamped to safe bounds.
        const start = offset === undefined ? 0 : Math.max(0, Math.floor(offset) - 1);
        const end = limit === undefined ? undefined : start + Math.max(0, Math.floor(limit));
        const slice = end === undefined ? lines.slice(start).join("\n") : lines.slice(start, end).join("\n");
        const { text, truncated } = truncate(slice);
        return { ok: true, output: text, truncated };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return { ok: false, output: "", error: msg, hint: `Check path. cwd: ${process.cwd()}` };
      }
    },
  };
}

export function makeWriteTool(): ToolSpec {
  return {
    name: "write",
    description: "Create or overwrite a file with full content. Creates parent dirs. Use for new files; use edit for patches.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string" },
        content: { type: "string", description: "full file content" },
      },
      required: ["path", "content"],
      additionalProperties: false,
    },
    schema: z.object({ path: z.string(), content: z.string() }),
    execute: async ({ path, content }: { path: string; content: string }): Promise<ToolResult> => {
      try {
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, content, "utf-8");
        return { ok: true, output: `Wrote ${content.length} bytes to ${path}` };
      } catch (e) {
        return { ok: false, output: "", error: e instanceof Error ? e.message : String(e) };
      }
    },
  };
}

export function makeEditTool(): ToolSpec {
  return {
    name: "edit",
    description: "Exact-match file edit. find must appear exactly once. Read file first. Args: path, find, replace.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string" },
        find: { type: "string", description: "exact text to replace (must be unique)" },
        replace: { type: "string", description: "replacement text" },
      },
      required: ["path", "find", "replace"],
      additionalProperties: false,
    },
    schema: z.object({ path: z.string(), find: z.string(), replace: z.string() }),
    execute: async ({ path, find, replace }: { path: string; find: string; replace: string }): Promise<ToolResult> => {
      try {
        const raw = readFileSync(path, "utf-8");
        const count = raw.split(find).length - 1;
        if (count === 0) return { ok: false, output: "", error: "find string not found", hint: "Read the file and copy exact whitespace." };
        if (count > 1) return { ok: false, output: "", error: `find string appears ${count} times, must be unique`, hint: "Include more surrounding context to make it unique." };
        writeFileSync(path, raw.replace(find, replace), "utf-8");
        return { ok: true, output: `Edited ${path}` };
      } catch (e) {
        return { ok: false, output: "", error: e instanceof Error ? e.message : String(e) };
      }
    },
  };
}

export function makeBashTool(): ToolSpec {
  return {
    name: "bash",
    description: "Run a bash command. Returns stdout/stderr and exit code. Use for builds, tests, git, etc. Args: command, workdir?, timeout_ms?",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string" },
        workdir: { type: "string" },
        timeout_ms: { type: "number" },
      },
      required: ["command"],
      additionalProperties: false,
    },
    schema: z.object({ command: z.string(), workdir: z.string().optional(), timeout_ms: z.number().optional() }),
    execute: async ({ command, workdir, timeout_ms }: { command: string; workdir?: string; timeout_ms?: number }): Promise<ToolResult> => {
      return new Promise((resolve) => {
        const cwd = workdir ?? process.cwd();
        const proc = spawn("bash", ["-c", command], { cwd, env: process.env, stdio: "pipe" });
        let out = "";
        let err = "";
        const t = timeout_ms ? setTimeout(() => proc.kill("SIGTERM"), timeout_ms) : null;
        proc.stdout.on("data", (d) => (out += d.toString()));
        proc.stderr.on("data", (d) => (err += d.toString()));
        proc.on("close", (code) => {
          if (t) clearTimeout(t);
          const combined = [out, err ? `\n[stderr]\n${err}` : "", `\n[exit ${code}]`].join("");
          const { text, truncated } = truncate(combined);
          if (code === 0) resolve({ ok: true, output: text, truncated });
          else resolve({ ok: false, output: text, truncated, error: `Exit ${code}` });
        });
        proc.on("error", (e) => {
          if (t) clearTimeout(t);
          resolve({ ok: false, output: "", error: e.message });
        });
      });
    },
  };
}

function globRegex(pattern: string): RegExp {
  // Match against slash-normalized paths relative to cwd. `**/` also matches
  // the root, so `**/*.ts` finds both `a.ts` and `src/a.ts`.
  let source = "";
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === "*" && pattern[i + 1] === "*") {
      i++;
      if (pattern[i + 1] === "/") { i++; source += "(?:.*/)?"; }
      else source += ".*";
    } else if (ch === "*") source += "[^/]*";
    else if (ch === "?") source += "[^/]";
    else source += ch.replace(/[.\\+^$(){}|[\\]]/g, "\\$&");
  }
  return new RegExp(`^${source}$`);
}

function filesUnder(dir: string, prefix = ""): string[] {
  const result: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) result.push(...filesUnder(full, rel));
    else if (entry.isFile()) result.push(rel);
  }
  return result;
}

export function makeGlobTool(): ToolSpec {
  return {
    name: "glob",
    description: "Find files by glob pattern. Args: pattern (e.g. **/*.ts), cwd?",
    parameters: {
      type: "object",
      properties: { pattern: { type: "string" }, cwd: { type: "string" } },
      required: ["pattern"],
      additionalProperties: false,
    },
    schema: z.object({ pattern: z.string(), cwd: z.string().optional() }),
    execute: async ({ pattern, cwd }: { pattern: string; cwd?: string }): Promise<ToolResult> => {
      try {
        const dir = cwd ?? process.cwd();
        const matches = filesUnder(dir).filter((file) => globRegex(pattern.replaceAll("\\\\", "/")).test(file)).slice(0, 200);
        return { ok: true, output: matches.length ? matches.join("\n") : "(no files)" };
      } catch (e) {
        return { ok: false, output: "", error: e instanceof Error ? e.message : String(e) };
      }
    },
  };
}

export function makeSearchTool(): ToolSpec {
  return {
    name: "search",
    description: "Ripgrep search. Args: pattern, path?, glob?",
    parameters: {
      type: "object",
      properties: {
        pattern: { type: "string" },
        path: { type: "string" },
        glob: { type: "string" },
      },
      required: ["pattern"],
      additionalProperties: false,
    },
    schema: z.object({ pattern: z.string(), path: z.string().optional(), glob: z.string().optional() }),
    execute: async ({ pattern, path, glob }: { pattern: string; path?: string; glob?: string }): Promise<ToolResult> => {
      try {
        const target = path ?? ".";
        const globArg = glob ? `--glob ${JSON.stringify(glob)}` : "";
        const cmd = `rg --no-heading --line-number ${JSON.stringify(pattern)} ${JSON.stringify(target)} ${globArg} 2>&1 | head -n 100`;
        const out = execSync(cmd, { encoding: "utf-8", timeout: 10_000 });
        const { text, truncated } = truncate(out || "(no matches)");
        return { ok: true, output: text, truncated };
      } catch (e) {
        const msg = e instanceof Error ? (e as unknown as { stdout?: string }).stdout ?? e.message : String(e);
        return { ok: true, output: typeof msg === "string" ? msg.slice(0, 5000) : "(no matches)" };
      }
    },
  };
}

export function makeTodoTool(): ToolSpec {
  return {
    name: "todo",
    description: "Track plan todos. Args: todos: {text, status: pending|in_progress|completed}[]",
    parameters: {
      type: "object",
      properties: {
        todos: {
          type: "array",
          items: {
            type: "object",
            properties: {
              text: { type: "string" },
              status: { enum: ["pending", "in_progress", "completed", "cancelled"] },
            },
            required: ["text", "status"],
          },
        },
      },
      required: ["todos"],
      additionalProperties: false,
    },
    schema: z.object({ todos: z.array(z.object({ text: z.string(), status: z.enum(["pending", "in_progress", "completed", "cancelled"]) })) }),
    execute: async ({ todos }: { todos: Array<{ text: string; status: string }> }): Promise<ToolResult> => {
      return { ok: true, output: todos.map((t) => `- [${t.status === "completed" ? "x" : t.status === "in_progress" ? ">" : " "}] ${t.text}`).join("\n") };
    },
  };
}

export function allTools(): ToolSpec[] {
  return [makeReadTool(), makeWriteTool(), makeEditTool(), makeBashTool(), makeGlobTool(), makeSearchTool(), makeTodoTool()];
}
