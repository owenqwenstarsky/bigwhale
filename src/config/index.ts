import { homedir } from "node:os";
import { join } from "node:path";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";

export type ProviderId = "deepseek" | "openrouter" | "fireworks" | "custom";
export type ModelAlias = "flash" | "pro" | "custom";
export type ReasoningEffort = "none" | "low" | "medium" | "high" | "auto";

export interface WhaleConfig {
  version: number;
  provider: ProviderId;
  model: string; // resolved full name
  modelAlias: ModelAlias;
  baseUrl: string;
  /** Preferred reasoning effort. "none" = no thinking, "auto" = model default. Kept as primary field. */
  reasoningEffort: ReasoningEffort;
  /** @deprecated legacy — kept for migration, mirrors reasoningEffort */
  thinking?: boolean | "auto";
  maxTurns: number;
  approvalMode: "ask" | "yolo" | "read-only";
  /** Whether first-run onboarding has completed */
  onboarded: boolean;
}

const DEFAULT_BASE_URL = "https://api.deepseek.com";

export const MODEL_MAP: Record<ModelAlias, string> = {
  flash: "deepseek-v4-flash",
  pro: "deepseek-v4-pro",
  custom: "deepseek-v4-flash",
};

export const MODEL_MAP_BY_PROVIDER: Record<ProviderId, Record<string, string>> = {
  deepseek: {
    flash: "deepseek-v4-flash",
    pro: "deepseek-v4-pro",
  },
  openrouter: {
    // OpenRouter uses provider/model naming; deepseek v4 via OpenRouter
    flash: "deepseek/deepseek-v4-flash",
    pro: "deepseek/deepseek-v4-pro",
  },
  fireworks: {
    // Fireworks inference API
    flash: "accounts/fireworks/models/deepseek-v4-flash",
    pro: "accounts/fireworks/models/deepseek-v4-pro",
  },
  custom: {
    flash: "deepseek-v4-flash",
    pro: "deepseek-v4-pro",
  },
};

// also accept legacy aliases
export const ALIAS_MAP: Record<string, ModelAlias> = {
  flash: "flash",
  "deepseek-v4-flash": "flash",
  "deepseek-flash": "flash",
  "deepseek/deepseek-v4-flash": "flash",
  "accounts/fireworks/models/deepseek-v4-flash": "flash",
  pro: "pro",
  "deepseek-v4-pro": "pro",
  "deepseek-pro": "pro",
  "deepseek/deepseek-v4-pro": "pro",
  "accounts/fireworks/models/deepseek-v4-pro": "pro",
  // legacy deepseek-chat/reasoner point to v4 variants
  "deepseek-chat": "flash",
  "deepseek-reasoner": "pro",
};

export interface ProviderMeta {
  id: ProviderId;
  label: string;
  description: string;
  baseUrl: string;
  models: Array<{ alias: ModelAlias; full: string; label: string; description: string }>;
}

export const PROVIDERS: Record<ProviderId, ProviderMeta> = {
  deepseek: {
    id: "deepseek",
    label: "DeepSeek",
    description: "Official DeepSeek API (V4 Flash & Pro) — https://api.deepseek.com",
    baseUrl: DEFAULT_BASE_URL,
    models: [
      { alias: "flash", full: MODEL_MAP_BY_PROVIDER.deepseek.flash, label: "Flash", description: "fast, cheap — best for iteration" },
      { alias: "pro", full: MODEL_MAP_BY_PROVIDER.deepseek.pro, label: "Pro", description: "1.6T MoE flagship — strongest reasoning" },
    ],
  },
  openrouter: {
    id: "openrouter",
    label: "OpenRouter",
    description: "OpenRouter — unified gateway (https://openrouter.ai) — routes to DeepSeek V4 + 300+ models",
    baseUrl: "https://openrouter.ai/api/v1",
    models: [
      { alias: "flash", full: MODEL_MAP_BY_PROVIDER.openrouter.flash, label: "Flash", description: "deepseek v4 flash via OpenRouter" },
      { alias: "pro", full: MODEL_MAP_BY_PROVIDER.openrouter.pro, label: "Pro", description: "deepseek v4 pro via OpenRouter" },
    ],
  },
  fireworks: {
    id: "fireworks",
    label: "Fireworks AI",
    description: "Fireworks AI (https://api.fireworks.ai) — fast inference for DeepSeek V4",
    baseUrl: "https://api.fireworks.ai/inference/v1",
    models: [
      { alias: "flash", full: MODEL_MAP_BY_PROVIDER.fireworks.flash, label: "Flash", description: "deepseek v4 flash via Fireworks" },
      { alias: "pro", full: MODEL_MAP_BY_PROVIDER.fireworks.pro, label: "Pro", description: "deepseek v4 pro via Fireworks" },
    ],
  },
  custom: {
    id: "custom",
    label: "Custom (OpenAI-compatible)",
    description: "Any OpenAI Chat Completions-compatible endpoint — you supply base URL + model",
    baseUrl: "",
    models: [],
  },
};

export const REASONING_EFFORTS: Array<{ id: ReasoningEffort; label: string; description: string }> = [
  { id: "none", label: "none", description: "no thinking — fastest" },
  { id: "low", label: "low", description: "quick reasoning" },
  { id: "medium", label: "medium", description: "balanced" },
  { id: "high", label: "high", description: "deep reasoning — slowest, strongest" },
  { id: "auto", label: "auto", description: "let the model decide (default)" },
];

