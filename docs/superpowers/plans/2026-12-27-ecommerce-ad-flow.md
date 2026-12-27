# FramePilot 电商广告视频创作流（方案 A）Implementation Plan

> **For agentic workers:** Implementing inline task-by-task via TDD (RED → GREEN → REFACTOR) followed by a fresh whole-diff reviewer pass and live browser verification.

**Goal:** Refactor FramePilot's video workbench into a 3-step e-commerce ad flow (`1 广告策划` → `2 分镜与变体` → `3 成片与投放`) with 6 e-commerce ad archetypes + custom brief, Hook Multiplier with zero-cost master-to-locked sync, multi-version A/B Ads Delivery Pack, shared top-bar Auto-Orchestration drawer, and lossless Pro Canvas (`专业画布`) toggle.

**Architecture:** Keep `ProjectTvcState` (`schemaVersion: 3`) as the single local source of truth shared by Ad Flow and Pro Canvas, extracting pure ad-flow/Hook/canvas-sync logic into a focused `adFlowEngine.ts` module to avoid bloating `tvcStore.ts`. Hoist `CreativeRunPanel` to `WorkbenchPage` so all three Ad Flow stages and Pro Canvas share one backend orchestrator drawer without altering any backend APIs or `delivery.ts`.

**Tech Stack:** React 19, TypeScript, Ant Design 6, React Router 7, Vitest, Testing Library, MSW, CSS Modules, Vite.

**Spec:** `docs/superpowers/specs/2026-12-27-ecommerce-ad-flow-design.md`

## Global Constraints

- Preserve `ProjectTvcState.schemaVersion === 3` and `localStorage` key `yingce:tvc-workbench:v3:<projectId>`; all added state fields are optional and backward-compatible.
- Do NOT modify backend DB schemas, OpenAPI contracts, or `apps/web/src/features/ads/delivery.ts` (`clip:<versionId>:<shotId>` contract stays intact).
- Never exceed `MAX_CANVAS_NODE_REFERENCES = 6` total upstream image references per node (when an actor/model with portrait or reference face is bound, cap product image refs at 5).
- Never trigger duplicate paid image/video generation on locked reused shots (`shot.locked === true`).
- Never fabricate AI success: local template / Hook / review rewrites carry explicit `draftSource` badges (`TEMPLATE` / `HOOK_TEMPLATE` / `REVIEW_TEMPLATE`); failed AI script calls show error + manual retry/fallback options.
- Preserve `?mode=tvc&view=canvas` deep links, `framepilotWorkbench.test.tsx`, `AdsPage.test.tsx`, `home.test.tsx`, and existing `kv` mode.

## Review Focus

1. **6-reference cap transition when binding a model after checking 6 product images**: auto-trims product refs to 5 with notice so `POST /canvas-jobs` and `POST /creative-runs` never get HTTP 400.
2. **Overwrite master while Hook children exist**: detaches old Hook children (`parentVersionId: undefined`, `reusedFromShotId: undefined`, `locked: false`) instead of deleting them or re-binding by mismatched index.
3. **Clear Canvas (`清空画布`) anti-resurrect**: sets `canvasClearedByUser: true` so switching away and back to Pro Canvas does not resurrect nodes from other versions; creating/drafting in Ad Flow resets it to `false`.
4. **Master body shot edit / media generation propagating to locked Hook children**: editing or generating `frame`/`videoUrl` on a master shot (whether in Stage 2, Stage 3, Pro Canvas, or `CreativeRunPanel` apply) propagates immediately to every child version's locked shot whose `reusedFromShotId === masterShot.id`, while deleting a master shot detaches child links without deleting child shots.
5. **Delivery Pack deduplication & visual-review inheritance**: in Stage 3 Delivery Pack, locked reused clips on Hook B/C are excluded from default selection (defaulting to Hook Shot 1 per version when 2+ versions exist), and any clip (or locked clip inheriting from a master shot) with `staleVideo`, `reviewRequired`, or unapproved `NEEDS_REPAIR`/`NEEDS_MANUAL_REVIEW` is hard-disabled.

---

### Task 1: Stage Routing & `StageBar` 3-Step Ad Flow

