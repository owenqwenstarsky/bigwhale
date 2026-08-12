import { mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import type { ChatMessage } from "../provider/types.js";

export interface SessionMeta {
  id: string;
  createdAt: string;
  updatedAt: string;
  provider: string;
  model: string;
  turns: number;
}

function sessionsDir(): string {
  return join(homedir(), ".big-whale", "sessions");
}
function isValidSessionId(id: string): boolean {
  // IDs are generated locally; reject path separators and arbitrary names when
  // accepting --resume/session commands so they cannot escape ~/.big-whale.
  return /^\d{8}-\d{6}-[a-z0-9]{5}$/.test(id);
}

function sessionDir(id: string): string {
  return join(sessionsDir(), id);
}
function sessionFile(id: string): string {
  return join(sessionDir(id), "session.jsonl");
}
function metaFile(id: string): string {
  return join(sessionDir(id), "meta.json");
}

export function newSessionId(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}-${Math.random().toString(36).slice(2, 7)}`;
}

export function createSession(provider: string, model: string): string {
  const id = newSessionId();
  mkdirSync(sessionDir(id), { recursive: true });
  const meta: SessionMeta = {
    id,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    provider,
    model,
    turns: 0,
  };
  writeFileSync(metaFile(id), JSON.stringify(meta, null, 2));
  writeFileSync(sessionFile(id), "");
  return id;
}

export function appendMessage(sessionId: string, msg: ChatMessage & { _ts?: string }) {
  if (!isValidSessionId(sessionId)) throw new Error("Invalid session id");
  const line = JSON.stringify({ ...msg, _ts: new Date().toISOString() });
  const f = sessionFile(sessionId);
  // append
  const fd = existsSync(f) ? readFileSync(f, "utf-8") : "";
  writeFileSync(f, fd + line + "\n");
  // bump meta
  try {
    const meta = JSON.parse(readFileSync(metaFile(sessionId), "utf-8")) as SessionMeta;
    meta.updatedAt = new Date().toISOString();
    meta.turns += 1;
    writeFileSync(metaFile(sessionId), JSON.stringify(meta, null, 2));
  } catch {}
}

export function loadSession(sessionId: string): ChatMessage[] {
  if (!isValidSessionId(sessionId)) return [];
  const f = sessionFile(sessionId);
  if (!existsSync(f)) return [];
  const lines = readFileSync(f, "utf-8").split("\n").filter(Boolean);
  const messages: ChatMessage[] = [];
  for (const line of lines) {
    try {
      const obj = JSON.parse(line) as ChatMessage & { _ts?: string };
      delete (obj as unknown as Record<string, unknown>)._ts;
      messages.push(obj as ChatMessage);
    } catch {
      // Keep a partially corrupted session usable; the next turn can still be
      // appended and the malformed record is ignored.
    }
  }
  return messages;
}

export function listSessions(): SessionMeta[] {
  const dir = sessionsDir();
  if (!existsSync(dir)) return [];
  const ids = readdirSync(dir).filter((d) => statSync(join(dir, d)).isDirectory());
  const metas: SessionMeta[] = [];
  for (const id of ids) {
    try {
      const m = JSON.parse(readFileSync(metaFile(id), "utf-8")) as SessionMeta;
      metas.push(m);
    } catch {}
  }
  return metas.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function getLastSessionId(): string | null {
  const all = listSessions();
  return all[0]?.id ?? null;
}
