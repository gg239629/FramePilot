import { randomUUID } from "node:crypto";
import type {
  ContextBudgetAudit,
  CreativeBudgetEntry,
  CreativeBudgetSummary,
  CreativeEnqueueState,
  CreativeReview,
  CreativeRun,
  CreativeRunStatus,
  CreativeSnapshot,
  CreativeSnapshotShot,
  CreativeStep,
  CreativeStepName,
  CreativeStepStatus,
  ShotChangeKind,
} from "@ecomgen/contracts";
import type { SqliteDatabase } from "../database.js";
import { type Row, json, now, parse } from "./internal.js";

export const DEFAULT_NODE_KEY = "__graph__";
export const DEFAULT_SHOT_KEY = "__run__";

export interface CreativeRunSnapshotRecord {
  id: string;
  runId: string;
  revision: number;
  snapshot: CreativeSnapshot;
  createdAt: string;
}

export interface CreativeCheckpointRecord {
  threadId: string;
  checkpointNs: string;
  checkpointId: string;
  parentCheckpointId: string | null;
  type: string | null;
  checkpoint: Record<string, unknown>;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface CreativeCheckpointWriteRecord {
  threadId: string;
  checkpointNs: string;
  checkpointId: string;
  taskId: string;
  idx: number;
  channel: string;
  type: string | null;
  value: unknown;
}

export interface BranchHistoryRecord {
  id: string;
  projectId: string;
  versionId: string;
  branchId: string;
  runId: string | null;
  kind: "USER_INSTRUCTION" | "SCRIPT_DRAFT" | "SHOT_EDIT" | "REVIEW_SUMMARY" | "EVIDENCE_SNAPSHOT";
  shotId: string | null;
  sourceVersion: number;
  content: Record<string, unknown>;
  createdAt: string;
}

export type IdempotentActionResult<T> =
  | { kind: "missing" }
  | { kind: "conflict"; currentRevision: number }
  | { kind: "replayed"; response: T }
  | { kind: "applied"; response: T };

export type PatchShotResult =
  | { kind: "missing" }
  | { kind: "shot_missing" }
  | { kind: "locked" }
  | { kind: "conflict"; currentRevision: number }
  | { kind: "updated"; run: CreativeRun; shot: CreativeSnapshotShot };

export class CreativeRunRepository {
  public constructor(private readonly db: SqliteDatabase) { }

  public createCreativeRun(input: {
    id?: string;
    projectId: string;
    versionId: string;
    branchId: string;
    snapshot: CreativeSnapshot;
    status?: CreativeRunStatus;
    pauseReason?: string | null;
    pendingAction?: Record<string, unknown> | null;
    state?: Record<string, unknown>;
    requestFingerprint?: string | null;
  }): CreativeRun {
    const id = input.id ?? randomUUID();
    const threadId = `creative:${id}`;
    const timestamp = now();
    const status: CreativeRunStatus = input.status ?? "QUEUED";
    const initialState: Record<string, unknown> = {
      runId: id,
      projectId: input.projectId,
      versionId: input.versionId,
      branchId: input.branchId,
      snapshotRevision: 1,
      evidenceIds: [],
      staleArtifacts: [],
      ...input.state,
    };
    const write = this.db.transaction(() => {
      this.db.prepare(`INSERT INTO creative_runs (
        id,project_id,version_id,branch_id,thread_id,snapshot_revision,snapshot_json,state_json,
        status,pause_reason,pending_action_json,budget_cap_cents,budget_currency,budget_pricing_known,
        request_fingerprint,created_at,updated_at
      ) VALUES (
        @id,@projectId,@versionId,@branchId,@threadId,1,@snapshotJson,@stateJson,
        @status,@pauseReason,@pendingActionJson,@budgetCapCents,@budgetCurrency,0,
        @requestFingerprint,@createdAt,@updatedAt
      )`).run({
        id,
        projectId: input.projectId,
        versionId: input.versionId,
        branchId: input.branchId,
        threadId,
        snapshotJson: json(input.snapshot),
        stateJson: json(initialState),
        status,
        pauseReason: input.pauseReason ?? null,
        pendingActionJson: input.pendingAction ? json(input.pendingAction) : null,
        budgetCapCents: input.snapshot.budget.capCents,
        budgetCurrency: input.snapshot.budget.currency,
        requestFingerprint: input.requestFingerprint ?? null,
        createdAt: timestamp,
        updatedAt: timestamp,
      });
      this.db.prepare(`INSERT INTO creative_run_snapshots (id,run_id,revision,snapshot_json,created_at)
        VALUES (@id,@runId,1,@snapshotJson,@createdAt)`).run({
        id: randomUUID(),
        runId: id,
        snapshotJson: json(input.snapshot),
        createdAt: timestamp,
      });
    });
    write();
    return this.getCreativeRun(id)!;
  }

  public getCreativeRun(id: string): CreativeRun | undefined {
    const row = this.db.prepare("SELECT * FROM creative_runs WHERE id=?").get(id) as Row | undefined;
    return row ? this.hydrateRun(row) : undefined;
  }

