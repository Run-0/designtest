# HANDOFF（精简交接卡 · 每次换新会话只覆盖此文件）

> **新 AI 开工铁律**：先读 [AGENTS.md](AGENTS.md) 与本文件，**禁止上来通读全仓库**；先用 `agy-fast` 的 `batch_search`/`quick_outline` 精确定位需要的文件和行段，需要历史详情再按需查阅 [项目总路线.md](项目总路线.md)。

---

## 1. 当前已完成功能与基线（2026-12-11）

- **产品主闭环（8 页面 + 6 栏设置）**：待写选题（AI 避重 + 手动选题顺手绑资料 + 弱依据确认）→ 评估新想法 → 创作空间（顶部可随时增删绑定资料 + 弱依据确认弹窗 + `E1/E2` 依据等级面板 + SSE 流式起草 + Open Canvas 划选/整篇微调 + 10 版历史回退 + 弱依据发布核实提醒）→ 视频制作（独立三栏剪辑台 + 6 大跨行业动态视觉积木 + WebAV MP4 导出）→ 知识库（每份资料支持「直接起草」直通车 + 纯本地电子 PDF 体检）→ 发布管理 → 数据复盘 → AI 诊断（防旧作重合 + 来源隔离 + 新选题知识库依据分级）。
- **本轮已完成未提交改动（AI 检索关卡 + 流程直通车）**：
  - **后端统一依据包与分级关卡**：新增 [evidence-pack.mjs](evidence-pack.mjs)（复用 BM25 与父子块，零新依赖、零模型费用，输出 `E1/E2` 编号、来源分类 `knowledge/published`、`strong/weak/none` 分级与缺失关键词）；接入 [ai-workflow.mjs](ai-workflow.mjs)、[workflow-analysis.mjs](workflow-analysis.mjs)、[domain.mjs](domain.mjs)（新增 `PATCH /api/items/:id/sources` 专用换料接口与 `groundedness='weak'` 发布核实警告）与 [server.mjs](server.mjs)（`allowWeakEvidence` 布尔白名单参数）。
  - **前端直通车与依据界面**：新增共享徽标 [EvidenceBadge.vue](frontend/src/components/EvidenceBadge.vue)，升级 [SourcesPage.vue](frontend/src/pages/SourcesPage.vue)（直接起草直通车、已用资料复用提醒与自动编号 `(2)` 防重名报错、「未引用」筛选）、[StudioPage.vue](frontend/src/pages/StudioPage.vue)（参考资料多选换料栏、弱依据确认弹窗、`E1/E2` 与 `知识库` 徽标）、[PlanningPage.vue](frontend/src/pages/PlanningPage.vue)（手动选题绑资料、「仅用未写过资料」可记忆开关、弱依据继续规划、候选依据徽标）与 [DiagnosePage.vue](frontend/src/pages/DiagnosePage.vue)（新选题依据等级）。
  - **Ordo 品牌与苹果风液态玻璃控件**：新增 1:1 透明矢量 [OrdoLogo.vue](frontend/src/components/OrdoLogo.vue) 与自适应 Favicon，全站标题、登录页与侧边栏（展开显示 `Ordo`、收起悬浮变展开钮）统一升级为 **Ordo**；在 [App.vue](frontend/src/App.vue) 与 [ios-theme.css](frontend/src/styles/ios-theme.css) 中新增液态玻璃开关拨动水滴折射动效、厚玻璃弹性下拉菜单与滑块水晶圆钮（关掉开关时 100% 保持原生）。
- **验证与运行状态**：
  - `npm run build` PASS；`npm test` **206/206 通过，0 失败**；`npm run ui-check`（`local` + `multi_tenant` + 390px）**全部通过**；浅/深色 Ordo Logo 与液态开关/下拉菜单实拍视觉巡检 **ALL PASS**；
  - 零费用检索关卡对照评测 [run-evidence-gate-eval.mjs](evaluation/run-evidence-gate-eval.mjs)：16 任务论文盲测集缺料拦截率由 `25.0% (1/4)` 升至 **`100.0% (4/4)`**，有效放行率保持 **`100.0% (12/12)`**，总体准确率由 `81.3%` 升至 **`100.0% (16/16)`**；
  - 本机多租户服务正运行在 `http://127.0.0.1:4173/`（SQLite WAL `data/workbench.db`）。

