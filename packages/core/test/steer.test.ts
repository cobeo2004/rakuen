import { describe, expect, it } from "vitest";
import { terminalMode } from "../src/steer.ts";

describe("terminalMode", () => {
  it("lets owners and admins steer any tree", () => {
    expect(terminalMode({ role: "owner", userId: "simon" })).toBe("read-write");
    expect(terminalMode({ role: "admin", userId: "ada", startedBy: "mai" })).toBe("read-write");
  });

  it("lets a member steer only a tree they started", () => {
    expect(terminalMode({ role: "member", userId: "mai", startedBy: "mai" })).toBe("read-write");
    expect(terminalMode({ role: "member", userId: "mai", startedBy: "simon" })).toBe("read-only");
  });

  it("keeps viewers read-only", () => {
    expect(terminalMode({ role: "viewer", userId: "guest", startedBy: "guest" })).toBe("read-only");
  });
});
