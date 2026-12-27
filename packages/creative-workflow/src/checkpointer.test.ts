import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { EcomRepository, openDatabase } from "@ecomgen/core";
import { SqliteCreativeCheckpointSaver } from "./checkpointer.js";

const tempDirs: string[] = [];
const openDbs: Array<{ close(): void }> = [];

afterEach(() => {
  while (openDbs.length > 0) {
    try { openDbs.pop()!.close(); } catch { /* ignore */ }
  }
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe("P3 SqliteCreativeCheckpointSaver", () => {
  it("persists LangGraph checkpoints in SQLite creative_checkpoints and restores state after database reopen", async () => {
    const dir = mkdtempSync(join(tmpdir(), "framepilot-ckpt-"));
    tempDirs.push(dir);
    const dbPath = join(dir, "ecomgen.sqlite");

    const State = Annotation.Root({
      stepLog: Annotation<string[]>({ reducer: (a, b) => [...a, ...b], default: () => [] }),
      value: Annotation<number>({ reducer: (_a, b) => b, default: () => 0 }),
    });

    const buildGraph = (saver: SqliteCreativeCheckpointSaver) =>
      new StateGraph(State)
        .addNode("stepA", async (s) => ({ stepLog: ["A"], value: s.value + 10 }))
        .addNode("stepB", async (s) => ({ stepLog: ["B"], value: s.value + 5 }))
        .addEdge(START, "stepA")
        .addEdge("stepA", "stepB")
        .addEdge("stepB", END)
        .compile({ checkpointer: saver });

    const db1 = openDatabase(dbPath);
    openDbs.push(db1);
    const repo1 = new EcomRepository(db1);
    const saver1 = new SqliteCreativeCheckpointSaver(repo1);
    const graph1 = buildGraph(saver1);

    const threadId = "creative:test-thread-1";
    const result = await graph1.invoke({ value: 1 }, { configurable: { thread_id: threadId } });
    expect(result.value).toBe(16);
    expect(result.stepLog).toEqual(["A", "B"]);
    db1.close();

    // Reopen SQLite and verify saved checkpoint tuple restores full state
    const db2 = openDatabase(dbPath);
    openDbs.push(db2);
    const repo2 = new EcomRepository(db2);
    const saver2 = new SqliteCreativeCheckpointSaver(repo2);
    const graph2 = buildGraph(saver2);
    const snapshot = await graph2.getState({ configurable: { thread_id: threadId } });
    expect(snapshot.values.value).toBe(16);
    expect(snapshot.values.stepLog).toEqual(["A", "B"]);
    expect(repo2.listCheckpoints(threadId).length).toBeGreaterThan(0);
  });
});