---

## 2. 核心文件路径与接口约定

- **业务内核与导入**：[domain.mjs](domain.mjs)（5 态状态机、`PATCH /api/items/:id/sources`、`PATCH /api/sources/:id`、`item.versions` 10 版快照、`playbook` 20/10、`diagnoses` 最近 5 条）、[metrics-importer.mjs](metrics-importer.mjs)、[document-importer.mjs](document-importer.mjs)。
- **持久化与认证**：[sqlite-store.mjs](sqlite-store.mjs)（Schema v2，`user_id` 复合主外键；`items` **21 列**含 `versions_json`）、[store.mjs](store.mjs)、[auth.mjs](auth.mjs)、[crypto-creds.mjs](crypto-creds.mjs)、[mailer.mjs](mailer.mjs)、[rate-limit.mjs](rate-limit.mjs)。
- **AI 与服务路由**：[ai-client.mjs](ai-client.mjs)、[evidence-pack.mjs](evidence-pack.mjs)、[ai-workflow.mjs](ai-workflow.mjs)、[workflow-rag.mjs](workflow-rag.mjs)、[workflow-analysis.mjs](workflow-analysis.mjs)、[server.mjs](server.mjs)。
- **前端工程**：`frontend/src/`（Vue 3 + Naive UI + `EvidenceBadge.vue` + 6 栏 `Settings*Pane.vue`，改前端须重跑 `npm run build` 更新 `dist/`）。

---

## 3. 绝对不能违反的反向约束与高频踩坑

1. **绝不跳过人工审核门禁**：`!item.externalRecord` 原创记录须处于 `approved`（无 `blocker`）才可标为 `published`；任何编辑/微调/换绑定资料/恢复历史版本必须使旧审核失效；`groundedness='weak'` 必须在发布检查保留人工核实提醒。
2. **绝不破坏 SQLite 多租户与真实数据**：`data/workbench.db` 含用户真实笔记与资料，禁止清空或重建；手写 `INSERT INTO items` 必须显式 21 列。
3. **绝不触碰平台风控与越界依赖**：禁止保存小红书 Cookie、禁止自动抓后台/发帖；液态玻璃仅用 `@wxperia/liquid-glass-vue@1.0.9` 默认关闭；PDF 仅用纯本地 `pdfjs-dist` 零 CDN。
4. **绝不放松密钥与费用护栏**：`.local/`、`data/`、`.env` 严禁打印或进 Git；单包 ≤12000 字节、输出 ≤1600 tokens、并发锁、失败不自动重试、每日人民币护栏均不可删。
5. **UI 铁律**：凡用户一眼能看懂的地方绝不偷加解释性小字、副标题或括号补充；`<n-modal>` 内层根元素不加 `v-if`。
6. **Git 与论文红线**：未经用户明确授权禁止 `git commit`/`git push`；毕业论文 Word 定稿前冻结，待用户宣布全部软件定型后再一次性同步。

---

## 4. 下一步待办

- **待办 1（用户实测与按授权提交）**：体验 `http://127.0.0.1:4173/` 上的「知识库直接起草 → 创作页随时换料 → 弱依据确认弹窗」，确认满意后再按授权提交 Git。
- **待办 2（全部软件改动定版后一次性同步毕业论文）**：确认不再改功能后，提醒用户关闭 Word 文件并一次性更新论文正文、实验对比表（可纳入本次检索关卡 `81.3% → 100.0%` 对照数据）与最新界面配图。

**开新会话第一句话建议直接复制**：
> 先只阅读根目录 `AGENTS.md` 和 `HANDOFF.md`（以及执行 `git log -n 2 --stat`），不要读取其他源码文件；简要复述当前约束与我的需求范围，等我确认后再用 `agy-fast` 精确查看需要修改的局部代码。