**Files:**
- Modify: `apps/web/src/lib/stages.ts`
- Modify: `apps/web/src/components/StageBar.tsx`
- Create: `apps/web/src/lib/stages.test.ts`

**Interfaces:**
- Produces in `apps/web/src/lib/stages.ts`:
  - `TVC_FLOW_VIEWS = ["brief", "shots", "synthesis"] as const`
  - `TVC_VIEWS = ["brief", "shots", "synthesis", "canvas"] as const`
  - `type TvcFlowView = (typeof TVC_FLOW_VIEWS)[number]`
  - `type TvcWorkbenchView = (typeof TVC_VIEWS)[number]`
  - `TVC_VIEW_META`: `brief` (`"广告策划"`, 0), `shots` (`"分镜与变体"`, 1), `synthesis` (`"成片与投放"`, 2), `canvas` (`"专业画布"`, 3)
  - `TvcStageProgress`: `{ briefReady?: boolean; canvasReady?: boolean; shotsReady?: boolean; synthesisReady?: boolean }`
  - `parseTvcView(value, fallback = "brief")`: defaults to `"brief"`, preserves `"canvas"`, maps `"shotlist"` → `"brief"`, `"script"|"keyframes"` → `"shots"`, `"video"` → `"synthesis"`.
  - `completedTvcViews(progress)`: includes `"brief"` when `briefReady`, `"shots"` when `shotsReady`, `"synthesis"` when `synthesisReady`, `"canvas"` when `canvasReady`.
- Produces in `apps/web/src/components/StageBar.tsx`:
  - Renders only `TVC_FLOW_VIEWS` (3 steps) when `mode === "tvc"`.

- [ ] **Step 1: Write failing unit tests in `apps/web/src/lib/stages.test.ts`** verifying `parseTvcView` default `"brief"`, `"canvas"` preservation, legacy aliases, `TVC_FLOW_VIEWS`, and `completedTvcViews`.
- [ ] **Step 2: Run `corepack pnpm --filter @ecomgen/web test -- src/lib/stages.test.ts`** — Expected: FAIL.
- [ ] **Step 3: Update `apps/web/src/lib/stages.ts` and `apps/web/src/components/StageBar.tsx`**.
- [ ] **Step 4: Re-run `stages.test.ts`** — Expected: PASS.

---

### Task 2: Ad Archetypes, Hook Multiplier, Master Sync & Canvas Sync Engine

**Files:**
- Modify: `apps/web/src/features/workbench/tvcStore.ts` (additive optional fields on `ProjectTvcState`, `TvcBrief`, `TvcVersion`, `TvcShot`; legacy migration in `loadProjectTvcState`; export `makeId` or internal helper usage)
- Create: `apps/web/src/features/workbench/adFlowEngine.ts`
- Create: `apps/web/src/features/workbench/adFlowEngine.test.ts`

**Interfaces:**
- Consumes: `ProjectTvcState`, `TvcBrief`, `TvcVersion`, `TvcShot`, `TvcGraphNode`, `TvcCanvasEdge`, `TvcPlatform`, `TvcAspectRatio`, `TvcDuration`, `TvcStyle`, `TvcCharacter`, `aiSmartCastFromModels`, `ensureCanvasBranchIds`, `resolveFrameUrl`, `shotLabel` from `tvcStore.ts`.
- Produces in `apps/web/src/features/workbench/tvcStore.ts` (additive optional fields, keeping `schemaVersion: 3`):
  - `AdArchetypeId`, `HookStyleId`, `DraftSource = "AI_RUN" | "AI_SCRIPT" | "TEMPLATE" | "HOOK_TEMPLATE" | "REVIEW_TEMPLATE"`
  - `ProductRef = { kind: "asset" | "output"; id: string }`
  - `ProjectTvcState.canvasClearedByUser?: boolean`
  - `TvcBrief`: `archetypeId?`, `selectedProductRefs?`, `preferredModels?`, `budgetCapCents?`, `pendingHookPlan?`
  - `TvcShot`: `reusedFromShotId?: string`
  - `TvcVersion`: `isMaster?`, `hookStyle?`, `draftSource?`, `platform?`, `aspectRatio?`, `targetDurationSec?`, `archetypeId?`
  - `versionSpecs(state, version)` helper returning effective `{ platform, aspectRatio, targetDurationSec, archetypeId }`.