  public getCreativeRunByThreadId(threadId: string): CreativeRun | undefined {
    const row = this.db.prepare("SELECT * FROM creative_runs WHERE thread_id=?").get(threadId) as Row | undefined;
    return row ? this.hydrateRun(row) : undefined;
  }

  public listCreativeRuns(projectId: string, filters?: { versionId?: string; branchId?: string }): CreativeRun[] {
    const clauses = ["project_id=?"];
    const params: unknown[] = [projectId];
    if (filters?.versionId) { clauses.push("version_id=?"); params.push(filters.versionId); }
    if (filters?.branchId) { clauses.push("branch_id=?"); params.push(filters.branchId); }
    const rows = this.db.prepare(`SELECT * FROM creative_runs WHERE ${clauses.join(" AND ")} ORDER BY created_at DESC, id DESC`).all(...params) as Row[];
    return rows.map((row) => this.hydrateRun(row));
  }

  public listActiveCreativeRuns(): CreativeRun[] {
    const rows = this.db.prepare("SELECT * FROM creative_runs WHERE status IN ('QUEUED','RUNNING') ORDER BY updated_at ASC").all() as Row[];
    return rows.map((row) => this.hydrateRun(row));
  }

  public findReusableCreativeRun(projectId: string, fingerprint: string): CreativeRun | undefined {
    const row = this.db.prepare(
      "SELECT * FROM creative_runs WHERE project_id=? AND request_fingerprint=? AND status NOT IN ('FAILED','CANCELLED') ORDER BY created_at DESC LIMIT 1",
    ).get(projectId, fingerprint) as Row | undefined;
    return row ? this.hydrateRun(row) : undefined;
  }

  public listCreativeRunSnapshots(runId: string): CreativeRunSnapshotRecord[] {
    const rows = this.db.prepare("SELECT * FROM creative_run_snapshots WHERE run_id=? ORDER BY revision ASC").all(runId) as Row[];
    return rows.map((row) => ({
      id: String(row.id),
      runId: String(row.run_id),
      revision: Number(row.revision),
      snapshot: parse<CreativeSnapshot>(row.snapshot_json),
      createdAt: String(row.created_at),
    }));
  }

  public updateCreativeRun(
    id: string,
    patch: {
      status?: CreativeRunStatus;
      pauseReason?: string | null;
      pendingAction?: Record<string, unknown> | null;
      snapshot?: CreativeSnapshot;
      state?: Record<string, unknown>;
      budgetCapCents?: number | null;
      budgetCurrency?: string;
      budgetPricingKnown?: boolean;
      bumpRevision?: boolean;
    },
  ): CreativeRun | undefined {
    const existingRow = this.db.prepare("SELECT * FROM creative_runs WHERE id=?").get(id) as Row | undefined;
    if (!existingRow) return undefined;
    const currentSnapshot = parse<CreativeSnapshot>(existingRow.snapshot_json);
    const currentState = parse<Record<string, unknown>>(existingRow.state_json);
    const nextRevision = patch.bumpRevision || patch.snapshot ? Number(existingRow.snapshot_revision) + 1 : Number(existingRow.snapshot_revision);
    const nextSnapshot = patch.snapshot ?? currentSnapshot;
    const nextState = patch.state ? { ...currentState, ...patch.state, snapshotRevision: nextRevision } : { ...currentState, snapshotRevision: nextRevision };
    const nextStatus = patch.status ?? (existingRow.status as CreativeRunStatus);
    const nextPauseReason = patch.pauseReason !== undefined ? patch.pauseReason : (existingRow.pause_reason == null ? null : String(existingRow.pause_reason));
    const nextPendingAction = patch.pendingAction !== undefined
      ? patch.pendingAction
      : (existingRow.pending_action_json ? parse<Record<string, unknown>>(existingRow.pending_action_json) : null);
    const nextCapCents = patch.budgetCapCents !== undefined
      ? patch.budgetCapCents
      : (existingRow.budget_cap_cents == null ? null : Number(existingRow.budget_cap_cents));
    const nextCurrency = patch.budgetCurrency ?? String(existingRow.budget_currency ?? "CNY");
    const nextPricingKnown = patch.budgetPricingKnown !== undefined ? (patch.budgetPricingKnown ? 1 : 0) : Number(existingRow.budget_pricing_known ?? 0);
    const timestamp = now();

    const write = this.db.transaction(() => {
      this.db.prepare(`UPDATE creative_runs SET
        snapshot_revision=@revision,snapshot_json=@snapshotJson,state_json=@stateJson,
        status=@status,pause_reason=@pauseReason,pending_action_json=@pendingActionJson,
        budget_cap_cents=@budgetCapCents,budget_currency=@budgetCurrency,budget_pricing_known=@budgetPricingKnown,
        updated_at=@updatedAt WHERE id=@id`).run({
        id,
        revision: nextRevision,
        snapshotJson: json(nextSnapshot),
        stateJson: json(nextState),
        status: nextStatus,
        pauseReason: nextPauseReason,
        pendingActionJson: nextPendingAction ? json(nextPendingAction) : null,
        budgetCapCents: nextCapCents,
        budgetCurrency: nextCurrency,
        budgetPricingKnown: nextPricingKnown,
        updatedAt: timestamp,
      });
      if (nextRevision !== Number(existingRow.snapshot_revision)) {
        this.db.prepare("INSERT OR IGNORE INTO creative_run_snapshots (id,run_id,revision,snapshot_json,created_at) VALUES (?,?,?,?,?)")
          .run(randomUUID(), id, nextRevision, json(nextSnapshot), timestamp);
      }
    });
    write();
    return this.getCreativeRun(id);
  }

