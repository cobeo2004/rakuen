import { describe, expect, it } from "vitest";
import { fixtureSequence } from "../src/index.ts";
import { collect, GenericCliAdapter, request, workspace } from "./support.ts";

const start = (session: string) => JSON.stringify({ type: "start", session });
const done = JSON.stringify({ type: "done", ok: true });

describe("fixtureSequence", () => {
  it("replays one step per spawn, in order", async () => {
    const spawner = fixtureSequence([
      { source: { lines: [start("first"), done] } },
      { source: { lines: [start("second"), done] }, options: { exitCode: 3 } },
    ]);
    const adapter = new GenericCliAdapter({ spawner, hostEnv: {} });
    const first = await collect(adapter.startTurn(workspace(), request()));
    const second = await collect(adapter.startTurn(workspace(), request({ sessionId: "first" })));
    expect(first.at(-1)).toMatchObject({ type: "turn.completed", payload: { sessionId: "first" } });
    expect(second.at(-1)).toMatchObject({ type: "turn.failed", payload: { exitCode: 3 } });
    expect(spawner.calls.map((call) => call.cmd)).toEqual(["generic-cli", "generic-cli"]);
    expect(spawner.children).toHaveLength(2);
  });

  it("fails a spawn past the last step as a spawn failure", async () => {
    const adapter = new GenericCliAdapter({ spawner: fixtureSequence([]), hostEnv: {} });
    const events = await collect(adapter.startTurn(workspace(), request()));
    expect(events.at(-1)?.payload).toMatchObject({
      reason: "spawn",
      detail: "fixture sequence has 0 step(s); spawn 1 has none",
    });
  });
});
