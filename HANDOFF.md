# HANDOFF（精简交接卡 · 每次换新会话只覆盖此文件）

> **新 AI 开工铁律**：先读 [AGENTS.md](AGENTS.md) 与本文件，**禁止上来通读全仓库**；先用 `agy-fast` 的 `batch_search`/`quick_outline` 精确定位需要的文件和行段，需要历史详情再按需查阅 [项目总路线.md](项目总路线.md)。

---

## 1. 当前已完成功能、毕设实验与论文成品基线（2026-12-10）

- **产品主闭环（7 页面 + 5 栏设置）**：待写选题（AI 重叠检测/避重 + 工时硬约束）→ 评估新想法 → 创作空间（轻量 RAG 切片/单双步 SSE 流式起草 + **AI 局部流式微调** + **草稿历史版本最近 10 版与一键回退** + 极简折叠发布前检查）→ 知识库（`.txt`/`.md`/`.docx`/`.srt`/`.vtt` + **PDF 本地免费抽字/页码筛选/扫描检测 + 视觉模型 AI 识图保留公式 + 单张拍照题图识图**）→ **发布管理**（免填链接一键标记并记 `publishedTitle`）→ **数据复盘**（`.xlsx`/`.csv` 导入 + 1 对 1 对齐/记别名）→ **AI 诊断**（极简 3 段式，数据对比默认折叠，每条改法配「拿去改草稿」与「下次写作记住它」）。
- **多租户与安全底座（`AUTH_MODE=local | multi_tenant`）**：默认 `local` 单机免登录（`userId=1`）；配置 `.env` 可切 `multi_tenant`（异步 `scrypt` + 465 SMTP 验证码 + HS256 JWT / `HttpOnly` Refresh 轮换 + `HKDF-SHA256 + AES-256-GCM + AAD` BYOK 托管 + SSRF 防护 + Docker/Caddy）。
- **毕设实证实验与论文成品（2026-12-10 完成）**：
  - **独立评测集与真实对照实验**：新增 [evaluation/thesis-benchmark-cases.json](evaluation/thesis-benchmark-cases.json)（16 项全新未见任务，与开发集完全隔离）与 [evaluation/run-thesis-eval.mjs](evaluation/run-thesis-eval.mjs)（隔离临时库运行，未改动 `data/workbench.db` 与 `.local/`）。实测结果落盘于 `evaluation/runs/thesis-eval-2026-12-10-04-18-38/`（DeepSeek `deepseek-flash` 账户余额 `¥0.69 → ¥0.54`，净耗 `¥0.15`；小米 MiMo `mimo-v2.6-flash` 完成 6 题跨模型对照）：本系统（Group C）将总体分支合规率从基线（A/B 组）的 `62.5%` 提升至 `100%`（16/16），将缺料防编造拦截率、冲突澄清率与原句引文可核验率均由 `0%` 提升至 `100%`，长文末尾证据召回率达 `93.8%`（语义 100%），平均耗时 `3.99 s`、单篇估算成本 `¥0.0079`。
  - **论文成品与答辩材料（位于 `E:\GraduationProject\论文成品\`）**：严格基于广东轻工职业技术大学 2026 届人工智能学院官方 `.doc` 模板生成的 Word 论文（含封面占位符、2026 成绩评定表、任务书填写稿、自动域目录、摘要/关键词、独立前言、约 1.2 万字五章正文、13 张 2x 高清架构/E-R/流程/隔离演示界面/实验图表、7 张三线表、致谢、15 篇可核验参考文献、附录 A/B）及《20 分钟答辩汇报提纲与高频提问应答清单》。
- **工程测试与运行状态**：`npm test` **188/188 通过**（0 失败，0 跳过）；本机服务当前未后台常驻（按需执行 `npm start` 访问 `http://127.0.0.1:4173/`）；仓库内仅 3 个新增未提交评测路径（`evaluation/thesis-benchmark-cases.json`、`evaluation/run-thesis-eval.mjs`、`evaluation/runs/thesis-eval-2026-12-10-04-18-38/`），未执行 `git commit`/`git push`。

---

## 2. 核心文件路径与接口/库约定

