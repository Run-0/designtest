# HANDOFF（精简交接卡 · 每次换新会话只覆盖此文件）

> **新 AI 开工铁律**：先读 [AGENTS.md](AGENTS.md) 与本文件，**禁止上来通读全仓库**；先用 `agy-fast` 的 `batch_search`/`quick_outline` 精确定位需要的文件和行段，需要历史详情再按需查阅 [项目总路线.md](项目总路线.md)。

---

## 1. 当前已完成功能与实测基线（2026-12-10）

- **产品主闭环（7 页面 + 5 栏设置）**：待写选题（AI 重叠检测/避重 + 工时硬约束）→ 评估新想法 → 创作空间（轻量 RAG 切片/单双步流式起草 + **AI 局部流式微调** + **草稿历史版本最近 10 版与一键回退** + 极简折叠发布前检查）→ 知识库（`.txt`/`.md`/`.docx`/`.srt`/`.vtt` + **PDF 本地免费抽字/页码筛选/扫描检测 + 视觉模型 AI 识图保留公式 + 单张拍照题图识图**）→ **发布管理**（双页签 `待发布队列 | 已发布记录`，免填链接一键标记并记 `publishedTitle`）→ **数据复盘**（仅 `.xlsx`/`.csv` 文件导入 + 1 对 1 对齐/记别名）→ **AI 诊断**（极简 3 段式，数据对比默认折叠，每条改法配「拿去改草稿」与「下次写作记住它」双落地按钮）。
- **多租户与安全底座（`AUTH_MODE=local | multi_tenant`）**：默认 `local` 单机免登录（`userId=1`）；配置 `.env` 可切 `multi_tenant`（异步 `scrypt` 密码 + QQ/163 465 SMTP 邮箱验证码 + HS256 JWT / `HttpOnly` Refresh 轮换 + `HKDF-SHA256 + AES-256-GCM + AAD` 个人 BYOK 密钥托管 + SSRF 防护 + Docker/Caddy 迁云配置）。
- **AI 体验、透明审计与实测基线（2026-12-10）**：
  - 设置新增「**AI 运行记录**」页签（`GET /api/connection/logs`）与「**从备份恢复 (.json)**」（`POST /api/import-backup`，导入前自动留 `.bak_before_import_backup.*` 备份）；创作空间底部精简为 4 个核心 + 「更多 ⋯」下拉菜单，**AI 起草/微调升级为真·流式打字机（SSE）**（异常自动还原原稿），「发布前检查」默认折叠为 1 条清爽总览（仅红灯必改项直接展开、去重免责提醒）；全站等待条重构为极简单行微旋转条；「AI 诊断」改版为极简 3 段式（控字数去小作文、数据对比默认折叠、每条改法配「拿去改草稿（自动填入 AI 微调）」与「下次写作记住它」双落地按钮）。
  - `npm test`：**188 项全部通过**（0 失败，0 跳过）；`npm run build`：Vite 构建成功（产出 `dist/` 与本地懒加载 `pdf.worker.min-*.mjs`，零外部 CDN）；`npm run ui-check`：无头 Edge CDP 下 `AUTH_MODE=local`（含真实 PDF 浏览器本地抽字与图片识图面板）与 `AUTH_MODE=multi_tenant` 全流程通过（0 控制台错误）。
  - **运行状态**：本机服务默认运行于 `http://127.0.0.1:4173/`（SQLite WAL 位于 `data/workbench.db`，内含用户真实资料，切勿覆盖）。

---

## 2. 核心文件路径与接口/库约定

- **业务内核与导入**：[domain.mjs](domain.mjs)（状态机 `idea → draft → reviewed → approved → published`、`item.versions` 最近 10 版自动快照与回退、`importMetricsBatch`、`report` 全漏斗汇总、`playbook` 经验卡 20/10 条上限、`diagnoses` 最近 5 条留档）、[metrics-importer.mjs](metrics-importer.mjs)（`extractMetricsFromInput` / `matchImportedMetricRows`）、[document-importer.mjs](document-importer.mjs)（共享 ZIP/XML 工具）。
- **持久化与认证**：[sqlite-store.mjs](sqlite-store.mjs)（Schema v2，带 `user_id` 复合主外键；`items` **21 列**含 `versions_json`、`ai_usage_logs.task_label` 与 `listAiUsageLogs`、`user_providers.selected_models_json`、`ai_guard_settings.last_daily_limit_cny`、`user_meta` `playbook_json`/`diagnoses_json`）、[store.mjs](store.mjs)（`validStoredState`）、[auth.mjs](auth.mjs)、[crypto-creds.mjs](crypto-creds.mjs)、[mailer.mjs](mailer.mjs)、[rate-limit.mjs](rate-limit.mjs)。
- **AI 与服务路由**：[ai-client.mjs](ai-client.mjs)（核心模型客户端与 `chat`/`chatVision` + 并发锁，已拆出 [ai-providers.mjs](ai-providers.mjs) 供应商预设/模型过滤/报错透传与 [ai-usage-fallback.mjs](ai-usage-fallback.mjs) JSON 账本/DPAPI）、[ai-workflow.mjs](ai-workflow.mjs)（起草/规划/灵感评估主入口，已拆出 [workflow-rag.mjs](workflow-rag.mjs) 切片/BM25/重叠避重与 [workflow-analysis.mjs](workflow-analysis.mjs) 核查/诊断/微调/识图）、[server.mjs](server.mjs)。
  - **关键业务接口**：`GET /api/state|/api/report|/api/export|/api/connection/logs`、`POST /api/import-backup`、`POST /api/connection/{provider,provider/delete,provider/sync,active-model,guard,unlock}`、`POST /api/plan|/api/plan/ai-suggest|/api/plan/evaluate-idea`、`POST /api/sources|/api/sources/import-file|/api/sources/ocr-image`、`PATCH /api/items/:id`（带 `expectedRevision` 409 锁）、`POST /api/items/:id/{review|approve|publish|metrics|archive|unarchive|ai-draft|ai-refine|restore-version}`（`ai-draft`/`ai-refine` 支持 `Accept: text/event-stream` SSE 流式）、`PATCH /api/items/:id/published-title`、`POST /api/report/{import-preview|import-apply|ai-diagnose}`、`POST/PATCH/DELETE /api/playbook`、`DELETE /api/report/diagnoses/:id`。
