import * as readline from "node:readline/promises";
import chalk from "chalk";
import {
  loadConfig,
  saveConfig,
  defaultConfig,
  isOnboarded,
  PROVIDERS,
  REASONING_EFFORTS,
  resolveModel,
  ALIAS_MAP,
  type WhaleConfig,
  type ProviderId,
  type ReasoningEffort,
} from "./index.js";

// ---------- prompt helpers ----------

function isInteractive(): boolean {
  return Boolean(process.stdin.isTTY && process.stdout.isTTY);
}

async function promptSelect<T extends string>(rl: readline.Interface, question: string, options: Array<{ id: T; label: string; description?: string }>, def: T): Promise<T> {
  const lines = options.map((o, i) => `  ${i + 1}) ${o.label}${o.description ? chalk.dim(` — ${o.description}`) : ""}`);
  console.log(chalk.bold(question));
  for (const l of lines) console.log(l);
  const defIdx = options.findIndex((o) => o.id === def);
  const defHint = defIdx >= 0 ? ` [${defIdx + 1}]` : "";
  while (true) {
    const ans = (await rl.question(chalk.cyan(`  Choose 1-${options.length}${defHint} (or name): `))).trim();
    if (!ans) return def;
    // numeric
    const n = Number(ans);
    if (Number.isInteger(n) && n >= 1 && n <= options.length) return options[n - 1].id;
    // by id/label (case-insensitive)
    const low = ans.toLowerCase();
    const hit = options.find((o) => o.id.toLowerCase() === low || o.label.toLowerCase() === low);
    if (hit) return hit.id;
    console.log(chalk.yellow(`  Invalid choice "${ans}". Enter 1-${options.length} or a name.`));
  }
}

async function promptInput(rl: readline.Interface, question: string, def: string, opts?: { allowEmpty?: boolean; validate?: (v: string) => string | null }): Promise<string> {
  const hint = def ? chalk.dim(` [${def}]`) : "";
  while (true) {
    console.log(chalk.bold(question) + hint);
    const ans = (await rl.question(chalk.cyan("  > "))).trim();
    const val = ans || def;
    if (!val && !opts?.allowEmpty) {
      console.log(chalk.yellow("  Please enter a value."));
      continue;
    }
    if (opts?.validate) {
      const err = opts.validate(val);
      if (err) {
        console.log(chalk.yellow(`  ${err}`));
        continue;
      }
    }
    return val;
  }
}

// ---------- public API ----------

export function needsOnboarding(): boolean {
  return !isOnboarded();
}

/**
 * Run the first-run onboarding flow. Prompts for provider, model, reasoning effort,
 * saves to ~/.big-whale/config.json and returns the new config.
 * If not interactive and not forced, returns defaults without prompting.
 */