  /**
   * 在同一事务内校验预期版本 + 幂等键：
   * - 同 runId + operation + idempotencyKey 重放直接返回已缓存响应；
   * - 不同键且版本不匹配返回 conflict（409），防止两个浏览器并发确认触发两次执行。
   */
  public recordIdempotentAction<T>(input: {
    runId: string;
    operation: string;
    idempotencyKey: string;
    expectedRevision: number;
    apply: (current: CreativeRun) => T;
  }): IdempotentActionResult<T> {
    const execute = this.db.transaction((): IdempotentActionResult<T> => {
      const cached = this.db.prepare(
        "SELECT response_json FROM creative_idempotency_keys WHERE run_id=? AND operation=? AND idempotency_key=?",
      ).get(input.runId, input.operation, input.idempotencyKey) as Row | undefined;
      if (cached) {
        return { kind: "replayed", response: parse<T>(cached.response_json) };
      }
      const current = this.getCreativeRun(input.runId);
      if (!current) return { kind: "missing" };
      if (current.snapshotRevision !== input.expectedRevision) {
        return { kind: "conflict", currentRevision: current.snapshotRevision };
      }
      const response = input.apply(current);
      this.db.prepare(
        "INSERT INTO creative_idempotency_keys (run_id,operation,idempotency_key,expected_revision,response_json,created_at) VALUES (?,?,?,?,?,?)",
      ).run(input.runId, input.operation, input.idempotencyKey, input.expectedRevision, json(response), now());
      return { kind: "applied", response };
    });
    return execute();
  }

  /**
   * 逻辑步骤按唯一键 (runId, nodeId, shotId, revision, step, attempt) 幂等创建或复用；
   * 底层 jobId 一旦写入就持久化并在恢复/重放时沿用，避免重复派发外部任务。
   */
  public findCreativeStepByKey(key: {
    runId: string;
    nodeId?: string | null;
    shotId?: string | null;
    revision: number;
    step: CreativeStepName;
    attempt: number;
  }): CreativeStep | undefined {
    const row = this.db.prepare(
      "SELECT * FROM creative_steps WHERE run_id=? AND node_id=? AND shot_id=? AND revision=? AND step=? AND attempt=?",
    ).get(key.runId, key.nodeId || DEFAULT_NODE_KEY, key.shotId || DEFAULT_SHOT_KEY, key.revision, key.step, key.attempt) as Row | undefined;
    return row ? mapCreativeStep(row) : undefined;
  }

  public createOrGetCreativeStep(input: {
    runId: string;
    nodeId?: string | null;
    shotId?: string | null;
    revision: number;
    step: CreativeStepName;
    attempt?: number;
    status?: CreativeStepStatus;
    jobId?: string | null;
    enqueueState?: CreativeEnqueueState;
    idempotencyKey?: string | null;
    inputSummary?: Record<string, unknown> | null;
    output?: Record<string, unknown> | null;
  }): { step: CreativeStep; created: boolean } {
    const nodeId = input.nodeId || DEFAULT_NODE_KEY;
    const shotId = input.shotId || DEFAULT_SHOT_KEY;
    const attempt = input.attempt ?? 1;
    const existing = this.findCreativeStepByKey({ runId: input.runId, nodeId, shotId, revision: input.revision, step: input.step, attempt });
    if (existing) return { step: existing, created: false };

    const record: CreativeStep = {
      id: randomUUID(),
      runId: input.runId,
      nodeId,
      shotId,
      revision: input.revision,
      step: input.step,
      attempt,
      status: input.status ?? "PENDING",
      jobId: input.jobId ?? null,
      enqueueState: input.enqueueState ?? "NOT_NEEDED",
      inputSummary: input.inputSummary ?? null,
      output: input.output ?? null,
      error: null,
      createdAt: now(),
      updatedAt: now(),
    };
    this.db.prepare(`INSERT INTO creative_steps (
      id,run_id,node_id,shot_id,revision,step,attempt,status,job_id,enqueue_state,idempotency_key,
      input_summary_json,output_json,error_json,created_at,updated_at
    ) VALUES (
      @id,@runId,@nodeId,@shotId,@revision,@step,@attempt,@status,@jobId,@enqueueState,@idempotencyKey,
      @inputSummary,@output,@error,@createdAt,@updatedAt
    )`).run({
      ...record,
      idempotencyKey: input.idempotencyKey ?? null,
      inputSummary: record.inputSummary ? json(record.inputSummary) : null,
      output: record.output ? json(record.output) : null,
      error: null,
    });
    return { step: record, created: true };
  }

  public getCreativeStep(id: string): CreativeStep | undefined {
    const row = this.db.prepare("SELECT * FROM creative_steps WHERE id=?").get(id) as Row | undefined;
    return row ? mapCreativeStep(row) : undefined;
  }

