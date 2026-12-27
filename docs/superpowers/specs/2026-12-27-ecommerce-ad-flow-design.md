# FramePilot 电商广告视频创作流设计文档（方案 A）

**日期**：2026-12-27  
**目标仓库**：`EcomGen`（FramePilot，基于现有 P0–P4 编排/知识库/预算/复检能力及本地「广告投放」模块）  
**状态**：待确认（设计评审阶段）

---

## 1. 背景与目标

### 1.1 为什么改造当前视频工作流

当前「视频生成」模式默认落在一个完全空白的自由节点画布（`TvcCanvasStage`），要求电商运营、投手或编导先手动添加素材/剧本/文生图/图生视频节点并连线，才能跑出第一条广告分镜。这与电商团队的高频诉求存在结构性错位：

1. **上手门槛过高**：电商人员心智是「选品 → 定卖点与片型 → 出分镜和前 3 秒钩子变体 → 生成画面/视频 → 送去投流测 A/B」，而不是「连线调试 DAG 节点图」。
2. **品类与广告类型覆盖单一**：现有 `TVC_TEMPLATE_PRESETS` 仅有 3 个偏剧情向预设（`都市生活剧情 · 30s`、`轻喜剧反转 · 30s`、`质感美学大片 · 15s`），无法覆盖信息流爆款带货、卖点实测对比、达人口播 UGC、商品开箱质感片、大促强转化等主流电商广告类型。
3. **A/B 测投裂变链路存在断点**：虽然已有 `cloneTvcAbCut` 与「广告投放」闭环（`delivery.ts` / `Recommendation.tsx` / `PlanReview.tsx`），但：
   - 无法在策划阶段一键生成「1 主版 + 1~2 个不同前 3 秒 Hook 变体」；
   - 现有 `cloneTvcAbCut` 仅在克隆瞬间复制镜头快照，缺少主版镜头到锁定复用镜头的引用同步，导致先建变体再生成主版第 2..N 镜时，变体的复用镜头不会同步拿到新图/新视频；
   - 成片页送往「广告投放」时只带入了当前单个版本（`activeVersion`）的镜头，无法一键打包多个 Hook 版本去建 A/B 测投计划；
   - P3 自动编排抽屉（`CreativeRunPanel`）目前仅挂载在 `TvcCanvasStage` 内，用户在分镜页或策划页无法直接触发带知识库核验与视觉复检的编排流程。

参考 TapNow 在面向商业广告演化出的 **Ads Studio（Product-to-Ad + Hook Multiplier + 多规格适配）+ 底层画布（资产真值锁 / 自由连线）** 双层形态，本次改造采用**方案 A：电商广告流为主视图 + 节点画布退居「专业画布模式」**。

### 1.2 用户已明确的核心诉求

- **核心使用人群**：电商团队（运营、投手、内容编导、电商设计师）。
- **主架构选择**：方案 A——以三步式「电商广告流」作为默认主视图，保留现有节点画布完整能力并作为可随时双向切换的「专业画布模式」。
- **成品目标**：让电商人员可以快速上手，并且能制作各种类型的广告视频（不局限单一剧情片形态）。

### 1.3 目标（Goals）

1. **60 秒出首版分镜与 Hook 矩阵**：电商人员进入「视频生成」后，在「1 广告策划」页选定商品真值图、广告类型、平台/画幅/时长与卖点指令，即可一键生成结构化分镜及可选的前 3 秒 Hook 变体。
2. **覆盖主流电商广告全片型**：内置 6 类高频商业广告片型蓝图 + 1 个完全自由简报模式，每类片型带专属开场结构、节奏分配、景别/运镜建议与台词/字幕风格。
3. **前 3 秒 Hook 裂变与中后段零重复计费**：支持在策划页或分镜页一键生成/裂变多个 Hook 变体（仅替换镜头 1，镜头 2..N 锁定复用主版），并建立主版镜头到锁定变体镜头的自动同步机制——无论先裂变还是先出图/出视频，复用镜头始终零重复生成且画面/视频实时一致。
4. **打通知识库、P3 自动编排与「广告投放」双向闭环**：
   - 在策划页直接展示项目知识库生效事实与禁用红线，并可随时唤起统一的 `CreativeRunPanel`（自动编排、补证/改写、剧本与预算确认、视觉评审与定向修复）；
   - 在成片页支持跨多版本勾选就绪素材，一键带入「广告投放」建多创意 A/B 测投计划；
   - 从「广告投放 → 复盘」点「回工作台生成下一版」返回时，在策划页和分镜页均提供一键「按复盘建议生成新 Hook 对照版」。
5. **双向无损切换「专业画布」**：保留 `TvcCanvasStage` 100% 功能，且在广告流中生成的版本、资产锚点与 Hook 分支自动同步为结构清晰的画布节点与边，切入专业画布即可直接精细调参、增删节点或连线，切回广告流不丢数据。

### 1.4 非目标与反目标（Non-Goals & Anti-Goals）

**非目标（Non-Goals，本阶段不做）**：
- **不做后端 FFmpeg 完整成片拼接合成**：本阶段交付仍以三轨时间轴预览、单镜 MP4、SRT 字幕、交付清单 JSON 与一键送「广告投放」为准，完整成片拼接作为后续独立阶段扩展（见第 7 节「我们的决策」）。
- **不新增或改动后端数据库表结构与 OpenAPI 契约**：完全复用现有 `/api/v1/projects/:projectId/canvas-jobs`、`/creative-runs`、`/knowledge-documents`、`/models`、`/providers` 等已验证接口，不破坏 P0–P5 契约与测试。
- **不做真实付费模型自动调用**：所有付费生图、图生视频、编排执行前仍严格保留人工确认门禁（预算/次数确认），本地模板起稿明确标识为草稿，绝不用定时器伪造 AI 成功。

**反目标（Anti-Goals，明确禁止）**：
- 禁止让首次进入「视频生成」的电商人员面对空白画布和「0 节点 · 0 连线」。
- 禁止对已锁定复用的镜头（`locked: true`）触发重复生图或图生视频计费。
- 禁止破坏旧版 `localStorage` `schemaVersion: 3` 项目的读取，或破坏 `?mode=tvc&view=canvas` 等深链接。
- 禁止修改或删除用户现有的「广告投放」页面及 `delivery.ts` 既有媒体 ID 契约（`clip:<versionId>:<shotId>`）。