- **前端工程**：`frontend/src/`（Vue 3 + Naive UI + [useWorkbench.js](frontend/src/composables/useWorkbench.js) + [AiThinkingCard.vue](frontend/src/components/AiThinkingCard.vue) + 拆分为 5 个独立子面板的 `components/settings/Settings*Pane.vue` + [pdfImport.js](frontend/src/utils/pdfImport.js)，改前端须重跑 `npm run build` 更新 `dist/`；`public/` 仅保留共享的 `ai-connection.js` 与独立 `connect.html`/`connect.js`）。

---

## 3. 绝对不能违反的反向约束与高频踩坑

1. **绝不跳过人工审核门禁**：`!item.externalRecord` 原创记录若为 `idea`/`draft`/`reviewed`，严禁直接标为 `published` 或导表更新；仅 `approved`（已通过本地/AI 检查且无 `blocker`）才可在发布页标记或导表对齐自动转 `published`。
2. **绝不破坏 SQLite 多租户与真实数据**：`data/workbench.db` 含用户真实笔记与资料，禁止清空或推倒重建表；禁止移除 `user_id` 复合主外键、外键限制或 `ALTER TABLE` 幂等补列逻辑；手写 `INSERT INTO items` **必须显式列名**（当前 **21 列**，含 `versions_json`，不能用无列名 `VALUES(...)`）。
3. **绝不触碰平台风控与外部收费依赖**：禁止保存任何小红书 Cookie/登录态、禁止自动抓取平台后台、禁止自动发帖、禁止引入付费联网搜索或无必要第三方 npm 包。
4. **绝不放松密钥与费用护栏**：`.local/`、`data/`、`.env` 严禁打印或进 Git；单包 ≤12000 字节、输出 ≤1600 tokens、`aiOperations` 按 `userId` 并发锁、失败不自动重试、每日人民币护栏、以及知识库来源非空 `url` 仍强校 HTTPS/无凭据均不可删除。
5. **指标匹配与前端高频坑**：
   - `matchImportedMetricRows` 须保持同批 **1 对 1 贪心最高分分配**（防止如「专升本 | 每日一积03」与「每日一积03」因包含子串重复抢占同一工作台条目）。
   - `history` 按北京时间自然日（`beijingDayKey`）同日覆盖、绝不重复累加。
   - Vue 各页面采用 `v-show` 共存同一 DOM，浏览器回归选择器必须限定页容器（如 `#page-report ...`）。
6. **Git 与测试红线**：未经用户明确授权禁止 `git commit`/`git push`；禁止删测试、跳过断言制造假绿灯。

---

## 4. 下一步待办清单 & 新会话省额启动提示词

- **待办 1（真机体验与实测）**：由用户在浏览器实测「**设置 → AI 运行记录**」、创作空间「**草稿历史版本 / AI 局部微调**」以及独立「**AI 诊断** + **复盘经验卡**」闭环。
- **待办 2（毕设实验与论文素材）**：基于当前已提交的稳定版本设计 A/B 对照实验（`evaluation/`），采集真实模型运行日志与人工评分，整理论文实证章节（参见 [项目总路线.md](项目总路线.md) 第 3–5 节）。
- **待办 3（按需迁云上线）**：复制 `.env.example` 为 `.env` 填好随机密钥与个人邮箱 465 SMTP 授权码，在 Windows 执行 `npm run migrate:creds` 后通过 `docker compose up -d --build` 上线。

**开新会话第一句话建议直接复制**：
> 先只阅读根目录 `AGENTS.md` 和 `HANDOFF.md`（以及执行 `git log -n 2 --stat`），不要读取其他源码文件；简要复述当前约束与我的需求范围，等我确认后再用 `agy-fast` 精确查看需要修改的局部代码。