- Produces in `apps/web/src/features/workbench/adFlowEngine.ts`:
  - `AD_ARCHETYPES`: 6 e-commerce archetypes + `"custom-brief"` (all durations strictly 4–15s per shot: 15s→`[4,5,6]`, 30s→`[6,8,8,8]`, 60s→`[8,10,10,10,12,10]`).
  - `HOOK_STYLE_PRESETS`: 4 Hook styles (`pain-question`, `visual-contrast`, `result-first`, `benefit-direct`).
  - `enforceReferenceCap(productRefs: ProductRef[], hasActorImageRef: boolean): { refs: ProductRef[]; trimmed: boolean; maxProductRefs: number }` (enforces total ≤ 6).
  - `resolveMasterVersion(state: ProjectTvcState, versionId?: string): TvcVersion`
  - `syncMasterBodyToLockedVariants(state: ProjectTvcState): ProjectTvcState` (syncs master shots into locked child shots matching `reusedFromShotId`, and detaches `reusedFromShotId` if master shot was deleted).
  - `detachMasterChildren(versions: TvcVersion[], masterId: string): TvcVersion[]` (detaches old Hook children when overwriting a master).
  - `createHookVariant(params: { state: ProjectTvcState; master: TvcVersion; detail: ProjectDetail; hookStyle: HookStyleId; reviewNote?: string; index?: number }): TvcVersion`
  - `aiPlanAdCampaign(params: { detail: ProjectDetail; state: ProjectTvcState; models: readonly EcomModel[]; archetypeId: AdArchetypeId; platform: TvcPlatform; aspectRatio: TvcAspectRatio; targetDurationSec: TvcDuration; directorPrompt: string; hookCount: 1 | 2 | 3; hookStyles: HookStyleId[]; selectedProductRefs: ProductRef[]; characters: TvcCharacter[]; preferredModels?: TvcBrief["preferredModels"]; budgetCapCents?: number | null; mode: "new_master" | "overwrite_master"; draftSource?: DraftSource; scriptOverride?: { summary: string; shots: Array<{ visual: string; motion: string; dialogue: string; seconds: number }> } }): ProjectTvcState`
  - `syncTvcStateToCanvasGraph(state: ProjectTvcState, detail: ProjectDetail, mode: "replace" | "append"): ProjectTvcState` (Column 0 shared product/actor refs ≤ 6, Column 1 per-version `prompt`, Column 2/3 non-locked shots, Column 4 per-branch `output`; preserves custom coords on `"append"`; respects `canvasClearedByUser`).

- [ ] **Step 1: Write failing unit tests in `apps/web/src/features/workbench/adFlowEngine.test.ts`** covering:
  - 6 archetypes + custom brief shot durations (4–15s for 15s/30s/60s),
  - `enforceReferenceCap` (6 without actor, 5 with actor + `trimmed: true`),
  - `createHookVariant` (Shot 1 rewritten per Hook style & reviewNote, Shots 2..N locked with `reusedFromShotId`, `draftSource: "HOOK_TEMPLATE" | "REVIEW_TEMPLATE"`),
  - `syncMasterBodyToLockedVariants` (frame/video/content propagation to locked children, unlocked child unaffected, deleted master shot detaches without losing child shot),
  - `aiPlanAdCampaign` (`new_master` preserves old master + per-version specs; `overwrite_master` detaches old Hook children),
  - `syncTvcStateToCanvasGraph` (`replace` swimlanes with ≤6 refs & per-branch `output`; `append` preserves custom coordinates; respects `canvasClearedByUser` unless explicit),
  - legacy v3 migration in `loadProjectTvcState`.
- [ ] **Step 2: Run `corepack pnpm --filter @ecomgen/web test -- src/features/workbench/adFlowEngine.test.ts`** — Expected: FAIL.
- [ ] **Step 3: Implement additive types/migration in `tvcStore.ts` and pure engine in `adFlowEngine.ts`**.
- [ ] **Step 4: Run `adFlowEngine.test.ts` and `tvcStore.test.ts`** — Expected: PASS.

