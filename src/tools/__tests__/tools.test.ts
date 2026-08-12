import { describe, it, expect } from "vitest";
import { ToolRegistry } from "../registry.js";
import { makeReadTool, makeWriteTool, makeEditTool, makeTodoTool } from "../definitions.js";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

describe("tools", () => {
  it("read/write/edit roundtrip", async () => {
    const dir = mkdtempSync(join(tmpdir(), "whale-test-"));
    const p = join(dir, "a.txt");
    const write = makeWriteTool();
    const read = makeReadTool();
    const edit = makeEditTool();

    expect((await write.execute({ path: p, content: "hello world" })).ok).toBe(true);
    const r1 = await read.execute({ path: p });
    expect(r1.output).toBe("hello world");

    const e1 = await edit.execute({ path: p, find: "world", replace: "whale" });
    expect(e1.ok).toBe(true);
    const r2 = await read.execute({ path: p });
    expect(r2.output).toBe("hello whale");

    // edit with non-unique find fails
    await write.execute({ path: p, content: "a a a" });
    const e2 = await edit.execute({ path: p, find: "a", replace: "b" });
    expect(e2.ok).toBe(false);

    rmSync(dir, { recursive: true, force: true });
  });

  it("todo formats", async () => {
    const todo = makeTodoTool();
    const r = await todo.execute({ todos: [{ text: "do thing", status: "in_progress" }] });
    expect(r.output).toContain("do thing");
  });

  it("registry dispatch validates", async () => {
    const reg = new ToolRegistry();
    reg.register(makeReadTool());
    const bad = await reg.dispatch("read", "not-json");
    expect(bad.ok).toBe(false);
    const unknown = await reg.dispatch("nope", "{}");
    expect(unknown.ok).toBe(false);
  });
});