- **业务内核与导入**：[domain.mjs](domain.mjs)（5 态状态机、`item.versions` 10 版快照回退、`importMetricsBatch`、`report`、`playbook` 20/10 上限、`diagnoses` 最近 5 条）、[metrics-importer.mjs](metrics-importer.mjs)、[document-importer.mjs](document-importer.mjs)。
- **持久化与认证**：[sqlite-store.mjs](sqlite-store.mjs)（Schema v2，`user_id` 复合主外键；`items` **21 列**含 `versions_json`、`ai_usage_logs.task_label`、`user_providers.selected_models_json`、`ai_guard_settings.last_daily_limit_cny`、`user_meta`）、[store.mjs](store.mjs)、[auth.mjs](auth.mjs)、[crypto-creds.mjs](crypto-creds.mjs)、[mailer.mjs](mailer.mjs)、[rate-limit.mjs](rate-limit.mjs)。
- **AI 与服务路由**：[ai-client.mjs](ai-client.mjs)（拆出 [ai-providers.mjs](ai-providers.mjs) 与 [ai-usage-fallback.mjs](ai-usage-fallback.mjs)）、[ai-workflow.mjs](ai-workflow.mjs)（拆出 [workflow-rag.mjs](workflow-rag.mjs) 与 [workflow-analysis.mjs](workflow-analysis.mjs)）、[server.mjs](server.mjs)。
- **前端工程**：`frontend/src/`（Vue 3 + Naive UI + [useWorkbench.js](frontend/src/composables/useWorkbench.js) + [AiThinkingCard.vue](frontend/src/components/AiThinkingCard.vue) + 5 栏 `components/settings/Settings*Pane.vue` + [pdfImport.js](frontend/src/utils/pdfImport.js)，改前端须重跑 `npm run build` 更新 `dist/`；`public/` 保留 `ai-connection.js` 与 `connect.html`/`connect.js`）。

---

## 3. 绝对不能违反的反向约束与高频踩坑

1. **绝不跳过人工审核门禁**：`!item.externalRecord` 原创记录须处于 `approved`（无 `blocker`）才可标为 `published` 或导表转已发布；任何编辑/微调/恢复历史版本必须使旧审核失效回退 `draft`。
2. **绝不破坏 SQLite 多租户与真实数据**：`data/workbench.db` 含用户真实笔记与资料（17 份资料、15 篇内容），禁止清空或重建；手写 `INSERT INTO items` **必须显式 21 列**（含 `versions_json`）。
3. **绝不触碰平台风控与外部收费依赖**：禁止保存小红书 Cookie、禁止自动抓后台、禁止自动发帖。
4. **绝不放松密钥与费用护栏**：`.local/`、`data/`、`.env` 严禁打印或进 Git；单包 ≤12000 字节、识图单图 ≤1.5 MB、输出 ≤1600 tokens、并发锁、失败不自动重试、每日人民币护栏均不可删。
5. **指标匹配与前端高频坑**：`matchImportedMetricRows` 保持同批 **1 对 1 贪心最高分**；`history` 按 `beijingDayKey` 同日覆写；Vue 页面 `v-show` 共存同一 DOM，回归选择器须限定页容器；`pdfjs-dist` `PDFDocumentProxy` 禁止放进 Vue `ref()`。
6. **Git 与测试红线**：未经用户明确授权禁止 `git commit`/`git push`；禁止删测试造假绿灯。

---

## 4. 下一步待办清单 & 新会话省额启动提示词

- **待办 1（用户核对论文与补填封面信息）**：打开 `E:\GraduationProject\论文成品\面向一人公司的AI运营智能体设计与实现-毕业设计.docx`，补填封面和任务书中的专业、班级、姓名、指导教师与日期，审阅后发导师过目并按需微调；如需将新增评测脚本提交至本地 Git，待用户授权后再提交。
- **待办 2（答辩准备与真机演练）**：按 `E:\GraduationProject\论文成品\答辩汇报提纲与高频提问应答清单.md` 制作 PPT 并演练 5 分钟现场软件演示（含无网兜底流程）；如需调试智谱等视觉模型识图，可另行实测新报错透传细节。
- **待办 3（按需迁云上线）**：复制 `.env.example` 为 `.env`，执行 `npm run migrate:creds` 后通过 `docker compose up -d --build` 上线。

**开新会话第一句话建议直接复制**：
> 先只阅读根目录 `AGENTS.md` 和 `HANDOFF.md`（以及执行 `git log -n 2 --stat`），不要读取其他源码文件；简要复述当前约束与我的需求范围，等我确认后再用 `agy-fast` 精确查看需要修改的局部代码。
