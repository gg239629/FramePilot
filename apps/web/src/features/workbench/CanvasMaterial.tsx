import { App, Button, Select } from "antd";
import { Upload } from "lucide-react";
import { useRef } from "react";
import type { ProjectDetail } from "../../api/adapters/projectDetail";
import { useUploadAsset } from "../../api/hooks/useAssets";
import type { EcomModel } from "../../api/hooks/useModels";
import { assetPreviewUrl, outputPreviewUrl } from "../../lib/assetUrl";
import { errorText } from "../../lib/errorText";
import { materialLabels, type MaterialRole, type TvcGraphNode } from "./tvcStore";
import styles from "./tvcCanvas.module.css";

interface Props {
  node: TvcGraphNode;
  detail: ProjectDetail;
  models: EcomModel[];
  onChange: (patch: Partial<TvcGraphNode>) => void;
}

export function CanvasMaterial({ node, detail, models, onChange }: Props) {
  const upload = useUploadAsset();
  const { notification } = App.useApp();
  const fileInput = useRef<HTMLInputElement>(null);
  const options = [
    ...detail.assets.filter((asset) => asset.mimeType.startsWith("image/")).map((asset) => ({
      label: asset.originalName || "项目图片", url: assetPreviewUrl(asset),
      reference: { kind: "asset" as const, id: asset.id },
    })),
    ...detail.outputs.map((output, index) => ({
      label: "项目成图 " + (index + 1), url: outputPreviewUrl(output),
      reference: { kind: "output" as const, id: output.id },
    })),
    ...models.filter((model) => model.selectedPortrait || model.referenceFaceUrl).map((model) => ({
      label: "模特库 · " + model.name, url: model.selectedPortrait?.url ?? model.referenceFaceUrl,
      reference: model.selectedPortrait
        ? { kind: "portrait" as const, id: model.selectedPortrait.id }
        : { kind: "face" as const, id: model.id },
    })),
  ];
  function choose(item: (typeof options)[number]) {
    onChange({
      reference: item.reference, previewUrl: item.url, prompt: item.label,
      status: "READY", error: undefined, jobId: undefined,
      ...(item.reference.kind === "portrait" || item.reference.kind === "face" ? { materialRole: "actor" } : {}),
    });
  }
  async function uploadFile(file: File) {
    try {
      const asset = await upload.mutateAsync({ projectId: detail.id, file, kind: "REFERENCE" });
      choose({ label: file.name, url: assetPreviewUrl(asset), reference: { kind: "asset", id: asset.id } });
    } catch (error) {
      notification.error({ title: "素材上传失败", description: errorText(error) });
    }
  }
  return (
    <>
      <label className={styles.field}>素材用途
        <Select aria-label="素材用途" value={node.materialRole}
          options={Object.entries(materialLabels).map(([value, label]) => ({ value, label }))}
          onChange={(materialRole: MaterialRole) => onChange({ materialRole, title: materialLabels[materialRole] })} />
      </label>
      <label className={styles.field}>选择已有素材
        <Select aria-label="选择已有素材" showSearch optionFilterProp="label"
          value={node.reference?.kind === "canvas" ? undefined : node.reference?.id}
          placeholder="项目图片、成图或模特库"
          options={options.map((item) => ({ label: item.label, value: item.reference.id }))}
          onChange={(id) => {
            const selected = options.find((item) => item.reference.id === id);
            if (selected) choose(selected);
          }} />
      </label>
      <input hidden ref={fileInput} type="file" accept="image/*" onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (file) void uploadFile(file);
      }} />
      <Button size="small" icon={<Upload size={13} />} loading={upload.isPending} onClick={() => fileInput.current?.click()}>
        上传图片
      </Button>
      {node.previewUrl && <img src={node.previewUrl} alt={node.title} style={{ width: "100%", maxHeight: 180, objectFit: "contain" }} />}
    </>
  );
}
