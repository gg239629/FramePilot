import { App, Button, Input, Modal, Select } from "antd";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import type { ProjectDetail } from "../../api/adapters/projectDetail";
import { useProviders } from "../../api/hooks/useProviders";
import { modelOptions } from "../../lib/modelOptions";
import styles from "./AdsPage.module.css";

const labels = {
  reasoning: "脚本与分镜",
  image: "商品生图",
  video: "视频生成",
  tts: "语音合成",
  vision: "视觉理解",
  asr: "语音识别",
  ocr: "文字识别",
  strategy: "投放策略",
};

type Capability = keyof typeof labels;
interface CustomModel {
  capability: Capability;
  provider: string;
  id: string;
}
interface Preferences {
  custom: CustomModel[];
  selected: Partial<Record<Capability, string>>;
}
const storageKey = "yingce:models:v1";

function readPreferences(): Preferences {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? "null") as Preferences | null;
    if (saved && Array.isArray(saved.custom) && saved.selected) return saved;
  } catch {
    // 浏览器禁用本地存储时仍允许本次选择。
  }
  return { custom: [], selected: {} };
}

function customValue(model: CustomModel) {
  return JSON.stringify([model.provider, model.id]);
}

export function ModelSettings({ section, project }: {
  section: "analysis" | "recommendation";
  project?: ProjectDetail;
}) {
  const { notification } = App.useApp();
  const providers = useProviders();
  const [preferences, setPreferences] = useState(readPreferences);
  const [editing, setEditing] = useState<Capability>();
  const [provider, setProvider] = useState("");
  const [modelId, setModelId] = useState("");
  const available = providers.data?.items ?? [];
  const reasoning = modelOptions(available, "reasoning");
  const vision = reasoning.filter((item) => item.vision);
  const options = {
    reasoning, image: modelOptions(available, "image"), video: [], tts: [],
    vision, asr: [], ocr: vision, strategy: reasoning,
  };
  const fields: Capability[] = section === "analysis" ? ["vision", "asr", "ocr"] : ["strategy"];

  function save(next: Preferences) {
    setPreferences(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      notification.warning({ title: "模型选择仅在本次页面有效" });
    }
  }

  function addModel() {
    if (!editing || !provider.trim() || !modelId.trim()) return;
    const model = { capability: editing, provider: provider.trim(), id: modelId.trim() };
    const value = customValue(model);
    const custom = preferences.custom.filter((item) => item.capability !== editing || customValue(item) !== value);
    save({ custom: [...custom, model], selected: { ...preferences.selected, [editing]: value } });
    setEditing(undefined);
  }

  return (
    <section className={styles.models}>
      <h2>模型选择</h2>
      {fields.map((field) => {
        const custom = preferences.custom.filter((item) => item.capability === field);
        const choices = [
          ...options[field],
          ...custom.map((item) => ({ value: customValue(item), label: item.provider + " / " + item.id })),
        ];
        const providerId = field === "image" ? project?.imageProviderId : project?.reasoningProviderId;
        const modelId = field === "image" ? project?.imageModelId : project?.reasoningModelId;
        const fallback = providerId && modelId ? providerId + "::" + modelId : undefined;
        const selected = preferences.selected[field] ?? fallback;
        const chosen = choices.find((item) => item.value === selected) ?? (preferences.selected[field] ? undefined : choices[0]);
        return (
          <div key={field} className={styles.modelField}>
            <span>{labels[field]}</span>
            <div className={styles.row}>
              <Select
                aria-label={labels[field] + "模型"}
                showSearch
                optionFilterProp="label"
                placeholder="选择模型"
                value={chosen?.value}
                options={choices}
                notFoundContent="请添加自定义模型"
                onChange={(value) => save({ ...preferences, selected: { ...preferences.selected, [field]: value } })}
              />
              <Button aria-label={"添加" + labels[field] + "模型"} icon={<Plus size={16} />} onClick={() => {
                setProvider("");
                setModelId("");
                setEditing(field);
              }} />
              {custom.some((item) => customValue(item) === chosen?.value) && (
                <Button aria-label={"移除" + labels[field] + "自定义模型"} icon={<Trash2 size={15} />} onClick={() => {
                  save({
                    custom: preferences.custom.filter((item) => item.capability !== field || customValue(item) !== chosen?.value),
                    selected: { ...preferences.selected, [field]: undefined },
                  });
                }} />
              )}
            </div>
          </div>
        );
      })}
      <p className={styles.hint}>自定义模型仅保存名称和 ID，供本地预览。</p>
      <Modal title={editing ? "添加" + labels[editing] + "模型" : "添加模型"}
        open={Boolean(editing)} onCancel={() => setEditing(undefined)} onOk={addModel}
        okText="保存并选择" cancelText="取消" okButtonProps={{ disabled: !provider.trim() || !modelId.trim() }}>
        <div className={styles.form}>
          <label>服务商
            <Input placeholder="输入服务商名称" value={provider} maxLength={70} onChange={(event) => setProvider(event.target.value)} />
          </label>
          <label>模型 ID
            <Input placeholder="输入模型 ID" value={modelId} maxLength={200} onChange={(event) => setModelId(event.target.value)} />
          </label>
          <p className={styles.hint}>无需填写密钥。新增配置仅在当前浏览器中使用。</p>
        </div>
      </Modal>
    </section>
  );
}