---

## 2. 约束与既有边界

| 边界 | 约束说明 |
| --- | --- |
| 本地状态持久化 | 保持 `ProjectTvcState.schemaVersion === 3` 与 `yingce:tvc-workbench:v3:<projectId>` 存储键不变；所有新增字段均为可选增量字段，旧项目打开自动兼容并补齐缺省值。 |
| 服务端 P0–P4 能力 | 保持 `CreativeRunPanel`、`KnowledgeBaseDrawer`、`/creative-runs` 快照/确认/修复/放行语义不变；通过将 `CreativeRunPanel` 提升到 `WorkbenchPage` 层级挂载，使广告流三阶段与专业画布共享同一个编排抽屉。 |
| 广告投放契约 | 保持 `delivery.ts` 的 `projectCreatives(detail)` 读取逻辑与 `clip:<versionId>:<shotId>`、`?mode=tvc&view=synthesis&delivery=1&media=...`、`?mode=tvc&view=shots&review=<planId>` 路由约定完全兼容。 |
| 电商套图模式（`kv`） | 保持「电商套图」的 `setup / storyboard / results` 全流程不受影响。从「配置页 → 用此商品生成视频」切入 `brief`；从「结果页 → 选图生成视频」携带已选成图切入 `shots`。 |
| 现有测试基线 | `tvcWorkbench.test.tsx` 中默认进入视频模式从 `canvas` 改为 `brief` 的交互需同步更新测试断言，同时保留 `?mode=tvc&view=canvas` 及从顶栏切入「专业画布」的全部画布回归测试；`framepilotWorkbench.test.tsx`、`AdsPage.test.tsx` 需全量通过。 |

---

## 3. 备选方案权衡

我们在前期头脑风暴中评估了三种架构路线，最终确定采用**方案 A**：

| 方案 | 核心做法 | 优点 | 缺点 / 取舍理由 |
| --- | --- | --- | --- |
| **方案 A（已选定）**：电商广告流主视图 + 专业画布模式 | 默认展示三步线性流（`广告策划 → 分镜与变体 → 成片与投放`），顶栏提供「专业画布」一键切入现有 `TvcCanvasStage`，底层共享同一份 `ProjectTvcState` 与后端能力 | 兼顾电商新手 0 学习成本与资深编导/技术用户的复杂多分支自由控图；对现有 P0–P4 和 `广告投放` 改造成本最低、复用度最高 | 需维护表单流与画布图节点的双向同步规则（见 5.5 节） |
| **方案 B**：模板化节点画布（保留画布主视图，进门弹模板） | 仍以画布为主界面，仅用开局模板弹窗生成节点 | 改动量最小 | 电商团队在日常改文案、切 Hook 变体、批量出图、看三轨预览时仍需反复缩放拖拽节点，不适合日常高频批量出片 |
| **方案 C**：纯表单流，彻底隐藏/移除节点画布 | 删除或下线 `TvcCanvasStage` | 界面最简单 | 丧失自由多图参考连线、跨分支共享素材图与精细单节点调试能力，且浪费已完成的画布/P0–P4 投入 |

---

## 4. 信息架构与导航路由

### 4.1 视图定义与 `StageBar`

更新 `apps/web/src/lib/stages.ts`：

- `TVC_FLOW_VIEWS = ["brief", "shots", "synthesis"] as const`（主流程三步，渲染在 `StageBar` 中）：
  1. `brief` — **1 广告策划**（选品、选片型、定规格/Hook 数量、填卖点与知识库核验、触发生成）
  2. `shots` — **2 分镜与变体**（Hook 变体矩阵对比与裂变、逐镜文案/画面/运镜/合规校验、批量或单镜生图）
  3. `synthesis` — **3 成片与投放**（多版本三轨预览、镜头视频队列、交付清单与人工放行、多版本一键送「广告投放」）
- `TVC_VIEWS = ["brief", "shots", "synthesis", "canvas"] as const`（完整合法 `view` 枚举，`canvas` 为**专业画布模式**）。
- **`StageBar` 渲染规则**：
  - `mode="tvc"` 时，`StageBar` 仅展示 `TVC_FLOW_VIEWS` 三个步骤（`1 广告策划`、`2 分镜与变体`、`3 成片与投放`），不把「专业画布」塞进线性进度条。
  - 在 `WorkbenchPage` 的 `projectBar` 右侧工具区（`知识库` 按钮旁），当 `mode === "tvc"` 时新增两个清晰的模式/工具按钮：
    - **「自动编排」按钮**：打开提升至 `WorkbenchPage` 的 `CreativeRunPanel` 抽屉（带待处理状态角标，例如有 `AWAITING_CONFIRMATION` / `AWAITING_EVIDENCE` 运行时高亮提示）；
    - **「专业画布」切换按钮**（`aria-pressed={tvcView === "canvas"}`）：未在画布时点击切入 `view=canvas`（进入前自动执行 `syncTvcStateToCanvasGraph` 确保画布与最新分镜同步）；已在画布时显示高亮态，点击（或点击 `StageBar` 任意步骤）即可返回广告流（默认返回上一次停留的广告流步骤，初始为 `brief` 或有镜头时为 `shots`）。

### 4.2 URL 路由与向后兼容规则

| 入口 URL / 操作 | 行为 |
| --- | --- |
| `?mode=tvc`（无 `view`） | `parseTvcView(rawView, "brief")` → 默认进入 **`brief`（广告策划）**。 |
| `?mode=tvc&view=brief` | 进入广告策划页。 |
| `?mode=tvc&view=shots` | 进入分镜与变体页（含 `?mode=tvc&view=shots&review=<planId>` 复盘回跳）。 |
| `?mode=tvc&view=synthesis` | 进入成片与投放页。 |
| `?mode=tvc&view=canvas` | 直接进入**专业画布模式**（`TvcCanvasStage`），完全兼容已有书签与画布测试用例。 |
| 历史别名 `view=shotlist` | 映射到 `brief`；`view=script` / `view=keyframes` 映射到 `shots`；`view=video` 映射到 `synthesis`。 |
| 从「电商套图 → 配置」点「用此商品生成视频」 | 切到 `mode=tvc&view=brief`。 |
| 从「电商套图 → 结果」选中成图点「用已选成图生成视频」 | 调用 `createInitialTvcState(project, selectedOutputIds)` 后切到 `mode=tvc&view=shots`（已自带选中的首帧画面，避免让用户重选）。 |
| 从「专业画布」内点「返回广告流」或点击 `StageBar` | 切回对应广告流阶段，保留所有画布编辑结果。 |