export function resolveModel(input: string, provider: ProviderId = "deepseek"): { alias: ModelAlias; full: string } {
  const norm = input.trim().toLowerCase();
  const alias = ALIAS_MAP[norm];
  if (alias) {
    return { alias, full: MODEL_MAP_BY_PROVIDER[provider]?.[alias] ?? MODEL_MAP[alias] };
  }
  // Unknown full names are passed through unchanged (custom/router models).
  return { alias: "flash", full: input };
}

export function configDir(): string {
  return join(homedir(), ".big-whale");
}

export function configPath(): string {
  return join(configDir(), "config.json");
}

export function defaultConfig(): WhaleConfig {
  return {
    version: 1,
    provider: "deepseek",
    model: MODEL_MAP.flash,
    modelAlias: "flash",
    baseUrl: DEFAULT_BASE_URL,
    reasoningEffort: "auto",
    thinking: "auto",
    maxTurns: 50,
    approvalMode: "ask",
    onboarded: false,
  };
}

export function isOnboarded(cfg?: WhaleConfig): boolean {
  const c = cfg ?? loadConfig();
  // onboarded must be explicit, and core fields present
  return c.onboarded === true && !!c.provider && !!c.model && !!c.reasoningEffort;
}

export function loadConfig(): WhaleConfig {
  const p = configPath();
  if (!existsSync(p)) return defaultConfig();
  try {
    const raw = JSON.parse(readFileSync(p, "utf-8")) as Partial<WhaleConfig>;
    const merged: WhaleConfig = { ...defaultConfig(), ...raw } as WhaleConfig;
    // migrate legacy thinking -> reasoningEffort if needed
    if (!raw.reasoningEffort && raw.thinking !== undefined) {
      if (raw.thinking === true) merged.reasoningEffort = "medium";
      else if (raw.thinking === false) merged.reasoningEffort = "none";
      else merged.reasoningEffort = "auto";
    }
    // keep thinking in sync for backward compat
    if (merged.reasoningEffort === "none") merged.thinking = false;
    else if (merged.reasoningEffort === "auto") merged.thinking = "auto";
    else merged.thinking = true;
    // ensure provider/model/baseUrl coherence (custom keeps its own baseUrl)
    if (!merged.provider || !(merged.provider in PROVIDERS)) merged.provider = "deepseek";
    if (merged.provider !== "custom" && !merged.baseUrl && merged.provider in PROVIDERS) {
      merged.baseUrl = PROVIDERS[merged.provider].baseUrl;
    }
    // if provider is not custom, ensure baseUrl matches provider default unless user overrode via --base-url
    // (we keep whatever is saved; only fill when empty)
    return merged;
  } catch {
    return defaultConfig();
  }
}

export function saveConfig(cfg: WhaleConfig): void {
  mkdirSync(configDir(), { recursive: true });
  writeFileSync(configPath(), JSON.stringify(cfg, null, 2) + "\n", "utf-8");
}

export const PROVIDER_API_KEY_ENVS: Record<ProviderId, string[]> = {
  deepseek: ["DEEPSEEK_API_KEY", "DEEPSEEK_APIKEY"],
  openrouter: ["OPENROUTER_API_KEY"],
  fireworks: ["FIREWORKS_API_KEY", "FIREWORKS_AI_API_KEY", "FIREWORKS_KEY"],
  custom: ["CUSTOM_API_KEY", "OPENAI_API_KEY", "API_KEY"],
};

export function getApiKeyForProvider(provider: ProviderId): string | undefined {
  const envs = PROVIDER_API_KEY_ENVS[provider] ?? [];
  for (const k of [...envs, "OPENAI_API_KEY", "API_KEY"]) {
    const v = process.env[k];
    if (v) return v;
  }
  // fallback: any deepseek key still works for custom if user only has one
  if (process.env.DEEPSEEK_API_KEY) return process.env.DEEPSEEK_API_KEY;
  return undefined;
}

export function getApiKey(opts?: { apiKey?: string; baseUrl?: string; provider?: ProviderId }): string | undefined {
  if (opts?.apiKey) return opts.apiKey;
  if (opts?.provider) {
    const v = getApiKeyForProvider(opts.provider);
    if (v) return v;
  }
  // try all providers in priority order, plus generic
  for (const p of ["deepseek", "openrouter", "fireworks", "custom"] as ProviderId[]) {
    const v = getApiKeyForProvider(p);
    if (v) return v;
  }
  return undefined;
}

export function getApiKeyEnvHint(provider: ProviderId): string {
  return (PROVIDER_API_KEY_ENVS[provider] ?? ["API_KEY"]).join(" or ");
}

export function effectiveThinking(cfg: WhaleConfig, override?: boolean): boolean {
  if (typeof override === "boolean") return override;
  if (typeof cfg.thinking === "boolean") return cfg.thinking;
  // auto
  return cfg.modelAlias === "pro";
}

export function effectiveReasoningEffort(cfg: WhaleConfig, override?: string): ReasoningEffort {
  if (override && REASONING_EFFORTS.some((r) => r.id === override)) return override as ReasoningEffort;
  if (cfg.reasoningEffort) return cfg.reasoningEffort;
  // fallback from legacy thinking
  if (cfg.thinking === false) return "none";
  if (cfg.thinking === true) return "medium";
  return "auto";
}
