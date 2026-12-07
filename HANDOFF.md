# HANDOFF（精简交接卡 · 每次换新会话只覆盖此文件）

> **新 AI 开工铁律**：先读 [AGENTS.md](AGENTS.md) 与本文件，**禁止上来通读全仓库**；先用 `agy-fast` 的 `batch_search`/`quick_outline` 精确定位需要的文件和行段，需要历史详情再按需查阅 [项目总路线.md](项目总路线.md)。

---

## 1. 当前已完成功能与实测基线（2026-12-07）

- **产品主闭环（6 页面 + 设置）**：待写选题（AI 重叠检测/避重 + 工时硬约束）→ 评估新想法 → 创作空间（轻量 RAG 切片/单双步起草 + 本地规则与 AI 对照核查）→ 知识库（`.txt`/`.md`/`.docx` 无依赖提取）→ **发布管理**（双页签 `待发布队列 | 已发布记录`，免填外链一键标记并可记录平台实际标题 `publishedTitle`）→ **数据复盘**（仅 `.xlsx`/`.csv` 文件导入 + 预览 1 对 1 对齐/记别名 + 全漏斗统计明细 + AI 漏斗诊断一键建选题）。
- **多租户与安全底座（`AUTH_MODE=local | multi_tenant`）**：默认 `local` 单机免登录（`userId=1`）；配置 `.env` 可切 `multi_tenant`（异步 `scrypt` 密码 + QQ/163 465 SMTP 邮箱验证码 + HS256 JWT / `HttpOnly` Refresh 轮换 + `HKDF-SHA256 + AES-256-GCM + AAD` 个人 BYOK 密钥托管 + SSRF 防护 + Docker/Caddy 迁云配置）。
- **已验证实测结论（离线模拟，未产生模型费用）**：
  - `npm test`：**174 项全部通过**（0 失败，0 跳过）。
  - `npm run build`：Vite 构建成功（产出 `dist/`，零外部 CDN）。
  - `npm run ui-check`：无头 Edge CDP 下 `AUTH_MODE=local`（含 390px 无溢出、免链接标记发布、文件导入别名对齐与 AI 诊断闭环）与 `AUTH_MODE=multi_tenant` 全流程通过，0 控制台错误。
  - **运行状态**：本机服务默认运行于 `http://127.0.0.1:4173/`（SQLite WAL 位于 `data/workbench.db`，内含用户真实资料，切勿覆盖）。

---

## 2. 核心文件路径与接口/库约定

- **业务内核与导入**：[domain.mjs](domain.mjs)（状态机 `idea → draft → reviewed → approved → published`、`importMetricsBatch`、`report` 全漏斗汇总）、[metrics-importer.mjs](metrics-importer.mjs)（`extractMetricsFromInput` / `matchImportedMetricRows`）、[document-importer.mjs](document-importer.mjs)（共享 ZIP/XML 工具）。
- **持久化与认证**：[sqlite-store.mjs](sqlite-store.mjs)（Schema v2，所有业务表带 `user_id` 复合主外键；`items` 表共 20 列，含 `published_title`/`external_record`/`note_format`）、[store.mjs](store.mjs)（`validStoredState` 严格不变量）、[auth.mjs](auth.mjs)、[crypto-creds.mjs](crypto-creds.mjs)、[mailer.mjs](mailer.mjs)、[rate-limit.mjs](rate-limit.mjs)。
- **AI 与服务路由**：[ai-client.mjs](ai-client.mjs)（多渠道 BYOK、按北京时间零点重置日护栏）、[ai-workflow.mjs](ai-workflow.mjs)（`generateAiDraft` / `generateAiPlan` / `evaluateInspiration` / `verifyDraftAgainstSources` / `diagnosePerformanceWithAi`）、[server.mjs](server.mjs)。
  - **关键业务接口**：`GET /api/state|/api/report|/api/export`、`POST /api/plan|/api/plan/ai-suggest|/api/plan/evaluate-idea`、`POST /api/sources|/api/sources/import-file`、`PATCH /api/items/:id`（带 `expectedRevision` 409 锁）、`POST /api/items/:id/{review|approve|publish|metrics|archive|unarchive|ai-draft}`、`PATCH /api/items/:id/published-title`、`POST /api/report/{import-preview|import-apply|ai-diagnose}`。
- **前端工程**：`frontend/src/`（Vue 3 + Naive UI + [useWorkbench.js](frontend/src/composables/useWorkbench.js)，改前端必须重跑 `npm run build` 更新 `dist/`；改后端须按需重启 `node server.mjs`）。

---

## 3. 绝对不能违反的反向约束与高频踩坑

1. **绝不跳过人工审核门禁**：`!item.externalRecord` 原创记录若为 `idea`/`draft`/`reviewed`，严禁直接标为 `published` 或导表更新；仅 `approved`（已通过本地/AI 检查且无 `blocker`）才可在发布页标记或导表对齐自动转 `published`。
2. **绝不破坏 SQLite 多租户与真实数据**：`data/workbench.db` 含用户真实笔记与资料，禁止清空或推倒重建表；禁止移除 `user_id` 复合主外键、外键限制或 `ALTER TABLE` 幂等补列逻辑；手写 `INSERT INTO items` **必须显式列名**（当前 20 列，不能用无列名 `VALUES(...)`）。
3. **绝不触碰平台风控与外部收费依赖**：禁止保存任何小红书 Cookie/登录态、禁止自动抓取平台后台、禁止自动发帖、禁止引入付费联网搜索或无必要第三方 npm 包。
4. **绝不放松密钥与费用护栏**：`.local/`、`data/`、`.env` 严禁打印或进 Git；单包 ≤12000 字节、输出 ≤1600 tokens、`aiOperations` 按 `userId` 并发锁、失败不自动重试、每日人民币护栏、以及非空 `url` 仍强校 HTTPS/无凭据均不可删除。
5. **指标匹配与前端高频坑**：
   - `matchImportedMetricRows` 须保持同批 **1 对 1 贪心最高分分配**（防止如「专升本 | 每日一积03」与「每日一积03」因包含子串重复抢占同一工作台条目）。
   - `history` 按北京时间自然日（`beijingDayKey`）同日覆盖、绝不重复累加。
   - Vue 各页面采用 `v-show` 共存同一 DOM，浏览器回归选择器必须限定页容器（如 `#page-report ...`）。
6. **Git 与测试红线**：未经用户明确授权禁止 `git commit`/`git push`；禁止删测试、跳过断言制造假绿灯。

---

## 4. 下一步待办清单 & 新会话省额启动提示词

- **待办 1（真机体验与实测）**：由用户在浏览器用真实模型试跑「发布管理（改实际标题 / 免填链接标记）→ 数据复盘上传 `.xlsx` 对齐 → AI 漏斗诊断」，记录真实 AI 诊断效果。
- **待办 2（毕设实验与论文素材）**：基于稳定版本设计 A/B 对照实验（`evaluation/`）并整理论文架构与实证章节（参见 [项目总路线.md](项目总路线.md) 第 3–5 节）。
- **待办 3（按需迁云上线）**：复制 `.env.example` 为 `.env` 填好随机密钥与个人邮箱 465 SMTP 授权码，在 Windows 执行 `npm run migrate:creds` 后通过 `docker compose up -d --build` 上线。

**开新会话第一句话建议直接复制**：
> 先只阅读根目录 `AGENTS.md` 和 `HANDOFF.md`（以及执行 `git log -n 2 --stat`），不要读取其他源码文件；简要复述当前约束与我的需求范围，等我确认后再用 `agy-fast` 精确查看需要修改的局部代码。