### 4.3 `TvcStageProgress` 完成态判定

更新 `completedTvcViews`（`stages.ts`）：
- `briefReady`：`active.shots.length > 0`（已产出至少 1 个镜头分镜）
- `shotsReady`：`active.shots.length > 0 && active.shots.every(s => s.frame.status === "READY")`
- `synthesisReady`：`active.shots.length > 0 && active.shots.every(s => Boolean(s.videoUrl)) || Boolean(tvcState.lastExportedAt)`

---

## 5. 详细模块设计

### 5.1 广告片型体系与 Hook 裂变规则（`tvcStore.ts` 扩展）

#### A. 6 大电商广告片型 + 自由简报（`AD_ARCHETYPES`）

为满足「能制作各种类型的广告视频」，新增 `AD_ARCHETYPES`（并保留原有 `TVC_TEMPLATE_PRESETS` 导出兼容专业画布）：

| `id` (`AdArchetypeId`) | 名称 | 适用场景 | 默认平台 / 画幅 / 时长 | 镜头结构骨架（4 镜基准，按 15s / 30s / 60s 动态缩放时长） | 默认风格 (`TvcStyle`) |
| --- | --- | --- | --- | --- | --- |
| `pain-reversal` | 痛点反转带货 | 信息流爆款投流、强点击转化 | 抖音 · 9:16 · 15s | 镜1 强痛点反差钩子(3–4s) → 镜2 商品登场化解痛点(4s) → 镜3 核心卖点特写实证(4s) → 镜4 利益点+行动号召(3–4s) | `轻喜剧反转` |
| `feature-proof` | 卖点实测对比 | 3C/家电/功能日百信任转化 | 抖音 · 9:16 · 15s | 镜1 结果前置/直观对比开场(4s) → 镜2 核心参数/场景实测(4s) → 镜3 工艺与细节微距(4s) → 镜4 结论复述+引导(3s) | `真实纪实` |
| `ugc-oral` | 达人口播种草 | 小红书/抖音真人感种草、降低广告感 | 小红书 · 9:16 · 30s | 镜1 真人直视镜头强提问(4–5s) → 镜2 日常真实使用演示(8–9s) → 镜3 细节上身/上手特写(8–9s) → 镜4 口播总结+引导点击(7–8s) | `温暖生活` |
| `scene-drama` | 场景生活剧情 | 抖音/视频号短剧软植入、高完播 | 视频号 / 全平台 · 9:16 · 30s | 镜1 都市/通勤/居家冲突开场(7s) → 镜2 情绪转折与商品切入(8s) → 镜3 沉浸体验高潮画面(8s) → 镜4 品牌态度落版(7s) | `都市剧情` |
| `product-film` | 商品质感大片 | 详情页主图视频、品牌宣发、新品发布 | 抖音 · 1:1 或 16:9 · 15s | 镜1 极简光影轮廓揭示(4s) → 镜2 材质与工艺微距推镜(4s) → 镜3 氛围场景定格(4s) → 镜4 品牌 Slogan 落版(3s) | `电影质感` |
| `promo-convert` | 大促强转化 | 618/双11/直播间引流、强利益点成交 | 抖音 · 9:16 · 15s | 镜1 视觉冲击+核心卖点亮牌(4s) → 镜2 多场景高频切镜展示(4s) → 镜3 核心优势特写背书(4s) → 镜4 强行动号召收口(3s) | `轻喜剧反转` |
| `custom-brief` | 自定义自由简报 | 任意定制脚本与特殊创意需求 | 继承当前设置（默认 抖音 · 9:16 · 15s） | 按用户简报与目标时长生成 3–6 镜通用结构（单镜默认 4–15s，贴合 P4 剧本业务规则） | 继承当前设置 |

> **时长合规对齐（衔接 P4 规则）**：15s 默认采用 3 镜（`4 + 5 + 6 = 15s`）或 4 镜模板（单镜不低于 4s，如 `4 + 4 + 4 + 4 = 16s` 或 3 镜 `4 + 5 + 6 = 15s`；当严格目标为 15s 时采用 3 镜 `4 + 5 + 6` 严格满足 P4 `1~8 镜、单镜 4~15s` 约束！30s 采用 4 镜 `6 + 8 + 8 + 8 = 30s`；60s 采用 6 镜 `8 + 10 + 10 + 10 + 12 + 10 = 60s`）。

#### B. Hook 裂变风格预设（`HOOK_STYLE_PRESETS`）

支持 4 种高频前 3 秒 Hook 策略（对应 `HookStyleId`）：
1. `pain-question`（**痛点反问 Hook**）— 以高频吐槽/痛点提问直击受众（如「通勤太吵总听不清？」）。
2. `visual-contrast`（**视觉反差 Hook**）— 对比旧体验与商品瞬间改变的强画面反差。
3. `result-first`（**结果前置 Hook**）— 开场第 1 秒直接给出高质感商品特写与最核心核实卖点。
4. `benefit-direct`（**利益点直给 Hook**）— 直接抛出受众关心的实用收益与场景价值（严格避开禁用极限词）。

---

### 5.2 阶段一：广告策划页（`TvcBriefStage.tsx`，新增组件）

定位：电商人员打开「视频生成」后看到的**唯一主入口**，两栏结构（桌面端左 340px 资产真值栏 + 右自适应策划工作区；窄屏自动单列堆叠）。

