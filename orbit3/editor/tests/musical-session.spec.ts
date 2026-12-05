import { expect, test } from "@playwright/test";
import { MusicalSession, type SessionCommand } from "../src/musical-session";

test("session client serializes commands and preserves structured core errors", async () => {
  const calls: SessionCommand[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const session = new MusicalSession(async request => {
    const command = JSON.parse(request) as SessionCommand;
    calls.push(command);
    if (command.command === "catalog") {
      await gate;
      return JSON.stringify({ status: "catalog", nodes: [] });
    }
    if (command.command === "apply") {
      return JSON.stringify({ status: "error", error: { code: "invalid_graph" } });
    }
    return JSON.stringify({ status: "snapshot", patch: { schema_version: 1, nodes: [], connections: [] } });
  });
  const catalog = session.execute({ command: "catalog" });
  const edit = session.execute({ command: "apply", edits: [{ op: "add_node", id: "osc", kind: "oscillator" }] });
  const snapshot = session.execute({ command: "snapshot" });
  await Promise.resolve();
  expect(calls.map(call => call.command)).toEqual(["catalog"]);
  release();
  expect(await catalog).toEqual({ status: "catalog", nodes: [] });
  expect(await edit).toEqual({ status: "error", error: { code: "invalid_graph" } });
  expect(await snapshot).toEqual({ status: "snapshot", patch: { schema_version: 1, nodes: [], connections: [] } });
  expect(calls.map(call => call.command)).toEqual(["catalog", "apply", "snapshot"]);
});

test("protocol failures reject without automatically retrying an edit", async () => {
  let calls = 0;
  const session = new MusicalSession(async () => {
    calls++;
    return calls === 1 ? '{"status":"snapshot","patch":{}}' : '{"status":"applied","changed":false}';
  });
  await expect(session.execute({ command: "undo" })).rejects.toThrow("Unexpected session reply");
  expect(calls).toBe(1);
  expect(await session.execute({ command: "redo" })).toEqual({ status: "applied", changed: false });
  expect(calls).toBe(2);
});
