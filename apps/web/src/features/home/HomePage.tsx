import { App, Button, Drawer, Input, Modal } from "antd";
import {
  Archive, ArrowUpRight, ChartNoAxesCombined, Clapperboard, FolderOpen, Images,
  LayoutGrid, List, PanelsTopLeft, Plus, ScanFace, Search, Trash2,
} from "lucide-react";
import { motion } from "motion/react";
import { useState } from "react";
import { Link, useNavigate } from "react-router";

import { useArchiveProject, useCreateProject, useDeleteProject, useProjects } from "../../api/hooks/useProjects";
import { useProviders } from "../../api/hooks/useProviders";
import { AppTopbar } from "../../components/AppTopbar";
import { fadeUp, staggerContainer } from "../../design/motion";
import { errorText } from "../../lib/errorText";
import { pickDefaultModels } from "../../lib/modelOptions";
import { ProjectCard } from "../projects/ProjectCard";
import { saveWorkbenchMode } from "../workbench/tvcStore";
import styles from "./HomePage.module.css";

const tools = [
  { label: "广告投放", description: "导入报表，复盘素材表现", path: "/ads/recommendation", icon: ChartNoAxesCombined },
  { label: "资产库", description: "管理图片与视频素材", path: "/library", icon: FolderOpen },
  { label: "套图工坊", description: "从参考图提炼创意模板", path: "/suite-forge", icon: PanelsTopLeft },
  { label: "模特库", description: "管理模特形象与参考图", path: "/models", icon: ScanFace },
];