#### 左侧栏：资产真值锚点区（Asset Ground-Truth Anchor）
1. **商品真值图（必看核心，遵循单节点最多 6 张参考图硬上限）**：
   - 自动汇总当前项目的 `detail.assets`（图片类）与 `detail.outputs`（电商套图成图），展示缩略图网格，支持单选/多选作为核心商品参考图，默认自动勾选第一张商品主图。
   - **与后端 6 图上限对齐**：后端契约（`CanvasJobInput.references` `maxItems: 6` 与 `MAX_CANVAS_NODE_REFERENCES = 6`）限制单个节点上游最多 6 张参考图。当绑定了带定妆照/参考人脸的模特时，该模特将占用 1 个参考图位（`material[actor]`），此时商品参考图上限自动收紧为 **5 张**（总计 `5 商品 + 1 模特 = 6`）；若之前已勾选 6 张商品图再绑定模特，自动保留前 5 张并弹轻量提示告知。未绑定带图模特时商品图上限为 **6 张**。
   - 提供快捷 **「上传商品图」** 按钮（复用 `useUploadAsset` 上传 `PRODUCT` 资产，上传后在未达上限时自动选中）。
2. **出镜人物 / 模特（可选）**：
   - 读取 `useModels()` 全局模特库，可一键绑定或取消绑定模特作为主角（自动同步 `state.characters`），也可选择「纯商品不出镜」。
   - 当所选模特包含 `selectedPortrait` 或 `hasReferenceFace` 时，在画布第 0 列生成带 `reference: { kind: "portrait" | "face", id }` 的 `material`（`materialRole: "actor"`）节点，使视觉/生图模型真正看到模特外观；若所选模特暂无图片，则生成纯文本 `cast` 节点（不占用 6 张参考图位）。
3. **品牌知识库与合规红线摘要卡片**：
   - 读取 `useKnowledgeDocuments(detail.id)` 与 `detail.verifiedFacts` / `detail.prohibitedClaims`。
   - 紧凑展示：生效资料份数、已确认卖点标签（点击可一键插入下方创意简报）、禁用红线提示（如「全网第一」），并提供 **「管理知识库」** 按钮打开 `KnowledgeBaseDrawer`。

#### 右侧区：广告策划工作台（Campaign Builder）
1. **复盘回跳引导条（条件展示）**：
   - 当 URL 带 `?review=<planId>` 且命中本地 `reviewPlan` 时，顶部展示突出建议卡片，显示该计划的复盘结论与 `suggestion(reviewPlan.report)`，提供一键按钮 **「带入复盘建议并预选双 Hook 对照」**——自动将优化方向写入简报并把 Hook 数量切换为 `2`（主版 + 复盘对照 Hook）。
2. **第 1 步：选广告类型（片型画廊）**：
   - 展示 6 类电商广告片型卡片 + 1 张「自定义自由简报」卡片（含片型名、1 句适用场景、默认时长/画幅角标）。
   - 点选片型自动联动默认平台/画幅/时长/风格，但用户随时可手动覆写。
3. **第 2 步：投放规格与 Hook 变体数量**：
   - **投放平台**：`抖音` / `小红书` / `快手` / `视频号 / 全平台`
   - **画幅比例**：`9:16` / `16:9` / `1:1`
   - **目标时长**：`15s` / `30s` / `60s`
   - **同时产出 Hook 版本数**：
     - `1 版（仅主推版）`
     - `2 版（主版 + 1 个 A/B 对照 Hook）`（默认推荐选中？**不，默认选 `1 版`，让新手最简心智，同时把 `2 版（A/B 测投推荐）` 和 `3 版（三开场矩阵）` 放在分段选择器里一键切换**）
     - 选择 2 或 3 版时，下方展开对应变体的 Hook 风格标签（可点选更换，如「痛点反问」「结果前置」），并明确提示 **「镜头 2 及后续默认锁定复用主版，不重复计费」**。
4. **第 3 步：卖点与创意指令**：
   - 多行输入框（`aria-label="广告卖点与创意要求"`），给出基于当前片型的 placeholder 与 3 个可点选卖点芯片（优先取项目 `verifiedFacts` 或知识库事实）。
5. **底部生成操作栏（双模式 + 明确状态反馈）**：
   - **可编辑模型与预算条**：在底部操作栏上方提供紧凑可编辑的 **编剧模型 / 生图模型 / 视频模型** 下拉选择器（数据来源 `canvasModels(providers, detail)`）及 **单次预算上限（元，可选）** 输入框，修改后持久化到 `state.brief.preferredModels` 与 `state.brief.budgetCapCents`，并作为 `useCanvasRunner` 和 `CreativeRunPanel` 的统一初始值（无需在两处重复选模型）；若任一必需模型未配置，显示「去设置模型」链接触发 `onOpenSettings()`。
   - **主操作按钮 1：「AI 生成广告脚本并进入分镜」**（当存在可用编剧模型时为 `type="primary"`）：
     - 发起 **1 次** 真实后端 `POST /projects/:projectId/canvas-jobs`（`kind: "script"`，附带合计不超过 6 张的已选商品/模特 `references`、平台、比例、目标时长与片型结构化提示词），完成后通过 `GET /canvas-jobs/:jobId/script` 取回脚本并写入主版分镜（`draftSource: "AI_SCRIPT"`）。
     - 若用户选择了 `2` 或 `3` 个 Hook 版本，则在主版落盘后**同步通过本地确定性规则 `createHookVariant`** 立即派生其余 1–2 个 Hook 变体（仅改写镜头 1 开场视角与文案，镜头 2..N 锁定复用主版 `reusedFromShotId`），且这些派生变体明确标记 `draftSource: "HOOK_TEMPLATE"`（界面展示 `Hook 模板草稿` 徽章，不额外触发隐藏的 LLM 计费，也绝不把模板改写冒充为 AI 生成）。同步更新画布图并跳转到 `view=shots`。
     - 若后端服务不可达 / Redis 未启动 / 编剧模型未配置，弹出明确错误提示并引导用户「检查服务/模型设置」或改用右侧「快速套用电商结构草稿」，**绝不静默伪造成功**。
   - **操作按钮 2：「启动 AI 自动编排（含知识库核验与复检）」**：
     - 先将当前策划页配置（brief、商品/模特参考、所选模型、预算上限，以及待派生的 `pendingHookPlan`）写入 `state` 并补齐当前分支根节点与参考图锚点，然后**打开已预填参数的 `CreativeRunPanel` 抽屉**（不静默直接调用 `POST /creative-runs`，让用户核对可选的 `productId`/`brandId`/Embedding/视觉评审模型后再显式点击「运行分支」）。
     - 由于后端 `CreativeRun` 为单分支运行，编排将在当前主版上完成证据检索、确认与生成；当用户在 `CreativeRunPanel` 点击「写回画布分镜」时，若 `pendingHookPlan.count > 1`，自动为主版同步派生对应的 Hook 变体并清空 `pendingHookPlan`。
   - **操作按钮 3：「快速套用电商结构草稿」**（零等待本地结构化起稿，未配置编剧模型时自动成为 `type="primary"`）：
     - 调用纯函数 `aiPlanAdCampaign(detail, state, options, models)` 立即生成符合所选片型、时长、平台和 Hook 数量的分镜草稿（主版标示 `draftSource: "TEMPLATE"`「模板草稿」，子 Hook 标示 `draftSource: "HOOK_TEMPLATE"`），同步更新画布图并跳转 `view=shots`。
   - **已有分镜时的多主版与覆盖保护规则**：
     - 项目允许存在**多个独立主版本（`isMaster: true`）**，每个主版本自带独立规格快照（`platform`、`aspectRatio`、`targetDurationSec`、`archetypeId`）并管辖各自通过 `parentVersionId` 派生出的 Hook 变体。
     - 当项目已有分镜时，点击「AI 生成」或「套用草稿」弹出确认对话框，提供两个清晰选项：
       1. **「保留原稿，新建主版本」（默认推荐）**：新增一个 `isMaster: true` 版本（及对应新 Hook 子版本），原主版与原 Hook 变体完整保留，画布执行**增量追加泳道**（不覆盖原画布手工排版）。
       2. **「覆盖当前主版本分镜」**：定位当前选中版本所属的主版并替换其镜头；该旧主版原先派生出的所有 Hook 子版本**自动解绑为独立历史版本**（`parentVersionId: undefined`、`reusedFromShotId: undefined`、`locked: false`，保留其原有画面与视频快照不丢失），再按本次选择的 Hook 数量为新主版派生新变体。