---

### Task 3: Hoist `CreativeRunPanel`, Cross-Branch `canvasRunner` & `TvcCanvasStage`, and `WorkbenchPage` Top-Bar Integration

**Files:**
- Modify: `apps/web/src/features/workbench/canvasRunner.ts`
- Modify: `apps/web/src/features/workbench/CreativeRunPanel.tsx`
- Modify: `apps/web/src/features/workbench/TvcCanvasStage.tsx`
- Modify: `apps/web/src/features/workbench/WorkbenchPage.tsx`
- Modify: `apps/web/src/features/workbench/workbench.module.css`

**Interfaces:**
- `canvasRunner.ts`:
  - `updateCanvasShot(state, shotId, patch)`: locates `shotId` across all `state.versions` (not just `activeVersionId`), applies patch to its owning version, then runs `syncMasterBodyToLockedVariants`.
  - `useCanvasRunner`: uses owning version's `versionSpecs(state, ownerVersion)` for `platform`/`ratio`; allows running nodes belonging to any branch on multi-branch canvas.
- `CreativeRunPanel.tsx`:
  - Initializes `scriptModel`/`imageModel`/`videoModel`/`budgetCapYuan` from `state.brief.preferredModels` / `state.brief.budgetCapCents` (falling back to `canvasModels`).
  - `buildSnapshotFromCanvas` caps wired `assets` cleanly (≤ 6 refs per node) and reads active version's specs.
  - When `onApplyRunToCanvas` writes a run back, if `state.brief.pendingHookPlan?.count > 1`, auto-derives the pending Hook variants via `createHookVariant`, clears `pendingHookPlan`, syncs canvas (`"append"`), and calls `syncMasterBodyToLockedVariants`.
- `TvcCanvasStage.tsx`:
  - Adds optional `onOpenRunPanel?: () => void`, `onBackToFlow?: () => void`, `onOpenSynthesisVersion?: (versionId: string) => void`.
  - Uses hoisted `CreativeRunPanel` when `onOpenRunPanel` is provided (removes duplicate internal drawer when hoisted).
  - Resolves `shotId` across all `state.versions`; clicking `output` node's「去成片」switches `activeVersionId` to that branch's version before opening synthesis.
  - 「清空画布」sets `canvasClearedByUser: true`; blank canvas shows「从分镜重新同步画布」button when any version has shots.
- `WorkbenchPage.tsx`:
  - Default `tvcView = parseTvcView(rawView, "brief")`; remembers `lastFlowView` (`"brief" | "shots" | "synthesis"`) for returning from Pro Canvas.
  - `switchMode("tvc")` goes to `"brief"`; `enterTvcWithSelectedOutputs` goes to `"shots"` when outputs selected, else `"brief"`.
  - `projectBar` in `mode === "tvc"` groups `知识库` + `自动编排` + `专业画布` (`aria-pressed={tvcView === "canvas"}`) + `广告投放` in a clean right toolbar (fixed grid columns in `workbench.module.css` so nothing wraps onto 2 lines).
  - Switching into `"canvas"` calls `syncTvcStateToCanvasGraph(tvcState, detail, tvcState.graphNodes.length === 0 ? "replace" : "append")` (unless `tvcState.canvasClearedByUser`).
  - Renders hoisted `CreativeRunPanel` and routes `tvcView === "brief"` to `<TvcBriefStage />`.

- [ ] **Step 1: Implement cross-version `canvasRunner.ts` + `CreativeRunPanel.tsx` + `TvcCanvasStage.tsx` + `WorkbenchPage.tsx` (with stub/temporary `TvcBriefStage` or immediately following into Task 4 before final verification)**.
- [ ] **Step 2: Run existing `framepilotWorkbench.test.tsx` & `AdsPage.test.tsx`** — verify P1–P4 drawer and Ads delivery remain green.

---

### Task 4: Stage 1 `TvcBriefStage.tsx` (E-Commerce Ad Brief & Campaign Builder)