export function HomePage() {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [newMode, setNewMode] = useState<"kv" | "tvc">();
  const [name, setName] = useState("");
  const [search, setSearch] = useState("");
  const [listView, setListView] = useState(false);
  const { modal, notification } = App.useApp();
  const navigate = useNavigate();
  const projects = useProjects();
  const archivedProjects = useProjects({ archived: true });
  const providers = useProviders();
  const createProject = useCreateProject();
  const archiveProject = useArchiveProject();
  const deleteProject = useDeleteProject();
  const items = projects.data?.items ?? [];
  const keyword = search.trim().toLocaleLowerCase();
  const visibleItems = keyword
    ? items.filter(({ name, category }) => [name, category].some((text) => text?.toLocaleLowerCase().includes(keyword)))
    : items;
  const empty = !projects.isPending && items.length === 0;
  const archivedItems = archivedProjects.data?.items ?? [];

  const changeArchive = async (projectId: string, archived: boolean) => {
    try {
      await archiveProject.mutateAsync({ projectId, archived });
      notification.success({ title: archived ? "项目已归档" : "项目已恢复" });
    } catch (error) {
      notification.error({ title: archived ? "归档失败" : "恢复失败", description: errorText(error) });
    }
  };

  const confirmDelete = (projectId: string, projectName: string) => {
    modal.confirm({
      title: "永久删除项目？",
      icon: <Trash2 size={20} strokeWidth={1.75} color="var(--danger)" />,
      content: `“${projectName}”的素材、生成结果、编辑记录和导出文件都将被永久删除，且无法恢复。`,
      okText: "永久删除",
      okType: "danger",
      cancelText: "取消",
      async onOk() {
        try {
          await deleteProject.mutateAsync(projectId);
          notification.success({ title: "项目已删除" });
        } catch (error) {
          notification.error({ title: "删除失败", description: errorText(error) });
          throw error;
        }
      },
    });
  };

  /** 一键创建：凑齐一对模型才 POST，缺一对就引导去设置，不产生建不出来的项目。 */
  const create = async () => {
    const mode = newMode;
    if (!mode || !name.trim() || createProject.isPending) return;
    const pair = pickDefaultModels(providers.data?.items ?? []);
    if (!pair) {
      notification.warning({ title: "请先配置 Provider", description: "需要至少一个推理模型和一个生图模型。" });
      setNewMode(undefined);
      setSettingsOpen(true);
      return;
    }
    try {
      const project = await createProject.mutateAsync({
        name: name.trim(),
        category: null,
        productDescription: null,
        verifiedFacts: [],
        prohibitedClaims: [],
        platformTargets: [],
        targetMarket: null,
        copyLanguage: null,
        defaultMode: "CREATIVE",
        ...pair,
      });
      saveWorkbenchMode(project.id, mode);
      void navigate(
        mode === "tvc"
          ? `/projects/${project.id}?mode=tvc&view=canvas`
          : `/projects/${project.id}?mode=kv&view=setup`,
      );
    } catch (error) {
      notification.error({ title: "创建失败", description: errorText(error) });
    }
  };

  return (
    <div className={styles.page}>
      <AppTopbar current="home" settingsOpen={settingsOpen} onSettingsOpenChange={setSettingsOpen} />

      <motion.main className={styles.main} variants={staggerContainer} initial="hidden" animate="visible">
        <motion.section className={styles.hero} variants={fadeUp}>
          <div className={styles.showcase} aria-hidden>
            <div className={styles.camera} />
            <div className={styles.fragrance} />
            <div className={styles.headphones} />
          </div>
          <h1 className={styles.headline}>广告创意工作台</h1>
          <p className={styles.lede}>上传一张商品图，用 AI 制作电商套图和广告视频。</p>
          <div className={styles.ctaRow}>
            <Button
              type="primary"
              size="large"
              icon={<Plus size={18} />}
              loading={createProject.isPending}
              disabled={providers.isPending}
              onClick={() => { setName(""); setNewMode("kv"); }}
            >
              新建项目
            </Button>
            <Button
              size="large"
              icon={<Clapperboard size={17} />}
              disabled={providers.isPending || createProject.isPending}
              onClick={() => { setName(""); setNewMode("tvc"); }}
            >
              视频生成
            </Button>
          </div>
        </motion.section>

        <motion.section className={styles.tools} variants={fadeUp} aria-label="常用工具">
          {tools.map((tool) => (
            <Link key={tool.path} to={tool.path} className={styles.tool}>
              <span className={styles.toolIcon}><tool.icon size={23} strokeWidth={1.8} aria-hidden /></span>
              <div>
                <h2>{tool.label}</h2>
                <span>{tool.description}</span>
              </div>
              <ArrowUpRight size={16} aria-hidden />
            </Link>
          ))}
        </motion.section>

        <motion.section className={styles.gallery} variants={fadeUp} aria-label="项目画廊">
          <div className={styles.galleryHeader}>
            <div className={styles.galleryHeading}>
              <h2 className={styles.galleryTitle}>项目画廊</h2>
              {!projects.isError && <span className={styles.galleryCount} aria-live="polite">
                {projects.isPending ? "加载中…" : keyword ? `${visibleItems.length} / ${items.length}` : items.length}
              </span>}
            </div>
            <div className={styles.galleryActions}>
              {items.length > 0 && (
                <Input allowClear prefix={<Search size={15} />} placeholder="搜索项目或类目" aria-label="搜索项目或类目"
                  value={search} onChange={(event) => setSearch(event.target.value)} />
              )}
              <Button icon={<Archive size={15} />} onClick={() => setArchiveOpen(true)}>
                已归档{archivedItems.length > 0 ? ` ${archivedItems.length}` : ""}
              </Button>
              {items.length > 0 && (
                <div className={styles.view} role="group" aria-label="项目视图">
                  <button type="button" aria-label="网格视图" aria-pressed={!listView} onClick={() => setListView(false)}>
                    <LayoutGrid size={16} />
                  </button>
                  <button type="button" aria-label="列表视图" aria-pressed={listView} onClick={() => setListView(true)}>
                    <List size={17} />
                  </button>
                </div>
              )}
            </div>
          </div>
          {projects.isError ? (
            <div className={styles.galleryInner}>
              <p className={styles.galleryTitle}>项目列表加载失败</p>
              <p className={styles.galleryHint}>{errorText(projects.error)}</p>
              <Button onClick={() => void projects.refetch()}>重试</Button>
            </div>
          ) : projects.isPending ? (
            <div className={styles.loading} aria-hidden><span /><span /><span /><span /></div>
          ) : empty ? (
            <div className={styles.galleryInner}>
              <Images size={20} strokeWidth={1.5} aria-hidden className={styles.galleryIcon} />
              <p className={styles.galleryTitle}>项目画廊 · 暂无项目</p>
              <p className={styles.galleryHint}>新建项目制作电商套图，或点击「视频生成」创建视频项目。</p>
            </div>
          ) : !visibleItems.length ? (
            <div className={styles.galleryInner}>
              <p className={styles.galleryTitle}>未找到匹配的项目</p>
              <Button type="link" onClick={() => setSearch("")}>清除搜索</Button>
            </div>
          ) : (
            <div className={listView ? styles.list : styles.grid}>
              {visibleItems.map((project) => (
                <ProjectCard key={project.id} project={project} listView={listView}
                  onArchiveChange={(archived) => void changeArchive(project.id, archived)} />
              ))}
            </div>
          )}
        </motion.section>
      </motion.main>

      <Modal
        title={newMode === "tvc" ? "新建视频项目" : "新建电商套图项目"}
        open={Boolean(newMode)}
        onCancel={() => setNewMode(undefined)}
        onOk={() => void create()}
        okText="创建项目"
        cancelText="取消"
        confirmLoading={createProject.isPending}
        okButtonProps={{ disabled: !name.trim() }}
        closable={!createProject.isPending}
        cancelButtonProps={{ disabled: createProject.isPending }}
        mask={{ closable: !createProject.isPending }}
        keyboard={!createProject.isPending}
        destroyOnHidden
      >
        <Input
          autoFocus
          aria-label="项目名称"
          placeholder="输入项目名称"
          value={name}
          maxLength={80}
          showCount
          onChange={(event) => setName(event.target.value)}
          onPressEnter={(event) => {
            if (!event.nativeEvent.isComposing) void create();
          }}
        />
      </Modal>

      <Drawer
        title="已归档项目"
        placement="right"
        size={420}
        open={archiveOpen}
        onClose={() => setArchiveOpen(false)}
        rootClassName={styles.archiveDrawer}
      >
        {archivedProjects.isError ? (
          <div className={styles.galleryInner}>
            <p className={styles.galleryTitle}>归档列表加载失败</p>
            <p className={styles.galleryHint}>{errorText(archivedProjects.error)}</p>
            <Button onClick={() => void archivedProjects.refetch()}>重试</Button>
          </div>
        ) : archivedProjects.isPending ? (
          <div className={styles.galleryInner}><p className={styles.galleryHint}>正在加载归档项目…</p></div>
        ) : archivedItems.length === 0 ? (
          <div className={styles.galleryInner}>
            <Archive size={20} strokeWidth={1.5} aria-hidden className={styles.galleryIcon} />
            <p className={styles.galleryTitle}>暂无归档项目</p>
            <p className={styles.galleryHint}>从项目卡片的更多菜单归档不常用项目。</p>
          </div>
        ) : (
          <div className={styles.archiveGrid}>
            {archivedItems.map((project) => (
              <ProjectCard
                key={project.id}
                project={project}
                onArchiveChange={(archived) => void changeArchive(project.id, archived)}
                onDeleteRequest={() => confirmDelete(project.id, project.name)}
              />
            ))}
          </div>
        )}
      </Drawer>
    </div>
  );
}