---

### 5.3 阶段二：分镜与变体页升级（`TvcShotsStage.tsx`）

在保留现有 `TvcShotsStage` 全部能力（逐镜编辑、换图、单镜/批量生图、合规红线拦截、AI 合规改写、证据原文点击高亮、锁镜/排序/删镜）的基础上，升级为电商团队高频使用的**「分镜 + Hook 变体工作台」**：

1. **顶部 Hook 变体对比条（Hook Variant Strip）**：
   - 将原有的纯文字 `versionTabs` 升级为视觉化的 **变体卡片条**：每张变体卡显示：
     - 镜头 1 首帧缩略图（未生图时显示占位图）；
     - 版本名 + 来源徽章（`主版` / `Hook 变体` / `模板草稿` / `AI 脚本`）；
     - 镜头 1 开场台词/字幕摘要（最多 1 行截断）与 Hook 风格标签（如「痛点反问」）；
     - 画面就绪度（如 `画面 3/3`）与复用省费提示（如 `复用 2 镜`）。
   - 右侧提供 **「+ 裂变新 Hook」** 下拉/弹窗按钮（保留快捷一键默认裂变，也支持选择 4 种 Hook 风格之一），定位当前版本所属的主版（若当前为主版则以自身为源，若当前为子变体则取其 `parentVersionId` 主版），调用纯函数 `createHookVariant(...)` 同步创建新版本（`draftSource: "HOOK_TEMPLATE"`，不发起额外 LLM 调用），自动改写镜头 1 开场画面与台词，并锁定镜头 2..N（写入 `reusedFromShotId` 指向该主版对应镜头 ID）。
   - 同时保留「回到策划改片型」按钮与「打开自动编排 / 视觉复检」快捷入口。
2. **复盘建议一键落地（`reviewPlan` 联动）**：
   - 当 `WorkbenchPage` 传入 `reviewPlan` 时，在 `TvcShotsStage` 顶部条提供快捷按钮 **「按复盘建议裂变新 Hook 镜头 1」**：基于当前主版同步调用 `createHookVariant` 新建一个对照变体（标记 `draftSource: "REVIEW_TEMPLATE"`「复盘草稿」），将 `reviewPlan.note || suggestion(reviewPlan.report)` 注入镜头 1 的开场画面与台词改写指令，同时锁定镜头 2..N 复用主版，不触发隐藏付费调用。
3. **主版与锁定变体的自动同步提示**：
   - 在变体卡的锁定镜头（`shot.locked && shot.reusedFromShotId`）上明确展示 **「同步复用主版镜头 #N · 零重复计费」**，并提供「解锁为独立镜头」按钮（解锁后清除 `reusedFromShotId`，之后独立编辑与计费）。
   - 当用户在主版生成画面、替换首帧或修改第 2..N 镜内容时，通过 `syncMasterBodyToLockedVariants(state)` 自动刷新所有关联子变体中处于 `locked === true` 状态的对应镜头，无需手动重复操作。
4. **批量生图确认窗升级**：
   - 点击「生成全部画面」时，弹窗明确列出：「本次将生成 **X** 张未锁定镜头画面，跳过 **Y** 张复用/锁定镜头，预计调用次数 X 次」，避免意外计费。
5. **空白态优化**：
   - 当 `activeVersion.shots.length === 0` 时，提供 **「去广告策划选片型（推荐）」** 按钮跳回 `brief`，同时保留现有的「快速套用模板」和「手动添加镜头 1」按钮，保证向后兼容。

---

### 5.4 阶段三：成片与投放页升级（`TvcSynthesisStage.tsx`）

保留现有三轨时间轴、`TvcPreviewPlayer`、逐镜视频生成队列、交付清单与未通过镜头人工放行门禁、SRT & JSON 导出功能，新增两项电商转化核心升级：