**Files:**
- Create: `apps/web/src/features/workbench/TvcBriefStage.tsx`
- Modify: `apps/web/src/features/workbench/tvcWorkbench.module.css` (styles for brief two-column anchor layout, archetype gallery cards, Hook multiplier chips, asset selector thumbnails)

**Interfaces:**
- `TvcBriefStageProps`:
  ```ts
  interface TvcBriefStageProps {
    detail: ProjectDetail;
    state: ProjectTvcState;
    reviewPlan?: Plan;
    onChange: (next: ProjectTvcState) => void;
    onProceedToShots: () => void;
    onOpenKnowledge: () => void;
    onOpenRunPanel: () => void;
    onOpenSettings: () => void;
    onOpenProCanvas: () => void;
  }
  ```
- Features (all strictly per Spec §5.2):
  - Left Ground-Truth Anchor: product images from `detail.assets` + `detail.outputs` with selectable thumbnails + quick upload (`useUploadAsset` `PRODUCT`), optional model/actor selector (`useModels`), strict 6-ref cap via `enforceReferenceCap` (auto-trim 6th product image with toast notice when binding portrait/face model), Knowledge Base facts & prohibitions card (`useKnowledgeDocuments` + `detail.verifiedFacts`/`prohibitedClaims`, clickable facts append to prompt,「管理知识库」button).
  - Right Campaign Builder: conditional `reviewPlan` quick-apply banner (sets prompt from review suggestion & pre-selects `2` Hooks), 6 Ad Archetypes + Custom Brief gallery, Platform/Ratio/Duration controls, Hook Multiplier (`1` / `2` / `3` + editable Hook style selectors + zero-duplicate-cost hint), selling-point textarea (`aria-label="广告卖点与创意要求"`) + quick fact chips.
  - Bottom Action Bar: editable Script/Image/Video model selects + optional Budget Cap (CNY) +「去设置模型」shortcut; 3 explicit buttons:
    1. 「AI 生成广告脚本并进入分镜」(calls real `POST /projects/:projectId/canvas-jobs` `kind: "script"` with ≤ 6 refs via `useCanvasRunner`, applies master script `AI_SCRIPT` + deterministic Hook B/C `HOOK_TEMPLATE`, navigates to `shots`; on failure shows explicit error + fallback option without faking success),
    2. 「启动 AI 自动编排」(persists brief/models/budget/`pendingHookPlan` and opens pre-filled `CreativeRunPanel` drawer — never silent POST),
    3. 「快速套用电商结构草稿」(calls `aiPlanAdCampaign` with `TEMPLATE` / `HOOK_TEMPLATE` and navigates to `shots`).
  - Existing shots guard modal: when project already has shots, prompts user to choose **「保留原稿，新建主版本」（默认）** vs **「覆盖当前主版本分镜」**.

---

### Task 5: Stage 2 `TvcShotsStage.tsx` Upgrade (Hook Variant Strip + Synced Reuse)

**Files:**
- Modify: `apps/web/src/features/workbench/TvcShotsStage.tsx`
- Modify: `apps/web/src/features/workbench/tvcWorkbench.module.css`

**Interfaces:**
- `TvcShotsStageProps`: adds optional `reviewPlan?: Plan`, `onBackToBrief?: () => void`, `onOpenRunPanel?: () => void`.
- Features (per Spec §5.3):
  - Visual **Hook Variant Strip** replacing plain tabs: Shot 1 thumbnail, version name, `主版` / `Hook 变体` + `draftSource` badge (`模板草稿` / `AI 脚本` / `Hook 模板草稿` / `复盘草稿`), Shot 1 opening line preview, Hook style label, frame readiness (`画面 X/Y`), reused-shot count badge, and **「+ 裂变新 Hook」** picker (4 Hook styles + quick default).
  - Conditional **「按复盘建议裂变新 Hook 镜头 1」** button when `reviewPlan` is present (`draftSource: "REVIEW_TEMPLATE"`).
  - Every shot edit / frame swap / delete runs through `syncMasterBodyToLockedVariants(nextState)` (unlocking a reused shot clears `reusedFromShotId` so it becomes independent).
  - Locked reused shot banner shows `同步复用主版镜头 #N · 零重复计费` +「解锁为独立镜头」action.
  - Batch frame generation modal shows exact count of unlocked shots to generate AND count of skipped locked shots.
  - Empty state offers primary「去广告策划选片型（推荐）」while keeping「套用四镜头模板」and「添加镜头 1」.

