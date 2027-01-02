import { App } from "antd";
import { useRef, useState } from "react";
import { Upload, X } from "lucide-react";
import type { ProjectDetail } from "../../api/adapters/projectDetail";
import { useUploadAsset } from "../../api/hooks/useAssets";
import { useCopyLibraryAssetToProject, useLibraryItems } from "../../api/hooks/useLibrary";
import { assetPreviewUrl, outputPreviewUrl } from "../../lib/assetUrl";
import { errorText } from "../../lib/errorText";
import { API_BASE_URL } from "../../config/env";
import type { CanvasPoint, TvcGraphNode } from "./tvcStore";
import styles from "./tvcCanvas.module.css";

export type CanvasMedia = Pick<TvcGraphNode, "title" | "previewUrl" | "reference">;
export interface MediaDrop {
  position: CanvasPoint;
  targetId?: string;
}

export function CanvasLibrary({ detail, nodes, onPick, onDrag, onClose }: {
  detail: ProjectDetail;
  nodes: TvcGraphNode[];
  onPick: (media: CanvasMedia, drop?: MediaDrop) => void;
  onDrag: (place?: (drop: MediaDrop) => void) => void;
  onClose: () => void;
}) {
  const [library, setLibrary] = useState(false);
  const [q, setQuery] = useState("");
  const { notification } = App.useApp();
  const copy = useCopyLibraryAssetToProject();
  const upload = useUploadAsset();
  const fileInput = useRef<HTMLInputElement>(null);
  const query = useLibraryItems({ kind: "ALL", q, projectId: null, createdFrom: null, createdTo: null, modelIdentity: {} }, library);
  const projectImages: CanvasMedia[] = [
    ...detail.assets.filter((item) => item.mimeType.startsWith("image/")).map((asset) => ({
      title: asset.originalName || "项目图片", previewUrl: assetPreviewUrl(asset),
      reference: { kind: "asset" as const, id: asset.id },
    })),
    ...detail.outputs.map((output, index) => ({
      title: "项目成图 " + (index + 1), previewUrl: outputPreviewUrl(output),
      reference: { kind: "output" as const, id: output.id },
    })),
    ...nodes.flatMap((node) => (node.imageJobs ?? []).map((id, index) => ({
      title: node.title + " · " + (index + 1), previewUrl: API_BASE_URL + "/files/canvas/" + id,
      reference: { kind: "canvas" as const, id },
    }))),
  ];
  const items = library
    ? query.data?.pages.flatMap((page) => page.items).filter((item) => item.mimeType.startsWith("image/"))
      .map((item) => ({ title: item.name, previewUrl: item.thumbnailUrl, reference: { kind: "asset" as const, id: item.id } })) ?? []
    : projectImages.filter((item) => item.title.includes(q));
  async function choose(item: CanvasMedia, drop?: MediaDrop) {
    if (!library) return onPick(item, drop);
    try {
      const asset = await copy.mutateAsync({ projectId: detail.id, itemId: item.reference!.id, kind: "REFERENCE" });
      onPick({ title: item.title, previewUrl: assetPreviewUrl(asset), reference: { kind: "asset", id: asset.id } }, drop);
    } catch (error) {
      notification.error({ title: "素材导入失败", description: errorText(error) });
    }
  }
  return <aside data-canvas-ui="true" className={styles.library}>
    <div className={styles.controls}>
      <button data-active={!library} onClick={() => setLibrary(false)}>项目素材</button>
      <button data-active={library} onClick={() => setLibrary(true)}>资产库</button>
      <button title="上传图片" disabled={upload.isPending} onClick={() => fileInput.current?.click()}><Upload size={16}/></button>
      <input ref={fileInput} type="file" accept="image/*" hidden onChange={async (event) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file) return;
        try {
          const asset = await upload.mutateAsync({ projectId: detail.id, file, kind: "REFERENCE" });
          onPick({ title: file.name, previewUrl: assetPreviewUrl(asset), reference: { kind: "asset", id: asset.id } });
        } catch (error) {
          notification.error({ title: "上传失败", description: errorText(error) });
        }
      }}/>
      <button aria-label="关闭素材栏" onClick={onClose}><X size={16}/></button>
    </div>
    <input placeholder="搜索图片" value={q} onChange={(event) => setQuery(event.target.value)}/>
    <div className={styles.photos}>
      {items.map((item) => <button key={item.reference!.id} disabled={copy.isPending} title={item.title}
        draggable={!copy.isPending} onDragStart={(event) => {
          event.dataTransfer.effectAllowed = "copy";
          event.dataTransfer.setData("application/x-framepilot-image", item.reference!.id);
          onDrag((drop) => void choose(item, drop));
        }} onDragEnd={() => onDrag()} onClick={() => void choose(item)}>
        <img draggable={false} src={item.previewUrl} alt={item.title} loading="lazy"/>
        <span>{item.title}</span>
      </button>)}
    </div>
    {library && query.hasNextPage && <button disabled={query.isFetching} onClick={() => void query.fetchNextPage()}>加载更多</button>}
    {!items.length && <span>{library && query.isFetching ? "加载中…" : library && query.isError ? "资产库加载失败" : "暂无图片"}</span>}
  </aside>;
}