1. **多版本一键打包送「广告投放」（A/B Delivery Pack）**：
   - 新增 **「多版本投放打包」** 面板（位于交付清单下方，替代原先单一版本的简单引导条）：
     - 列出当前项目全部版本（按主版 + Hook 变体排列），每个版本显示：就绪视频镜头数（如 `3/3 就绪`）、规格角标（平台/画幅/时长）、是否存在未通过评审/待复核/过期镜头，以及版本勾选框与可展开的单镜勾选列表。
     - **智能去重默认勾选规则**（适配 `delivery.ts` / `PlanEditor` 每条选中素材 × 账户生成 1 条计划的机制）：
       - 对 Hook 子变体中通过 `reusedFromShotId` 锁定复用主版视频的镜头，**默认不勾选**（避免主版中后段同一段 MP4 被重复建成多条冗余投放计划），且标记「复用主版」；
       - 当存在 2 个及以上可投放版本时，默认开启 **「开场 Hook A/B 对照模式（每版选镜头 1）」**——勾选版本 A + Hook B + Hook C 将精确带入 `?media=clip:<vA>:<s1>&media=clip:<vB>:<s1>&media=clip:<vC>:<s1>`，进入 `PlanEditor` 正好产出 3 条干净的 A/B 测投计划；用户也可随时切换为「自定义单镜勾选」增选其他非复用就绪镜头。
     - **未通过评审 / 过期 / 待复核镜头硬拦截规则**：
       - 对标记 `staleVideo` 或 `reviewRequired` 的镜头（`delivery.ts` 同样会自动过滤），以及在最近对应分支 `CreativeRun`（含 `reusedFromShotId` 指向的主版镜头）中最新视觉评审结论为 `NEEDS_REPAIR` / `NEEDS_MANUAL_REVIEW` 且尚未经 `APPROVE_DELIVERY` 人工放行的镜头，在投放打包区**强制禁用不可勾选**（`disabled`），并展示原因徽章（`视觉评审未通过` / `视频已过期` / `资料待复核`）与快捷跳转按钮（打开自动编排修复或前往导出弹窗人工放行）。
     - 主行动按钮：**「带已选 N 个素材新建 A/B 投放计划」**，点击跳转 `?mode=tvc&view=synthesis&delivery=1&media=clip:...`，直接打开嵌入式 `Recommendation` / `PlanEditor` 并预选所有勾选素材。
     - 若当前尚无任何可投放视频镜头，主按钮置灰并给出清晰提示，同时提供次按钮「直接去广告投放（可使用项目套图）」。
2. **复用镜头状态透明化**：
   - 在 Hook 变体的视频队列中，已同步主版 `videoUrl` 的锁定镜头直接显示「已复用主版视频 · 可播放/可下载」而非灰色空壳；若主版该镜头尚未生成视频，则显示「等待主版镜头 #N 生成视频」并提供快捷按钮「切到主版生成」。

---

### 5.5 专业画布模式与双向数据同步机制

#### A. 保持单一事实来源（Single Source of Truth）

- `ProjectTvcState` 仍是广告流与专业画布共享的唯一本地工作台状态：
  - `brief`、`characters`、`versions`（含每个版本的 `branchId`、`shots`）承载业务分镜与 Hook 变体；
  - `graphNodes`、`graphEdges` 承载专业画布的拓扑与坐标。
- **关键不变量**：
  1. `version.branchId` 唯一标识一条创意分支；
  2. 镜头在单版本内以 `shot.id`（`shotId`）为稳定主键，锁定复用镜头以 `shot.reusedFromShotId` 指向主版镜头 ID；
  3. 当用户修改镜头内容、画面或视频时，统一通过 `syncMasterBodyToLockedVariants(state)` 保持主版 → 锁定变体一致。

#### B. 广告流 → 专业画布同步（`syncTvcStateToCanvasGraph`）与跨分支操作规则

为了避免用户从广告流切入「专业画布」看到旧图或空白图，同时严格保护用户在专业画布里手工拖拽/连线的自定义拓扑、并避免「清空画布」后被错误复活，定义明确的同步模式 `syncTvcStateToCanvasGraph(state, detail, mode: "replace" | "append")`：

1. **何时全量重建布局（`mode = "replace"`）**：仅在以下两种场景触发：
   - 用户在策划页显式选择了 **「覆盖当前主版本分镜」**（且当前仅剩被覆盖的该分支，若存在其他保留版本则仅重排被覆盖分支并保留其他分支）；或
   - 项目的 `graphNodes.length === 0`、至少一个版本存在镜头、且 `state.canvasClearedByUser !== true`（首次从广告流建好分镜切入专业画布）。
   - 横向泳道布局规则：
     - 第 0 列（共享资产锚点，无 `branchId`）：选中的商品参考图（`material[product]`）与带图模特（`material[actor]`，合计不超过 6 个参考图节点；无图模特用文本 `cast` 节点）；
     - 第 1 列（分支剧本根节点，每条版本各 1 个 `prompt` 节点，带 `version.branchId`）：连接自共享资产锚点；
     - 第 2 列（`text2img`）与第 3 列（`img2vid`）：主版渲染全部镜头；子 Hook 变体仅为**非锁定镜头**（如镜头 1）创建独立 `text2img`/`img2vid` 节点，避免画布节点爆炸；
     - 第 4 列（`output` 成片节点）：**每条版本泳道各自拥有 1 个带 `branchId` 的 `output` 节点**（如 `成片 · 版本 A（主推）`），点击该节点的「去成片」会自动将 `activeVersionId` 切换至该版本后跳转 `view=synthesis`。
2. **何时增量补齐（`mode = "append"`，严格保护手工画布）**：
   - 在策划页选择 **「保留原稿，新建主版本」**、在分镜页点击 **「+ 裂变新 Hook」** 或编辑分镜、以及从顶栏切换进 **「专业画布」**（且已有 `graphNodes`）时，一律执行增量同步：
   - 保留全部已有节点的 `(x, y)` 坐标与自定义连线；
   - 同步已关联 `shotId` 节点的 `prompt`、`previewUrl`、`status`、`durationSec`、`model`；
   - 仅为画布中尚不存在的新增版本泳道或新增非锁定镜头在 `maxExistingY + 260` 下方空白区域追加节点与连线。
