import { BaseCheckpointSaver } from "@langchain/langgraph";
import type { EcomRepository } from "@ecomgen/core";

type SaverConfig = Parameters<BaseCheckpointSaver["getTuple"]>[0];
type SaverGetTupleReturn = Awaited<ReturnType<BaseCheckpointSaver["getTuple"]>>;
type SaverListItem = SaverGetTupleReturn extends infer T | undefined ? T : never;
type SaverPutParams = Parameters<BaseCheckpointSaver["put"]>;
type SaverPutWritesParams = Parameters<BaseCheckpointSaver["putWrites"]>;
type SaverListOptions = Parameters<BaseCheckpointSaver["list"]>[1];

/**
 * 基于项目 SQLite `creative_checkpoints` / `creative_checkpoint_writes` 的 LangGraph 持久化检查点适配器。
 *
 * 每个创作运行使用独立的 `thread_id`；暂停、重启或异步任务唤醒后均从最近有效检查点恢复，
 * 避免使用内存检查点导致进程重启丢失编排状态。
 */
export class SqliteCreativeCheckpointSaver extends BaseCheckpointSaver {
  public constructor(private readonly repository: EcomRepository) {
    super();
  }

  public async getTuple(config: SaverConfig): Promise<SaverGetTupleReturn> {
    const configurable = (config.configurable ?? {}) as {
      thread_id?: string;
      checkpoint_ns?: string;
      checkpoint_id?: string;
    };
    const threadId = configurable.thread_id;
    if (!threadId) return undefined;
    const checkpointNs = configurable.checkpoint_ns ?? "";
    const record = this.repository.getCheckpoint(threadId, checkpointNs, configurable.checkpoint_id);
    if (!record) return undefined;

    const checkpoint = await this.deserializeJson(record.type, record.checkpoint);
    const metadata = await this.deserializeJson("json", record.metadata);
    const writes = this.repository.listCheckpointWrites(threadId, checkpointNs, record.checkpointId);
    const pendingWrites = await Promise.all(
      writes.map(async (item) => [
        item.taskId,
        item.channel,
        await this.deserializeJson(item.type, item.value),
      ] as [string, string, unknown]),
    );

    return {
      config: {
        configurable: {
          thread_id: record.threadId,
          checkpoint_ns: record.checkpointNs,
          checkpoint_id: record.checkpointId,
        },
      },
      checkpoint: checkpoint as NonNullable<SaverGetTupleReturn>["checkpoint"],
      metadata: metadata as NonNullable<SaverGetTupleReturn>["metadata"],
      parentConfig: record.parentCheckpointId
        ? {
          configurable: {
            thread_id: record.threadId,
            checkpoint_ns: record.checkpointNs,
            checkpoint_id: record.parentCheckpointId,
          },
        }
        : undefined,
      pendingWrites,
    };
  }

  public async *list(config: SaverConfig, options?: SaverListOptions): AsyncGenerator<SaverListItem> {
    const configurable = (config.configurable ?? {}) as { thread_id?: string; checkpoint_ns?: string };
    const threadId = configurable.thread_id;
    if (!threadId) return;
    const records = this.repository.listCheckpoints(threadId, configurable.checkpoint_ns, options?.limit ?? 50);
    for (const record of records) {
      const tuple = await this.getTuple({
        configurable: {
          thread_id: record.threadId,
          checkpoint_ns: record.checkpointNs,
          checkpoint_id: record.checkpointId,
        },
      });
      if (tuple) yield tuple as SaverListItem;
    }
  }

  public async put(
    config: SaverPutParams[0],
    checkpoint: SaverPutParams[1],
    metadata: SaverPutParams[2],
    _newVersions: SaverPutParams[3],
  ): Promise<SaverConfig> {
    const configurable = (config.configurable ?? {}) as {
      thread_id?: string;
      checkpoint_ns?: string;
      checkpoint_id?: string;
    };
    const threadId = configurable.thread_id;
    if (!threadId) throw new Error("LangGraph checkpoint put requires configurable.thread_id");
    const checkpointNs = configurable.checkpoint_ns ?? "";
    const [type, serializedCheckpoint] = await this.serializeJson(checkpoint);
    const [, serializedMetadata] = await this.serializeJson(metadata);

    this.repository.saveCheckpoint({
      threadId,
      checkpointNs,
      checkpointId: checkpoint.id,
      parentCheckpointId: configurable.checkpoint_id ?? null,
      type,
      checkpoint: serializedCheckpoint as Record<string, unknown>,
      metadata: serializedMetadata as Record<string, unknown>,
    });

    return {
      configurable: {
        thread_id: threadId,
        checkpoint_ns: checkpointNs,
        checkpoint_id: checkpoint.id,
      },
    };
  }

  public async putWrites(
    config: SaverPutWritesParams[0],
    writes: SaverPutWritesParams[1],
    taskId: SaverPutWritesParams[2],
    _taskPath?: SaverPutWritesParams[3],
  ): Promise<void> {
    const configurable = (config.configurable ?? {}) as {
      thread_id?: string;
      checkpoint_ns?: string;
      checkpoint_id?: string;
    };
    const threadId = configurable.thread_id;
    const checkpointId = configurable.checkpoint_id;
    if (!threadId || !checkpointId) return;
    const checkpointNs = configurable.checkpoint_ns ?? "";
    const rows = await Promise.all(
      writes.map(async ([channel, value], idx) => {
        const [type, serialized] = await this.serializeJson(value);
        return {
          threadId,
          checkpointNs,
          checkpointId,
          taskId,
          idx,
          channel: String(channel),
          type,
          value: serialized,
        };
      }),
    );
    this.repository.saveCheckpointWrites(rows);
  }

  public async deleteThread(threadId: string): Promise<void> {
    this.repository.deleteCheckpoints(threadId);
  }

  private async serializeJson(value: unknown): Promise<[string, unknown]> {
    const [type, bytes] = await this.serde.dumpsTyped(value);
    return [type, { __b64: Buffer.from(bytes).toString("base64") }];
  }

  private async deserializeJson(type: string | null, stored: unknown): Promise<unknown> {
    if (stored && typeof stored === "object" && "__b64" in stored && typeof (stored as { __b64?: unknown }).__b64 === "string") {
      const bytes = Buffer.from((stored as { __b64: string }).__b64, "base64");
      return this.serde.loadsTyped(type ?? "json", bytes);
    }
    return stored;
  }
}