  public getCreativeStepByJobId(jobId: string): CreativeStep | undefined {
    const row = this.db.prepare("SELECT * FROM creative_steps WHERE job_id=? ORDER BY created_at DESC LIMIT 1").get(jobId) as Row | undefined;
    return row ? mapCreativeStep(row) : undefined;
  }

  public listCreativeSteps(runId: string): CreativeStep[] {
    const rows = this.db.prepare("SELECT * FROM creative_steps WHERE run_id=? ORDER BY created_at ASC, rowid ASC").all(runId) as Row[];
    return rows.map(mapCreativeStep);
  }

  public listPendingCreativeStepEnqueues(): CreativeStep[] {
    const rows = this.db.prepare(
      "SELECT * FROM creative_steps WHERE enqueue_state='PENDING_ENQUEUE' AND job_id IS NOT NULL AND status NOT IN ('CANCELLED','FAILED','SUCCEEDED') ORDER BY created_at ASC",
    ).all() as Row[];
    return rows.map(mapCreativeStep);
  }

  public listWaitingCreativeSteps(): CreativeStep[] {
    const rows = this.db.prepare(
      "SELECT * FROM creative_steps WHERE status IN ('QUEUED','WAITING_JOB','RUNNING') AND job_id IS NOT NULL ORDER BY created_at ASC",
    ).all() as Row[];
    return rows.map(mapCreativeStep);
  }

  public updateCreativeStep(
    id: string,
    patch: Partial<Pick<CreativeStep, "status" | "jobId" | "enqueueState" | "inputSummary" | "output" | "error">>,
  ): CreativeStep | undefined {
    const current = this.getCreativeStep(id);
    if (!current) return undefined;
    const next: CreativeStep = { ...current, ...patch, updatedAt: now() };
    this.db.prepare(`UPDATE creative_steps SET
      status=@status,job_id=@jobId,enqueue_state=@enqueueState,input_summary_json=@inputSummary,
      output_json=@output,error_json=@error,updated_at=@updatedAt WHERE id=@id`).run({
      id,
      status: next.status,
      jobId: next.jobId,
      enqueueState: next.enqueueState,
      inputSummary: next.inputSummary ? json(next.inputSummary) : null,
      output: next.output ? json(next.output) : null,
      error: next.error ? json(next.error) : null,
      updatedAt: next.updatedAt,
    });
    return next;
  }

  public markCreativeStepEnqueued(stepId: string): CreativeStep | undefined {
    return this.updateCreativeStep(stepId, { enqueueState: "ENQUEUED", status: "WAITING_JOB" });
  }

  public markCreativeStepDispatchFailed(stepId: string, error: Record<string, unknown>): CreativeStep | undefined {
    return this.updateCreativeStep(stepId, { enqueueState: "DISPATCH_FAILED", status: "FAILED", error });
  }

  /**
   * 修改指定镜头内容：递增该镜头 revision（保留稳定 shotId）及运行 snapshotRevision；
   * 锁定镜头未经解锁禁止自动修改；按变更类型标记过期下游视频。
   */
  public patchCreativeRunShot(
    runId: string,
    shotId: string,
    input: {
      expectedRevision?: number;
      changeKind?: ShotChangeKind;
      visualDesc?: string;
      motionPrompt?: string;
      dialogue?: string;
      subtitleOverlay?: string;
      durationSec?: number;
      locked?: boolean;
      evidenceIds?: string[];
      reviewRequired?: boolean;
      allowLockedEdit?: boolean;
    },
  ): PatchShotResult {
    const current = this.getCreativeRun(runId);
    if (!current) return { kind: "missing" };
    if (input.expectedRevision !== undefined && current.snapshotRevision !== input.expectedRevision) {
      return { kind: "conflict", currentRevision: current.snapshotRevision };
    }
    const index = current.snapshot.shots.findIndex((item) => item.shotId === shotId);
    if (index < 0) return { kind: "shot_missing" };
    const existing = current.snapshot.shots[index]!;
    const unlockingOnly = input.locked !== undefined && input.visualDesc === undefined && input.motionPrompt === undefined && input.dialogue === undefined && input.subtitleOverlay === undefined && input.durationSec === undefined;
    if (existing.locked && !input.allowLockedEdit && !unlockingOnly) {
      return { kind: "locked" };
    }

    const changeKind = input.changeKind
      ?? (input.visualDesc !== undefined && input.visualDesc !== existing.visualDesc ? "visual"
        : input.motionPrompt !== undefined && input.motionPrompt !== existing.motionPrompt ? "motion"
          : input.durationSec !== undefined && input.durationSec !== existing.durationSec ? "duration"
            : "subtitle");
    const visualChanged = changeKind === "visual" || changeKind === "frame";
    const motionChanged = changeKind === "motion" || changeKind === "duration";

    const updatedShot: CreativeSnapshotShot = {
      ...existing,
      revision: existing.revision + 1,
      visualDesc: input.visualDesc ?? existing.visualDesc,
      motionPrompt: input.motionPrompt ?? existing.motionPrompt,
      dialogue: input.dialogue ?? existing.dialogue,
      subtitleOverlay: input.subtitleOverlay ?? existing.subtitleOverlay,
      durationSec: input.durationSec ?? existing.durationSec,
      locked: input.locked ?? existing.locked,
      evidenceIds: input.evidenceIds ?? existing.evidenceIds,
      reviewRequired: input.reviewRequired ?? existing.reviewRequired,
      frameSourceKind: visualChanged ? "NONE" : existing.frameSourceKind,
      frameSourceId: visualChanged ? null : existing.frameSourceId,
      frameJobId: visualChanged ? null : existing.frameJobId,
      videoJobId: visualChanged || motionChanged ? null : existing.videoJobId,
      staleVideo: visualChanged || motionChanged ? true : existing.staleVideo,
    };
    const nextShots = current.snapshot.shots.slice();
    nextShots[index] = updatedShot;
    const nextSnapshot: CreativeSnapshot = { ...current.snapshot, shots: nextShots };
    const updatedRun = this.updateCreativeRun(runId, { snapshot: nextSnapshot, bumpRevision: true })!;
    return { kind: "updated", run: updatedRun, shot: updatedShot };
  }

