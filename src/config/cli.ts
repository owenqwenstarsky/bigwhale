import { loadConfig, saveConfig, configPath } from "./index.js";

export async function handleConfig(action: string, key?: string, value?: string) {
  const cfg = loadConfig();
  switch (action) {
    case "list":
    case "show":
      console.log(JSON.stringify(cfg, null, 2));
      break;
    case "get":
      if (!key) {
        console.error("Usage: whale config get <key>");
        process.exit(1);
      }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      console.log((cfg as any)[key] ?? "");
      break;
    case "set":
      if (!key || value === undefined) {
        console.error("Usage: whale config set <key> <value>");
        process.exit(1);
      }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (cfg as any)[key] = parseValue(value);
      saveConfig(cfg);
      console.log(`Set ${key} = ${value}`);
      break;
    case "path":
      console.log(configPath());
      break;
    default:
      console.error(`Unknown config action: ${action} (expected get|set|list|path)`);
      process.exit(1);
  }
}

function parseValue(v: string): unknown {
  if (v === "true") return true;
  if (v === "false") return false;
  if (/^\d+$/.test(v)) return Number(v);
  try {
    return JSON.parse(v);
  } catch {
    return v;
  }
}