---

### Task 6: Stage 3 `TvcSynthesisStage.tsx` & `TvcPreviewPlayer.tsx` Upgrade (Multi-Version A/B Delivery Pack)

**Files:**
- Modify: `apps/web/src/features/workbench/TvcPreviewPlayer.tsx`
- Modify: `apps/web/src/features/workbench/TvcSynthesisStage.tsx`
- Modify: `apps/web/src/features/workbench/tvcWorkbench.module.css`

**Interfaces:**
- `TvcPreviewPlayer.tsx`: reads `version.aspectRatio ?? state.brief.aspectRatio`.
- `TvcSynthesisStage.tsx`:
  - Uses `versionSpecs(state, activeVersion)` for platform/ratio badge.
  - Video queue on locked shots: if synced `videoUrl` exists, shows「已复用主版视频 · 零重复计费」with direct play & download link; if not yet generated on master, shows「等待主版生成」+「切到主版生成」button.
  - **多版本投放打包（A/B Delivery Pack）** panel:
    - Evaluates every version & shot against `staleVideo`, `reviewRequired`, and latest `CreativeRun` visual review verdict (inheriting master shot's review verdict for `reusedFromShotId` locked shots; checking whether an `APPROVE_DELIVERY` confirmation covers it).
    - Hard-disables unpassed/stale/reviewRequired clips with reason tags and shortcut to open `CreativeRunPanel` / Export manual override.
    - Deduplicates locked reused body shots from default selection: defaults to **「开场 Hook A/B 对照（每版选镜头 1）」** when 2+ versions have ready clips, with toggle for custom per-clip selection.
    - Primary CTA「带已选 N 个素材新建 A/B 投放计划」navigates to `?mode=tvc&view=synthesis&delivery=1&media=clip:...` (preserving `delivery.ts` untouched).

---

### Task 7: Integration Tests, Full Verification & Live Browser Inspection

**Files:**
- Create: `apps/web/src/features/workbench/adFlowWorkbench.test.tsx`
- Modify: `apps/web/src/features/workbench/tvcWorkbench.test.tsx`

- [ ] **Step 1: Write comprehensive MSW integration tests in `adFlowWorkbench.test.tsx`** covering:
  - Default entry into `1 广告策划` when switching to `视频生成`
  - Selecting archetype + 2 Hook variants + 6-ref cap auto-trim when binding model
  - Template draft generation → Stage 2 Hook Variant Strip → master shot edit propagating to locked Hook B → Stage 3 Delivery Pack deduplicated multi-version handoff into `PlanEditor`
  - Real AI script generation request payload (`POST /canvas-jobs` with ≤ 6 refs) + honest `Hook 模板草稿` badge on Hook B + explicit error handling on script failure
  - Pre-filled Auto-Orchestration drawer open (no silent POST) & review-plan 1-click Hook creation
  - Visual-review unpassed / stale clip hard-disabled in Delivery Pack
  - Pro Canvas toggle sync (`append` preserving custom coords + `清空画布` anti-resurrect)
- [ ] **Step 2: Update `tvcWorkbench.test.tsx`** for default landing on `brief` while preserving full Pro Canvas test coverage (`?mode=tvc&view=canvas` and clicking `专业画布`).
- [ ] **Step 3: Run full test suite & production build**:
  - `corepack pnpm --filter @ecomgen/web test`
  - `corepack pnpm --filter @ecomgen/web build`
- [ ] **Step 4: Dispatch fresh code-reviewer subagent** against the diff + spec + Review Focus; resolve any Critical/Important findings with TDD fixes.
- [ ] **Step 5: Live visual verification** on `http://127.0.0.1:8787` via browser subagent across all 3 stages + Pro Canvas toggle + Ads Delivery handoff.