  /**
   * 回写异步任务产物：严格核对 expectedShotRevision 与当前镜头版本。
   * 过期回包记入 state.staleArtifacts 供查看，绝不覆盖新稿。
   */
  public applyShotArtifactResult(
    runId: string,
    input: {
      shotId: string;
      expectedShotRevision: number;
      stage: "FRAME" | "VIDEO";
      jobId: string;
      assetHash?: string | null;
    },
  ): { applied: boolean; stale: boolean; run?: CreativeRun } {
    const current = this.getCreativeRun(runId);
    if (!current) return { applied: false, stale: false };
    const index = current.snapshot.shots.findIndex((item) => item.shotId === input.shotId);
    if (index < 0) return { applied: false, stale: false };
    const shot = current.snapshot.shots[index]!;

    if (shot.revision !== input.expectedShotRevision || current.status === "CANCELLED") {
      const existingStale = Array.isArray((current.state as { staleArtifacts?: unknown[] }).staleArtifacts)
        ? (current.state as { staleArtifacts: unknown[] }).staleArtifacts
        : [];
      const nextStale = [
        ...existingStale,
        {
          shotId: input.shotId,
          stage: input.stage,
          jobId: input.jobId,
          producedForRevision: input.expectedShotRevision,
          currentRevision: shot.revision,
          assetHash: input.assetHash ?? null,
          recordedAt: now(),
        },
      ];
      const updated = this.updateCreativeRun(runId, { state: { staleArtifacts: nextStale } });
      return { applied: false, stale: true, run: updated };
    }

    const nextShot: CreativeSnapshotShot = input.stage === "FRAME"
      ? { ...shot, frameSourceKind: "CANVAS", frameSourceId: input.jobId, frameJobId: input.jobId, staleVideo: true }
      : { ...shot, videoJobId: input.jobId, staleVideo: false };
    const nextShots = current.snapshot.shots.slice();
    nextShots[index] = nextShot;
    const updated = this.updateCreativeRun(runId, {
      snapshot: { ...current.snapshot, shots: nextShots },
    });
    return { applied: true, stale: false, run: updated };
  }

  public recordBudgetEntry(input: {
    runId: string;
    projectId: string;
    stepId?: string | null;
    jobId?: string | null;
    entryType: "RESERVE" | "SETTLE" | "RELEASE";
    status: "KNOWN" | "UNKNOWN";
    amountCents: number | null;
    currency?: string;
    providerId?: string | null;
    modelId?: string | null;
    units?: Record<string, unknown> | null;
    idempotencyKey?: string | null;
  }): CreativeBudgetEntry {
    if (input.idempotencyKey) {
      const existing = this.db.prepare("SELECT * FROM creative_budget_ledger WHERE idempotency_key=?").get(input.idempotencyKey) as Row | undefined;
      if (existing) return mapBudgetEntry(existing);
    }
    const record: CreativeBudgetEntry = {
      id: randomUUID(),
      runId: input.runId,
      stepId: input.stepId ?? null,
      jobId: input.jobId ?? null,
      entryType: input.entryType,
      status: input.status,
      amountCents: input.amountCents,
      currency: input.currency ?? "CNY",
      providerId: input.providerId ?? null,
      modelId: input.modelId ?? null,
      units: input.units ?? null,
      createdAt: now(),
    };
    this.db.prepare(`INSERT INTO creative_budget_ledger (
      id,run_id,project_id,step_id,job_id,entry_type,status,amount_cents,currency,
      provider_id,model_id,units_json,idempotency_key,created_at
    ) VALUES (
      @id,@runId,@projectId,@stepId,@jobId,@entryType,@status,@amountCents,@currency,
      @providerId,@modelId,@units,@idempotencyKey,@createdAt
    )`).run({
      ...record,
      projectId: input.projectId,
      units: record.units ? json(record.units) : null,
      idempotencyKey: input.idempotencyKey ?? null,
    });
    return record;
  }

  public listBudgetEntries(runId: string): CreativeBudgetEntry[] {
    const rows = this.db.prepare("SELECT * FROM creative_budget_ledger WHERE run_id=? ORDER BY created_at ASC, rowid ASC").all(runId) as Row[];
    return rows.map(mapBudgetEntry);
  }