3. **「清空画布」防复活与跨分支节点定位**：
   - 在 `TvcCanvasStage` 点击 **「清空画布」** 时，清空 `graphNodes`、`graphEdges` 与当前 `activeVersion.shots`（保持既有画布测试兼容），并置 `canvasClearedByUser: true`；在 `canvasClearedByUser === true` 期间，留在或切回画布**不会**自动从其他版本复活节点（空画布上可提供手动按钮「从分镜重新同步画布」）。当用户在广告流新建/生成分镜或裂变 Hook 时自动重置 `canvasClearedByUser: false`。
   - **跨版本节点/镜头读写**：重构 `TvcCanvasStage` 与 `useCanvasRunner` 的 `updateCanvasShot`，改为按 `shotId` 跨全部 `state.versions` 定位所属版本与镜头（不再硬编码只查 `state.activeVersionId`），并在更新主版镜头后自动调用 `syncMasterBodyToLockedVariants`，同时按镜头所属版本的 `aspectRatio`/`platform`（回退 `state.brief`）构造请求与预览比例。

#### C. `ProjectTvcState` 增量类型定义（保持 `schemaVersion: 3`）

```ts
export type AdArchetypeId =
  | "pain-reversal"
  | "feature-proof"
  | "ugc-oral"
  | "scene-drama"
  | "product-film"
  | "promo-convert"
  | "custom-brief";

export type HookStyleId =
  | "pain-question"
  | "visual-contrast"
  | "result-first"
  | "benefit-direct";

// 增量可选字段（100% 兼容现有 schemaVersion: 3 数据）：
// ProjectTvcState 新增可选字段：
//   canvasClearedByUser?: boolean; // 防止「清空画布」后被自动同步复活
//
// TvcBrief 新增可选字段：
//   archetypeId?: AdArchetypeId;
//   selectedProductRefs?: Array<{ kind: "asset" | "output"; id: string }>;
//   preferredModels?: { script?: string; image?: string; video?: string };
//   budgetCapCents?: number | null;
//   pendingHookPlan?: { count: 1 | 2 | 3; styles: HookStyleId[] };
//
// TvcShot 新增可选字段：
//   reusedFromShotId?: string; // 指向主版镜头 ID，locked=true 时随主版同步
//
// TvcVersion 新增可选字段：
//   isMaster?: boolean;
//   hookStyle?: HookStyleId;
//   draftSource?: "AI_RUN" | "AI_SCRIPT" | "TEMPLATE" | "HOOK_TEMPLATE" | "REVIEW_TEMPLATE";
//   // 每版本独立规格覆写（读取时回退至 state.brief，避免多主版混投互相污染画幅/平台）：
//   platform?: TvcPlatform;
//   aspectRatio?: TvcAspectRatio;
//   targetDurationSec?: TvcDuration;
//   archetypeId?: AdArchetypeId;
```

#### D. `CreativeRunPanel` 提升至 `WorkbenchPage`

- 将 `CreativeRunPanel` 从 `TvcCanvasStage.tsx` 内提取并挂载到 `WorkbenchPage.tsx`（与 `KnowledgeBaseDrawer` 并列），由 `WorkbenchPage` 统一管理 `runPanelOpen` 状态与 `onOpenRunPanel` 回调：
  - `projectBar`（`mode === "tvc"` 时）增加「自动编排」入口按钮；
  - `TvcBriefStage`、`TvcShotsStage`、`TvcCanvasStage` 均可直接调用 `onOpenRunPanel()` 打开同一抽屉；
  - `TvcCanvasStage` 原有顶部「自动编排」按钮保留并改为调用 `onOpenRunPanel()`，确保既有画布交互和 `framepilotWorkbench.test.tsx` 100% 兼容。
  - `CreativeRunPanel` 写回画布（`onApplyRunToCanvas`）时，同样调用 `syncMasterBodyToLockedVariants` 确保复用变体同步更新。

---

## 6. 关键边界与异常处理

| 场景 | 预期行为 |
| --- | --- |
| **项目尚未上传商品图** | 策划页左侧明确显示「未上传商品图」提示与上传按钮；允许继续生成分镜文本草稿，但在生图/视频或触发自动编排时提示补充商品参考图以防商品外观走样。 |
| **未配置编剧/生图/视频模型** | 策划页清晰展示缺失的模型类型与「去设置模型」按钮；「快速套用电商结构草稿」依然可用，让电商人员可先完成分镜编排与文案评审，配置好模型后随时补生成。 |
| **后端 API / Worker 队列未启动或请求失败** | 点击「AI 生成广告脚本」后捕获错误，通过 `notification.error` 显示具体失败原因，并在界面给出「重试」或「先用电商模板草稿继续」两个动作；**绝不静默切换或假装 AI 成功**。 |
| **旧项目（无 `archetypeId` / `reusedFromShotId` / `isMaster`）打开** | `loadProjectTvcState` 自动识别：若 `versions[0]` 无 `isMaster` 则默认为 `isMaster: true`；若已有子版本（`parentVersionId` 存在）且按索引对应锁定镜头，按位置回填 `reusedFromShotId`；保留所有原有节点、边和镜头。 |
| **用户删除主版中某个已被子变体复用的镜头** | 子变体中对应的 `reusedFromShotId` 镜头自动解除绑定（`reusedFromShotId: undefined`）但保留自身内容快照，避免子变体莫名丢失镜头。 |
| **合规红线与未通过视觉评审镜头** | 沿用现有硬拦截：含禁用声明不允许直接进入成片页（需先修改或合规改写）；未通过评审（含 `reusedFromShotId` 继承的未通过主版镜头）、视频已过期或资料待复核镜头在成片页打包送「广告投放」时**强制禁用不可勾选**，导出交付包必须人工勾选放行并记录审计说明。 |
| **并发与异步过期回包** | 沿用 `shot.revision` 与 `useCanvasRunner` 的 `activeVersionId` / `AbortController` 检查；切版本或卸载组件时中止轮询，过期结果不覆盖新稿。 |

---

## 7. 我们的决策（供你确认）

因为你把具体实现方案交给我们来定，以下关键产品与架构取舍是**由我们拍板的决策**（并已通过实现视角评审消除了契约与同步歧义），请你在审批本设计时确认是否符合预期（任意一项都可在开工前调整）：

