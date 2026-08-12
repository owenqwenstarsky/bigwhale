import chalk from "chalk";

/**
 * Clean, minimal TUI. Focus on readability:
 *  - single startup banner (no duplicates)
 *  - dim reasoning, white content, indented tool output
 *  - lightweight spinners, no heavy HR lines
 */

export interface RendererOpts {
  printMode: boolean;
  verbose?: boolean;
}

const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

function stripAnsi(s: string): string {
  return s.replace(/\u001b\[[0-9;]*m/g, "");
}

function truncatePreview(s: string, maxLines = 8, maxChars = 1200): string {
  const lines = s.split("\n");
  let out = lines.slice(0, maxLines).join("\n");
  if (lines.length > maxLines) out += chalk.dim(`\n… +${lines.length - maxLines} more lines`);
  if (out.length > maxChars) out = out.slice(0, maxChars) + chalk.dim("…");
  return out;
}

export class Renderer {
  private reasoningActive = false;
  private spinnerTimer?: NodeJS.Timeout;
  private spinnerFrame = 0;
  private toolStartMs = 0;

  constructor(private opts: RendererOpts) {}

  header(model: string, provider: string, baseUrl: string, reasoningEffort: string, tools: number) {
    if (this.opts.printMode) return;
    // Single concise banner — no baseUrl spam, no double HR
    console.log();
    console.log(
      chalk.cyan.bold("🐳 Big Whale") +
        chalk.dim(`  ${provider} · ${model}  ·  ${tools} tools  ·  ${reasoningEffort}`)
    );
    if (provider === "custom") {
      console.log(chalk.dim(`  ${baseUrl}`));
    }
    console.log();
  }

  welcomeNoPrompt(provider: string, model: string, baseUrl: string, reasoningEffort: string) {
    if (this.opts.printMode) return;
    // Single banner for no-prompt REPL — replaces header, not duplicates it
    console.log();
    console.log(
      chalk.cyan.bold("🐳 Big Whale") +
        chalk.dim(`  ${provider} · ${model}  ·  ${reasoningEffort}`)
    );
    if (provider === "custom") {
      console.log(chalk.dim(`  ${baseUrl}`));
    }
    console.log(chalk.dim("  Enter a message, or /help for commands · Ctrl+C to exit"));
    console.log();
  }

  userPrompt(prompt: string) {
    if (this.opts.printMode) {
      console.log(`\n> ${prompt}\n`);
      return;
    }
    // Clean user block
    console.log(chalk.bold("›") + " " + chalk.white(prompt));
  }

  // ---- streaming ----

  startAssistant() {
    if (this.opts.printMode) return;
    // no prefix needed — content streams directly; keeps screen clean
  }

  reasoningDelta(text: string) {
    if (this.opts.printMode) {
      process.stdout.write(chalk.dim(text));
      return;
    }
    if (!this.reasoningActive) {
      this.reasoningActive = true;
      process.stdout.write(chalk.dim("  ") + chalk.dim.italic(text));
      return;
    }
    process.stdout.write(chalk.dim.italic(text));
  }

  endReasoning() {
    if (!this.reasoningActive) return;
    process.stdout.write("\n");
    this.reasoningActive = false;
  }

  contentDelta(text: string) {
    if (this.reasoningActive) this.endReasoning();
    if (this.opts.printMode) {
      process.stdout.write(text);
      return;
    }
    process.stdout.write(text);
  }

  endContent() {
    if (this.reasoningActive) this.endReasoning();
    process.stdout.write("\n");
  }

  // ---- tool calls ----

  toolStart(name: string, argsJson: string) {
    if (this.reasoningActive) this.endReasoning();
    this.toolStartMs = Date.now();
    let pretty = "";
    try {
      const args = JSON.parse(argsJson || "{}");
      if (name === "read" && args.path) pretty = chalk.dim(args.path);
      else if (name === "write" && args.path) pretty = chalk.dim(`${args.path} (${(args.content ?? "").length} chars)`);
      else if (name === "edit" && args.path) pretty = chalk.dim(args.path);
      else if (name === "bash" && args.command) pretty = chalk.dim(truncatePreview(args.command, 1, 120).replace(/\n/g, " "));
      else if ((name === "glob" || name === "search") && args.pattern) pretty = chalk.dim(args.pattern);
      else pretty = chalk.dim(argsJson.slice(0, 160));
    } catch {
      pretty = chalk.dim(argsJson.slice(0, 160));
    }

    if (this.opts.printMode) {
      console.log(`\n▶ ${name} ${stripAnsi(pretty)}`);
      return;
    }

    // single line with subtle spinner — no extra HR
    process.stdout.write(`\n${chalk.dim("·")} ${chalk.bold(name)} ${pretty} `);
    this.spinnerFrame = 0;
    this.spinnerTimer = setInterval(() => {
      const frame = SPINNER_FRAMES[this.spinnerFrame++ % SPINNER_FRAMES.length];
      process.stdout.write(`\x1b[2K\r${chalk.yellow(frame)} ${chalk.bold(name)} ${pretty}  ${chalk.dim(`${Date.now() - this.toolStartMs}ms`)}`);
    }, 80);
  }

  toolEnd(name: string, result: { ok: boolean; output: string; error?: string; truncated?: boolean }, elapsedMs?: number) {
    if (this.spinnerTimer) {
      clearInterval(this.spinnerTimer);
      this.spinnerTimer = undefined;
      process.stdout.write("\x1b[2K\r");
    }
    const ms = elapsedMs ?? Date.now() - this.toolStartMs;
    const elapsed = chalk.dim(`${ms}ms`);

    if (this.opts.printMode) {
      const out = result.ok ? result.output : `Error: ${result.error ?? ""}\n${result.output}`;
      const icon = result.ok ? "✓" : "✗";
      console.log(`${icon} ${name} ${elapsed}\n${truncatePreview(out)}`);
      if (result.truncated) console.log(chalk.dim("(truncated)"));
      return;
    }

    if (result.ok) {
      console.log(`${chalk.dim("·")} ${chalk.bold(name)} ${elapsed} ${chalk.green("✓")}`);
      if (result.output.trim()) {
        const preview = truncatePreview(result.output, 6, 900);
        for (const line of preview.split("\n")) {
          console.log(chalk.dim("  ") + chalk.dim(line));
        }
        if (result.truncated) console.log(chalk.dim("  … truncated"));
      }
    } else {
      console.log(`${chalk.dim("·")} ${chalk.bold(name)} ${elapsed} ${chalk.red("✗")}`);
      if (result.error) console.log(chalk.dim("  ") + chalk.red(result.error));
      if (result.output.trim()) {
        const preview = truncatePreview(result.output, 6, 900);
        for (const line of preview.split("\n")) {
          console.log(chalk.dim("  ") + chalk.dim(line));
        }
      }
    }
  }

  toolGroupEnd() {
    if (this.opts.printMode) return;
    // tiny breathing room, no HR
    console.log();
  }

  turnEnd(turns: number, maxTurns: number) {
    if (this.opts.printMode) return;
    if (turns >= maxTurns) {
      console.log(chalk.yellow(`  — reached max turns ${maxTurns} —`));
    }
  }

  followUpPrompt() {
    if (this.opts.printMode) return;
    // Minimal — just a blank line. The `› ` is printed by readline question.
    console.log();
  }

  error(msg: string) {
    console.error(chalk.red("✗ ") + msg);
  }

  info(msg: string) {
    console.log(chalk.dim(msg));
  }

  help() {
    console.log(chalk.bold("\nCommands:"));
    console.log("  /help              show this help");
    console.log("  /model <name>      switch model for next turn");
    console.log("  /thinking <mode>   reasoning effort (none|low|medium|high|auto)");
    console.log("  /clear             clear screen");
    console.log("  /exit, /quit       exit");
    console.log(chalk.dim("\nJust type a message and press Enter to send a follow-up."));
  }
}