  public summarizeBudget(runId: string, capCents: number | null, currency: string): CreativeBudgetSummary {
    const entries = this.listBudgetEntries(runId);
    let reserved = 0;
    let settled = 0;
    let hasUnknown = false;
    for (const entry of entries) {
      if (entry.status === "UNKNOWN" || entry.amountCents === null) {
        hasUnknown = true;
        continue;
      }
      if (entry.entryType === "RESERVE") reserved += entry.amountCents;
      else if (entry.entryType === "RELEASE") reserved = Math.max(0, reserved - entry.amountCents);
      else if (entry.entryType === "SETTLE") {
        settled += entry.amountCents;
        reserved = Math.max(0, reserved - entry.amountCents);
      }
    }
    const spentOrReserved = reserved + settled;
    return {
      capCents,
      reservedCents: reserved,
      settledCents: settled,
      remainingCents: capCents === null ? null : Math.max(0, capCents - spentOrReserved),
      currency,
      pricingStatus: hasUnknown ? "UNKNOWN" : "KNOWN",
      entries,
    };
  }

  public createCreativeReview(input: Omit<CreativeReview, "id" | "createdAt"> & { projectId: string }): CreativeReview {
    const record: CreativeReview = {
      id: randomUUID(),
      runId: input.runId,
      shotId: input.shotId,
      revision: input.revision,
      stage: input.stage,
      verdict: input.verdict,
      confidence: input.confidence,
      issues: input.issues,
      evidence: input.evidence,
      suggestedFix: input.suggestedFix,
      sampledTimestampsSec: input.sampledTimestampsSec,
      reviewerModelId: input.reviewerModelId,
      sourceJobId: input.sourceJobId,
      assetHash: input.assetHash,
      createdAt: now(),
    };
    this.db.prepare(`INSERT INTO creative_reviews (
      id,run_id,project_id,shot_id,revision,stage,verdict,confidence,issues_json,evidence_json,
      suggested_fix_json,sampled_timestamps_json,reviewer_model_id,source_job_id,asset_hash,created_at
    ) VALUES (
      @id,@runId,@projectId,@shotId,@revision,@stage,@verdict,@confidence,@issues,@evidence,
      @suggestedFix,@sampledTimestamps,@reviewerModelId,@sourceJobId,@assetHash,@createdAt
    )`).run({
      ...record,
      projectId: input.projectId,
      issues: json(record.issues),
      evidence: json(record.evidence),
      suggestedFix: record.suggestedFix ? json(record.suggestedFix) : null,
      sampledTimestamps: json(record.sampledTimestampsSec),
    });
    return record;
  }

  public listCreativeReviews(runId: string, shotId?: string): CreativeReview[] {
    const rows = shotId
      ? (this.db.prepare("SELECT * FROM creative_reviews WHERE run_id=? AND shot_id=? ORDER BY created_at ASC, rowid ASC").all(runId, shotId) as Row[])
      : (this.db.prepare("SELECT * FROM creative_reviews WHERE run_id=? ORDER BY created_at ASC, rowid ASC").all(runId) as Row[]);
    return rows.map(mapCreativeReview);
  }

  // ---- Checkpoints (LangGraph SQLite Checkpointer 持久化存储) ----

  public saveCheckpoint(record: Omit<CreativeCheckpointRecord, "createdAt">): CreativeCheckpointRecord {
    const createdAt = now();
    this.db.prepare(`INSERT OR REPLACE INTO creative_checkpoints (
      thread_id,checkpoint_ns,checkpoint_id,parent_checkpoint_id,type,checkpoint_json,metadata_json,created_at
    ) VALUES (@threadId,@checkpointNs,@checkpointId,@parentCheckpointId,@type,@checkpointJson,@metadataJson,@createdAt)`).run({
      ...record,
      checkpointJson: json(record.checkpoint),
      metadataJson: json(record.metadata),
      createdAt,
    });
    return { ...record, createdAt };
  }

  public getCheckpoint(threadId: string, checkpointNs = "", checkpointId?: string): CreativeCheckpointRecord | undefined {
    const row = checkpointId
      ? (this.db.prepare("SELECT * FROM creative_checkpoints WHERE thread_id=? AND checkpoint_ns=? AND checkpoint_id=?").get(threadId, checkpointNs, checkpointId) as Row | undefined)
      : (this.db.prepare("SELECT * FROM creative_checkpoints WHERE thread_id=? AND checkpoint_ns=? ORDER BY rowid DESC LIMIT 1").get(threadId, checkpointNs) as Row | undefined);
    return row ? mapCheckpoint(row) : undefined;
  }

  public listCheckpoints(threadId: string, checkpointNs?: string, limit = 50): CreativeCheckpointRecord[] {
    const rows = checkpointNs !== undefined
      ? (this.db.prepare("SELECT * FROM creative_checkpoints WHERE thread_id=? AND checkpoint_ns=? ORDER BY rowid DESC LIMIT ?").all(threadId, checkpointNs, limit) as Row[])
      : (this.db.prepare("SELECT * FROM creative_checkpoints WHERE thread_id=? ORDER BY rowid DESC LIMIT ?").all(threadId, limit) as Row[]);
    return rows.map(mapCheckpoint);
  }