1. **生成引擎采用「双模式并存」**：优先对接真实后端 AI 编剧接口与 P3 自动编排（带知识库证据核验与预算确认），同时提供「快速套用电商结构草稿」按钮作为零等待本地起稿方式并明确标注「模板草稿」徽章。理由：保证无论用户是否已配齐模型和 Redis，电商人员都能立刻上手排出可编辑的广告分镜，同时不伪造 AI 能力。
2. **内置 6 大电商广告片型 + 1 个自由简报模式**：覆盖「痛点反转带货、卖点实测对比、达人口播种草、场景生活剧情、商品质感大片、大促强转化 + 自定义自由简报」。理由：覆盖抖音/小红书/快手/视频号绝大多数电商短视频形态，且仍保留自由创作口子。
3. **Hook 变体采用「主版联动复用 + 同步确定性裂变」机制**：
   - 允许同一项目保留**多个独立主版本**（各带独立平台/画幅/时长规格，例如同时测 9:16 抖音信息流与 1:1 详情页质感大片）；重生成时默认「保留原稿新建主版」，选择覆盖旧主版时将旧 Hook 自动解绑为独立历史版本不丢稿；
   - 裂变出的 Hook B/C 仅改镜头 1（采用本地确定性模板/复盘改写并明确标注 `Hook 模板草稿`/`复盘草稿`，不产生额外隐藏 LLM 计费），镜头 2..N 锁定并引用主版镜头（`reusedFromShotId`），主版生图/生视频后自动同步到所有锁定子变体，实现 0 重复计费。
4. **参考图总量严格遵守后端 6 张硬上限**：绑定带图模特时占用 1 个参考图位（以 `material[actor]` 传给模型），商品参考图上限自动收紧为 5 张（合计 ≤ 6），确保单节点调用与自动编排零 400 报错。
5. **成片页 A/B 投放打包采用「Hook 去重默认勾选 + 评审未通过硬拦截」**：多版本测投时默认每版仅勾选镜头 1（跳过复用中后段，避免同一段 MP4 建成重复计划），且未通过视觉评审/过期/待复核镜头强制禁用不可勾选送投。
6. **默认入口切换为「1 广告策划」，保留「专业画布」与共享「自动编排」抽屉**：`?mode=tvc` 默认进入 `广告策划`（`brief`），顶栏提供「自动编排」（预填参数打开抽屉，不静默扣费）与「专业画布」（双向增量同步、不覆盖手工排版、`?mode=tvc&view=canvas` 完整兼容）。
7. **暂不将「后端 FFmpeg 完整成片拼接导出」纳入本次范围**：本次聚焦电商广告流全体验、全片型、Hook 裂变矩阵与「广告投放」A/B 闭环（单镜 MP4 + 三轨预览 + SRT + 交付清单 + 一键多版本建投放计划），将完整成片拼接留作后续独立扩展。如果你希望本次顺带把完整 MP4 拼接一起做了，可以在确认时直接告诉我。

---

## 8. 验收标准与测试计划

### 8.1 核心验收场景

1. **新手 3 步跑通**：从「电商套图」切入「视频生成」→ 默认进入「1 广告策划」→ 选择商品图与「痛点反转带货」片型、选择 `2 版（A/B 对照）` → 点击生成/起稿 → 进入「2 分镜与变体」看到主版 + Hook B 两张变体卡，且 Hook B 的镜头 2..N 已锁定复用主版 → 在主版生成/替换镜头 2 画面后，切到 Hook B 可直接看到镜头 2 已同步更新 → 进入「3 成片与投放」一键勾选两个版本送入「广告投放」新建多创意 A/B 计划。
2. **全片型覆盖**：6 种电商片型切换时正确联动默认平台/画幅/时长/镜头骨架，且 15s/30s/60s 镜头单镜时长均满足 4–15s 业务规则。
3. **专业画布双向无损**：从策划/分镜页点击顶栏「专业画布」可看到资产锚点 + 主版与 Hook 变体清晰泳道图，且原有空白画布增删节点、拖拽、连线、单节点运行测试全部通过；从专业画布切回广告流编辑不丢数据。
4. **投放复盘闭环**：从「广告投放 → 复盘」点击「回工作台生成下一版」返回后，可一键按复盘建议生成新的 Hook 对照版。
5. **P0–P4 能力无回归**：知识库点击原文高亮、BM25 降级提示、自动编排确认剧本与预算（带 `expectedRevision` & `idempotencyKey`）、定向修复、未通过评审镜头导出放行门禁全部保持通过。
6. **旧数据兼容**：已有 `schemaVersion: 3` 本地缓存项目打开不报错、不丢镜头与节点。

### 8.2 自动化验证

- 单元测试（`tvcStore`）：覆盖 `AD_ARCHETYPES` 6 片型生成与时长约束、`createHookVariant`、`syncMasterBodyToLockedVariants`、删除主版镜头解绑、以及 `syncTvcStateToCanvasGraph` 增量与全量同步。
- 组件与集成测试（Vitest + MSW）：
  - 新增 `adFlowWorkbench.test.tsx` 覆盖策划选品/选片型 → AI 脚本请求参数与模板草稿回退 → Hook 裂变与主版同步 → 跨版本打包送「广告投放」→ 复盘回跳一键裂变；
  - 更新 `tvcWorkbench.test.tsx` 适配默认入口变为 `brief` 并覆盖切入「专业画布」的完整回归；
  - 跑通 `framepilotWorkbench.test.tsx`、`AdsPage.test.tsx`、`home.test.tsx` 及 `corepack pnpm --filter @ecomgen/web build`。
- 真机浏览器可视验收：在 `http://127.0.0.1:8787` 实时预览三阶段与专业画布切换，确认排版美观、零控制台报错。

---

## 9. 留给实现阶段决定的细节（What's Left to the Builder）

以下细节无需在设计阶段锁死，由实现阶段按项目既有视觉体系自行把握：

- 具体 CSS 变量、卡片圆角、间距、暗/亮色细节（遵循 `tvcWorkbench.module.css` 和 `workbench.module.css` 既有风格）；
- `TvcBriefStage.tsx` 内部子组件拆分粒度（如片型画廊、资产锚点卡、Hook 变体条是否拆为独立小文件）；
- 6 种片型和 4 种 Hook 预设的具体中文示例台词与画面描述措辞（只要满足结构骨架、合规红线与无极限词要求即可）；
- 动画微交互（如卡片 hover、切模式过渡）。
