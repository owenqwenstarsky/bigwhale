#!/usr/bin/env node
import { Command } from "commander";
import chalk from "chalk";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

function getVersion(): string {
  try {
    const dir = dirname(fileURLToPath(import.meta.url));
    // dist/cli.js -> ../package.json
    const pkgPath = join(dir, "..", "package.json");
    const pkg = JSON.parse(readFileSync(pkgPath, "utf-8"));
    return pkg.version ?? "0.1.0";
  } catch {
    return "0.1.0";
  }
}

import { ensureOnboardedIfNeeded } from "./config/onboarding.js";

const program = new Command();

program
  .name("whale")
  .description(
    "Big Whale — CLI agent for DeepSeek V4 Flash & Pro.\n" +
      "Like Muse / Codex / Pi, built for DeepSeek's OpenAI-compatible API.\n" +
      "Set DEEPSEEK_API_KEY and run: whale \"fix the failing test\""
  )
  .version(getVersion(), "-v, --version", "output the version number")
  .helpOption("-h, --help", "display help for command");

program
  .argument("[prompt]", "initial prompt for the agent")
  .option("-m, --model <model>", "model to use (flash | pro | full name)")
  .option("--base-url <url>", "override DeepSeek base URL")
  .option("--api-key <key>", "DeepSeek API key (or set DEEPSEEK_API_KEY)")
  .option("--thinking", "enable thinking/reasoning mode")
  .option("--no-thinking", "disable thinking mode")
  .option("--reasoning-effort <effort>", "reasoning effort (none|low|medium|high|auto)")
  .option("-p, --print", "non-interactive print mode (no TUI, stream to stdout)", false)
  .option("--yolo", "bypass approval prompts (dangerously)", false)
  .option("--continue", "continue the last session", false)
  .option("--resume <id>", "resume a session by id")
  .option("--verbose", "verbose logging", false)
  .option("--debug", "debug logging", false)
  .action(async (prompt: string | undefined, opts: Record<string, unknown>) => {
    await ensureOnboardedIfNeeded(process.argv.slice(2));
    const modelOpt = typeof opts.model === "string" ? opts.model : undefined;
    const common = {
      model: modelOpt,
      baseUrl: typeof opts.baseUrl === "string" ? opts.baseUrl : undefined,
      apiKey: typeof opts.apiKey === "string" ? opts.apiKey : undefined,
      thinking: typeof opts.thinking === "boolean" ? opts.thinking : undefined,
      reasoningEffort: typeof opts.reasoningEffort === "string" ? opts.reasoningEffort : undefined,
      yolo: Boolean(opts.yolo),
      printMode: Boolean(opts.print),
      resumeId: typeof opts.resume === "string" ? opts.resume : undefined,
      continueLast: Boolean(opts.continue),
    };

    // print mode is always single-shot (no REPL)
    if (common.printMode) {
      if (!prompt) {
        console.error("print mode requires a prompt: whale --print \"your prompt\"");
        process.exit(1);
      }
      const { runAgent } = await import("./agent/loop.js");
      await runAgent({ prompt, ...common });
      return;
    }

    // interactive mode: supports no prompt, follow-ups, and session persistence
    const { runInteractive } = await import("./agent/interactive.js");
    await runInteractive({ initialPrompt: prompt, ...common });
  });

program
  .command("config")
  .description("manage config (get/set)")
  .argument("<action>", "get | set | list | path")
  .argument("[key]", "config key")
  .argument("[value]", "config value")
  .action(async (action: string, key?: string, value?: string) => {
    const { handleConfig } = await import("./config/cli.js");
    await handleConfig(action, key, value);
  });

program
  .command("sessions")
  .description("manage sessions")
  .argument("[action]", "list | show | clean", "list")
  .argument("[id]", "session id for show")
  .action(async (action: string, id?: string) => {
    const { handleSessions } = await import("./session/cli.js");
    await handleSessions(action, id);
  });

program
  .command("followup")
  .description("send a follow-up message to the last session (non-interactive)")
  .argument("<message...>", "follow-up message")
  .option("-m, --model <model>", "override model")
  .option("--base-url <url>", "override base URL")
  .option("--reasoning-effort <effort>", "reasoning effort")
  .action(async (msgParts: string[], opts: Record<string, unknown>) => {
    const message = msgParts.join(" ");
    await ensureOnboardedIfNeeded(["followup"]);
    const { runInteractive } = await import("./agent/interactive.js");
    // run as follow-up to last session by passing continueLast true
    await runInteractive({
      initialPrompt: message,
      model: typeof opts.model === "string" ? opts.model : undefined,
      baseUrl: typeof opts.baseUrl === "string" ? opts.baseUrl : undefined,
      reasoningEffort: typeof opts.reasoningEffort === "string" ? opts.reasoningEffort : undefined,
      continueLast: true,
      printMode: false,
    });
  });

program
  .command("auth")
  .description("authenticate with DeepSeek")
  .option("--check", "check current key", false)
  .action(async (opts: { check?: boolean }) => {
    const { handleAuth } = await import("./config/auth.js");
    await handleAuth(opts);
  });

program
  .command("init")
  .alias("onboarding")
  .description("re-run first-run setup (provider, model, reasoning effort)")
  .option("-f, --force", "force re-run even if already onboarded", false)
  .action(async (opts: { force?: boolean }) => {
    const { runOnboarding } = await import("./config/onboarding.js");
    await runOnboarding({ force: true, interactive: true });
    if (opts.force) { /* already forced */ }
  });

program.parseAsync(process.argv);