export async function runOnboarding(opts?: { force?: boolean; interactive?: boolean }): Promise<WhaleConfig> {
  const interactive = opts?.interactive ?? isInteractive();
  const existing = loadConfig();

  if (!opts?.force && isOnboarded(existing)) {
    return existing;
  }

  if (!interactive) {
    // non-interactive — just persist defaults as onboarded so we don't loop
    const cfg: WhaleConfig = { ...defaultConfig(), ...existing, onboarded: true };
    // ensure provider/model defaults are valid
    if (!cfg.provider) cfg.provider = "deepseek";
    if (!cfg.model) {
      cfg.model = PROVIDERS[cfg.provider].models[0].full;
      cfg.modelAlias = PROVIDERS[cfg.provider].models[0].alias;
    }
    if (!cfg.reasoningEffort) cfg.reasoningEffort = "auto";
    saveConfig(cfg);
    return cfg;
  }

  console.log();
  console.log(chalk.cyan.bold("🐳 Welcome to Big Whale!"));
  console.log(chalk.dim("Let's set up your defaults. You can change them anytime with ") + chalk.bold("whale init") + chalk.dim(" or ") + chalk.bold("whale config set <key> <value>") + chalk.dim("."));
  console.log();

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

  try {
    // 1) Provider
    const providerOptions = Object.values(PROVIDERS).map((p) => ({
      id: p.id as ProviderId,
      label: p.label,
      description: p.description,
    }));
    const provider = await promptSelect<ProviderId>(rl, "Which provider do you want to use?", providerOptions, (existing.provider as ProviderId) ?? "deepseek");

    const meta = PROVIDERS[provider];

    // 2) Model + baseUrl (custom needs free-form)
    let model: string;
    let modelAlias: string;
    let baseUrl: string;
    if (provider === "custom") {
      baseUrl = await promptInput(rl, "Custom provider base URL (OpenAI-compatible, e.g. https://api.example.com/v1)", existing.baseUrl || "https://api.example.com/v1", {
        validate: (v) => {
          try {
            const u = new URL(v);
            if (!u.protocol.startsWith("http")) return "URL must start with http:// or https://";
            return null;
          } catch {
            return "Invalid URL";
          }
        },
      });
      const defaultModel = existing.model || "deepseek-v4-flash";
      model = await promptInput(rl, "Default model for custom endpoint (full model id)", defaultModel);
      // derive alias if it matches known aliases, otherwise keep as custom
      const resolved = resolveModel(model);
      if (ALIAS_MAP[model.toLowerCase()] !== undefined || ["flash", "pro"].includes(model.toLowerCase())) {
        modelAlias = resolved.alias;
      } else if (resolved.full === model) {
        // unknown full id — keep custom alias so we don't mislabel
        modelAlias = "custom";
      } else {
        modelAlias = resolved.alias;
      }
    } else {
      baseUrl = meta.baseUrl;
      const modelOptions = meta.models.map((m) => ({
        id: m.alias as string,
        label: `${m.label} (${m.full})`,
        description: m.description,
      }));
      const defaultModelAlias = (existing.provider === provider ? (existing.modelAlias as string) : null) ?? meta.models[0].alias;
      const chosenAlias = await promptSelect<string>(rl, `Default model for ${meta.label}?`, modelOptions, defaultModelAlias);
      const chosenModel = meta.models.find((m) => m.alias === chosenAlias) ?? meta.models[0];
      // keep provider-specific full name; don't re-resolve through global map
      modelAlias = chosenModel.alias as string;
      model = chosenModel.full;
    }

    // 3) Reasoning effort
    const effortOptions = REASONING_EFFORTS.map((r) => ({ id: r.id as string, label: r.label, description: r.description }));
    const defaultEffort = (existing.reasoningEffort as string) ?? "auto";
    const reasoningEffort = (await promptSelect<string>(rl, "Default reasoning effort?", effortOptions, defaultEffort)) as ReasoningEffort;

    const cfg: WhaleConfig = {
      ...existing,
      version: 1,
      provider,
      model,
      modelAlias: modelAlias as WhaleConfig["modelAlias"],
      baseUrl,
      reasoningEffort,
      // keep deprecated thinking in sync
      thinking: reasoningEffort === "none" ? false : reasoningEffort === "auto" ? "auto" : true,
      onboarded: true,
    };

    saveConfig(cfg);

    console.log();
    console.log(chalk.green("✓ Saved defaults to ") + chalk.dim("~/.big-whale/config.json"));
    console.log(chalk.dim(`  provider: ${cfg.provider}  model: ${cfg.model}  baseUrl: ${cfg.baseUrl}  reasoning: ${cfg.reasoningEffort}`));
    const hint = cfg.provider === "custom" ? "CUSTOM_API_KEY/OPENAI_API_KEY" : (await import("./index.js")).getApiKeyEnvHint(cfg.provider);
    if (!(await import("./index.js")).getApiKeyForProvider(cfg.provider)) {
      console.log(chalk.yellow(`  No API key detected. Set ${hint} for ${cfg.provider}.`));
    }
    console.log(chalk.dim("  Run ") + chalk.bold("whale init") + chalk.dim(" to change them, or ") + chalk.bold("whale --help") + chalk.dim(" for all options."));
    console.log();

    return cfg;
  } finally {
    rl.close();
  }
}

/**
 * Ensure onboarding has been completed. Called at CLI startup.
 * Skips when running --help/--version/config/init/sessions/auth or non-interactive (unless forced).
 */
export async function ensureOnboardedIfNeeded(argv: string[], opts?: { force?: boolean }): Promise<void> {
  const skipCommands = ["--help", "-h", "--version", "-v", "config", "init", "onboarding", "auth", "sessions"];
  const hasSkip = argv.some((a) => skipCommands.includes(a));
  if (hasSkip && !opts?.force) return;
  if (!needsOnboarding() && !opts?.force) return;
  await runOnboarding({ force: opts?.force });
}
