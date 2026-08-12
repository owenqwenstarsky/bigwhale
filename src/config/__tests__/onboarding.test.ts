import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

describe("onboarding", () => {
  let home: string;
  let origHome: string | undefined;

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "whale-onboard-test-"));
    origHome = process.env.HOME;
    process.env.HOME = home;
  });

  afterEach(() => {
    process.env.HOME = origHome;
    try {
      rmSync(home, { recursive: true, force: true });
    } catch {}
  });

  it("needs onboarding when no config exists", async () => {
    const { needsOnboarding } = await import("../onboarding.js");
    expect(needsOnboarding()).toBe(true);
  });

  it("non-interactive runOnboarding persists defaults as onboarded", async () => {
    const { runOnboarding, needsOnboarding } = await import("../onboarding.js");
    const { configPath } = await import("../index.js");
    expect(needsOnboarding()).toBe(true);
    const cfg = await runOnboarding({ force: true, interactive: false });
    expect(cfg.onboarded).toBe(true);
    expect(cfg.provider).toBe("deepseek");
    expect(cfg.model).toBe("deepseek-v4-flash");
    expect(cfg.reasoningEffort).toBe("auto");
    expect(existsSync(configPath())).toBe(true);
    const raw = JSON.parse(readFileSync(configPath(), "utf-8"));
    expect(raw.onboarded).toBe(true);
    expect(needsOnboarding()).toBe(false);
  });

  it("loadConfig respects persisted reasoningEffort and isOnboarded", async () => {
    const { runOnboarding } = await import("../onboarding.js");
    await runOnboarding({ force: true, interactive: false });
    // mutate to high
    const { loadConfig, saveConfig, isOnboarded, effectiveReasoningEffort } = await import("../index.js");
    const cfg = loadConfig();
    cfg.reasoningEffort = "high";
    cfg.modelAlias = "pro";
    cfg.model = "deepseek-v4-pro";
    saveConfig(cfg);
    const reloaded = loadConfig();
    expect(reloaded.reasoningEffort).toBe("high");
    expect(isOnboarded(reloaded)).toBe(true);
    expect(effectiveReasoningEffort(reloaded)).toBe("high");
  });

  it("ensureOnboardedIfNeeded skips for --help and config", async () => {
    const { ensureOnboardedIfNeeded, needsOnboarding } = await import("../onboarding.js");
    expect(needsOnboarding()).toBe(true);
    await ensureOnboardedIfNeeded(["--help"]);
    expect(needsOnboarding()).toBe(true); // still not onboarded
    await ensureOnboardedIfNeeded(["config", "list"]);
    expect(needsOnboarding()).toBe(true);
    await ensureOnboardedIfNeeded(["init"]);
    expect(needsOnboarding()).toBe(true);
  });

  it("ensureOnboardedIfNeeded auto-onboards non-interactively for prompt", async () => {
    const { ensureOnboardedIfNeeded, needsOnboarding } = await import("../onboarding.js");
    expect(needsOnboarding()).toBe(true);
    // non-TTY in vitest -> will take non-interactive path
    await ensureOnboardedIfNeeded(["hello world"]);
    expect(needsOnboarding()).toBe(false);
  });

  it("effectiveReasoningEffort override works", async () => {
    const { effectiveReasoningEffort, defaultConfig } = await import("../index.js");
    const cfg = { ...defaultConfig(), reasoningEffort: "auto" as const };
    expect(effectiveReasoningEffort(cfg, "high")).toBe("high");
    expect(effectiveReasoningEffort(cfg, "invalid" as string)).toBe("auto");
    expect(effectiveReasoningEffort({ ...cfg, reasoningEffort: "low" as const })).toBe("low");
  });
});