  public saveCheckpointWrites(writes: CreativeCheckpointWriteRecord[]): void {
    const stmt = this.db.prepare(`INSERT OR REPLACE INTO creative_checkpoint_writes (
      thread_id,checkpoint_ns,checkpoint_id,task_id,idx,channel,type,value_json
    ) VALUES (@threadId,@checkpointNs,@checkpointId,@taskId,@idx,@channel,@type,@valueJson)`);
    const tx = this.db.transaction(() => {
      for (const item of writes) {
        stmt.run({ ...item, valueJson: json(item.value) });
      }
    });
    tx();
  }

  public listCheckpointWrites(threadId: string, checkpointNs: string, checkpointId: string): CreativeCheckpointWriteRecord[] {
    const rows = this.db.prepare(
      "SELECT * FROM creative_checkpoint_writes WHERE thread_id=? AND checkpoint_ns=? AND checkpoint_id=? ORDER BY task_id ASC, idx ASC",
    ).all(threadId, checkpointNs, checkpointId) as Row[];
    return rows.map((row) => ({
      threadId: String(row.thread_id),
      checkpointNs: String(row.checkpoint_ns),
      checkpointId: String(row.checkpoint_id),
      taskId: String(row.task_id),
      idx: Number(row.idx),
      channel: String(row.channel),
      type: row.type == null ? null : String(row.type),
      value: parse(row.value_json),
    }));
  }

  public deleteCheckpoints(threadId: string): void {
    const tx = this.db.transaction(() => {
      this.db.prepare("DELETE FROM creative_checkpoint_writes WHERE thread_id=?").run(threadId);
      this.db.prepare("DELETE FROM creative_checkpoints WHERE thread_id=?").run(threadId);
    });
    tx();
  }

  // ---- Branch History & Context Budget Audits (P2 隔离与审计) ----

  public appendBranchHistory(input: Omit<BranchHistoryRecord, "id" | "createdAt">): BranchHistoryRecord {
    const record: BranchHistoryRecord = { ...input, id: randomUUID(), createdAt: now() };
    this.db.prepare(`INSERT INTO creative_branch_history (
      id,project_id,version_id,branch_id,run_id,kind,shot_id,source_version,content_json,created_at
    ) VALUES (
      @id,@projectId,@versionId,@branchId,@runId,@kind,@shotId,@sourceVersion,@content,@createdAt
    )`).run({ ...record, content: json(record.content) });
    return record;
  }

  public listBranchHistory(projectId: string, versionId: string, branchId: string, limit = 100): BranchHistoryRecord[] {
    const rows = this.db.prepare(
      "SELECT * FROM creative_branch_history WHERE project_id=? AND version_id=? AND branch_id=? ORDER BY created_at ASC, rowid ASC LIMIT ?",
    ).all(projectId, versionId, branchId, limit) as Row[];
    return rows.map((row) => ({
      id: String(row.id),
      projectId: String(row.project_id),
      versionId: String(row.version_id),
      branchId: String(row.branch_id),
      runId: row.run_id == null ? null : String(row.run_id),
      kind: String(row.kind) as BranchHistoryRecord["kind"],
      shotId: row.shot_id == null ? null : String(row.shot_id),
      sourceVersion: Number(row.source_version),
      content: parse(row.content_json),
      createdAt: String(row.created_at),
    }));
  }

  public recordContextAudit(input: {
    runId: string | null;
    projectId: string;
    versionId: string;
    branchId: string;
    step: string;
    shotId?: string | null;
    audit: ContextBudgetAudit;
  }): ContextBudgetAudit {
    this.db.prepare(`INSERT INTO creative_context_audits (
      id,run_id,project_id,version_id,branch_id,step,shot_id,context_version,model_id,
      input_budget,estimated_tokens,counting_method,included_ids_json,dropped_ids_json,
      reason_json,vision_tokens,image_count,text_only_downgraded,summary_version_hashes_json,created_at
    ) VALUES (
      @id,@runId,@projectId,@versionId,@branchId,@step,@shotId,@contextVersion,@modelId,
      @inputBudget,@estimatedTokens,@countingMethod,@includedIds,@droppedIds,
      @reason,@visionTokens,@imageCount,@textOnlyDowngraded,@summaryVersionHashes,@createdAt
    )`).run({
      id: randomUUID(),
      runId: input.runId,
      projectId: input.projectId,
      versionId: input.versionId,
      branchId: input.branchId,
      step: input.step,
      shotId: input.shotId ?? null,
      contextVersion: input.audit.contextVersion,
      modelId: input.audit.modelId,
      inputBudget: input.audit.inputBudget,
      estimatedTokens: input.audit.estimatedTokens,
      countingMethod: input.audit.countingMethod,
      includedIds: json(input.audit.includedIds),
      droppedIds: json(input.audit.droppedIds),
      reason: json(input.audit.reason),
      visionTokens: input.audit.visionTokens,
      imageCount: input.audit.imageCount,
      textOnlyDowngraded: input.audit.textOnlyDowngraded ? 1 : 0,
      summaryVersionHashes: json(input.audit.summaryVersionHashes),
      createdAt: now(),
    });
    return input.audit;
  }

