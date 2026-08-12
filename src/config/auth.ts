import { getApiKey, getApiKeyEnvHint, loadConfig } from "./index.js";

export async function handleAuth(opts: { check?: boolean }) {
  const cfg = loadConfig();
  const key = getApiKey({ provider: cfg.provider });
  if (!key) {
    const hint = getApiKeyEnvHint(cfg.provider);
    console.error(`No API key found for provider "${cfg.provider}". Set ${hint} or pass --api-key.`);
    if (cfg.provider === "deepseek") console.error("Get a key at https://platform.deepseek.com/api_keys");
    if (cfg.provider === "openrouter") console.error("Get a key at https://openrouter.ai/keys");
    if (cfg.provider === "fireworks") console.error("Get a key at https://app.fireworks.ai/api-keys");
    process.exit(1);
  }
  if (opts.check) {
    // verify with GET /v1/models
    const baseUrl = cfg.baseUrl.replace(/\/$/, "");
    try {
      const res = await fetch(`${baseUrl}/v1/models`, {
        headers: { Authorization: `Bearer ${key}` },
      });
      if (!res.ok) {
        const txt = await res.text();
        console.error(`Auth check failed: ${res.status} ${txt.slice(0, 500)}`);
        process.exit(1);
      }
      const data = (await res.json()) as { data?: unknown[] };
      console.log("Auth OK. Models available:", (data.data ?? []).length || "unknown");
    } catch (e) {
      console.error("Auth check error:", e instanceof Error ? e.message : String(e));
      process.exit(1);
    }
  } else {
    console.log("API key is set (redacted). Run: whale auth --check to verify.");
  }
}
