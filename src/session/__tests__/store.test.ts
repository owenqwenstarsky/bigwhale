import { describe, expect, it } from "vitest";
import { loadSession } from "../store.js";

describe("session storage", () => {
  it("rejects unsafe session ids without reading outside the sessions directory", () => {
    expect(loadSession("../../package.json")).toEqual([]);
    expect(loadSession("not-a-session-id")).toEqual([]);
  });
});