  public listContextAudits(runId: string): ContextBudgetAudit[] {
    const rows = this.db.prepare("SELECT * FROM creative_context_audits WHERE run_id=? ORDER BY created_at ASC, rowid ASC").all(runId) as Row[];
    return rows.map(mapContextAudit);
  }

  private hydrateRun(row: Row): CreativeRun {
    const id = String(row.id);
    const capCents = row.budget_cap_cents == null ? null : Number(row.budget_cap_cents);
    const currency = String(row.budget_currency ?? "CNY");
    return {
      id,
      projectId: String(row.project_id),
      versionId: String(row.version_id),
      branchId: String(row.branch_id),
      threadId: String(row.thread_id),
      snapshotRevision: Number(row.snapshot_revision),
      status: String(row.status) as CreativeRunStatus,
      pauseReason: row.pause_reason == null ? null : String(row.pause_reason),
      pendingAction: row.pending_action_json ? parse<Record<string, unknown>>(row.pending_action_json) : null,
      snapshot: parse<CreativeSnapshot>(row.snapshot_json),
      state: parse<Record<string, unknown>>(row.state_json),
      steps: this.listCreativeSteps(id),
      reviews: this.listCreativeReviews(id),
      budget: this.summarizeBudget(id, capCents, currency),
      contextAudits: this.listContextAudits(id),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }
}

function mapCreativeStep(row: Row): CreativeStep {
  return {
    id: String(row.id),
    runId: String(row.run_id),
    nodeId: String(row.node_id),
    shotId: String(row.shot_id),
    revision: Number(row.revision),
    step: String(row.step) as CreativeStepName,
    attempt: Number(row.attempt),
    status: String(row.status) as CreativeStepStatus,
    jobId: row.job_id == null ? null : String(row.job_id),
    enqueueState: String(row.enqueue_state) as CreativeEnqueueState,
    inputSummary: row.input_summary_json ? parse<Record<string, unknown>>(row.input_summary_json) : null,
    output: row.output_json ? parse<Record<string, unknown>>(row.output_json) : null,
    error: row.error_json ? parse<Record<string, unknown>>(row.error_json) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapBudgetEntry(row: Row): CreativeBudgetEntry {
  return {
    id: String(row.id),
    runId: String(row.run_id),
    stepId: row.step_id == null ? null : String(row.step_id),
    jobId: row.job_id == null ? null : String(row.job_id),
    entryType: String(row.entry_type) as CreativeBudgetEntry["entryType"],
    status: String(row.status) as CreativeBudgetEntry["status"],
    amountCents: row.amount_cents == null ? null : Number(row.amount_cents),
    currency: String(row.currency),
    providerId: row.provider_id == null ? null : String(row.provider_id),
    modelId: row.model_id == null ? null : String(row.model_id),
    units: row.units_json ? parse<Record<string, unknown>>(row.units_json) : null,
    createdAt: String(row.created_at),
  };
}

function mapCreativeReview(row: Row): CreativeReview {
  return {
    id: String(row.id),
    runId: String(row.run_id),
    shotId: String(row.shot_id),
    revision: Number(row.revision),
    stage: String(row.stage) as CreativeReview["stage"],
    verdict: String(row.verdict) as CreativeReview["verdict"],
    confidence: Number(row.confidence),
    issues: parse(row.issues_json),
    evidence: parse(row.evidence_json),
    suggestedFix: row.suggested_fix_json ? parse(row.suggested_fix_json) : null,
    sampledTimestampsSec: row.sampled_timestamps_json ? parse(row.sampled_timestamps_json) : [],
    reviewerModelId: row.reviewer_model_id == null ? null : String(row.reviewer_model_id),
    sourceJobId: row.source_job_id == null ? null : String(row.source_job_id),
    assetHash: row.asset_hash == null ? null : String(row.asset_hash),
    createdAt: String(row.created_at),
  };
}

function mapCheckpoint(row: Row): CreativeCheckpointRecord {
  return {
    threadId: String(row.thread_id),
    checkpointNs: String(row.checkpoint_ns),
    checkpointId: String(row.checkpoint_id),
    parentCheckpointId: row.parent_checkpoint_id == null ? null : String(row.parent_checkpoint_id),
    type: row.type == null ? null : String(row.type),
    checkpoint: parse(row.checkpoint_json),
    metadata: parse(row.metadata_json),
    createdAt: String(row.created_at),
  };
}

function mapContextAudit(row: Row): ContextBudgetAudit {
  return {
    contextVersion: String(row.context_version),
    modelId: String(row.model_id),
    inputBudget: Number(row.input_budget),
    estimatedTokens: Number(row.estimated_tokens),
    countingMethod: String(row.counting_method) as ContextBudgetAudit["countingMethod"],
    includedIds: parse(row.included_ids_json),
    droppedIds: parse(row.dropped_ids_json),
    reason: parse(row.reason_json),
    visionTokens: Number(row.vision_tokens),
    imageCount: Number(row.image_count),
    textOnlyDowngraded: Boolean(row.text_only_downgraded),
    summaryVersionHashes: parse(row.summary_version_hashes_json),
  };
}
