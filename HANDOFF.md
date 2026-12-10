# HANDOFF（精简交接卡 · 每次换新会话只覆盖此文件）

> **新 AI 开工铁律**：先读 [AGENTS.md](AGENTS.md) 与本文件，**禁止上来通读全仓库**；先用 `agy-fast` 的 `batch_search`/`quick_outline` 精确定位需要的文件和行段，需要历史详情再按需查阅 [项目总路线.md](项目总路线.md)。

---

## 1. 当前已完成功能、毕设实验与论文成品基线（2026-12-10）

- **产品主闭环（7 页面 + 6 栏设置）**：待写选题（AI 重叠检测/避重，**已移除每周工时预算拦截**）→ 评估新想法 → 创作空间（轻量 RAG 切片/单双步 SSE 流式起草 + AI 局部流式微调 + 草稿历史版本最近 10 版与一键回退 + 极简折叠发布前检查）→ 知识库（`.txt`/`.md`/`.docx`/`.srt`/`.vtt` + PDF 本地免费抽字/页码筛选/扫描检测 + 视觉模型 AI 识图保留公式 + 单张拍照题图识图）→ 发布管理（免填链接一键标记并记 `publishedTitle`）→ 数据复盘（`.xlsx`/`.csv` 导入 + 1 对 1 对齐/记别名）→ AI 诊断（极简 3 段式，每条改法配「拿去改草稿」与「下次写作记住它」）。
- **本轮打磨升级（2026-12-10，未提交 Git）**：
  - **移除时间成本约束**：前端人设与选题彻底移除「每周可用小时数」和工时展示；后端 `domain.mjs`/`ai-workflow.mjs`/`server.mjs` 移除规划工时阻断（数据库 `weekly_hours`/`estimated_minutes` 保留默认值确保历史库与备份 100% 兼容）。
  - **精简界面冗余小字**：全面清理各页冗长「例如：……」占位示例与啰嗦说明小字。
  - **全站语义变量主题 + 字号布局适配 + 按键级液态玻璃开关**：重构 `frontend/src/theme.js`、`ios-theme.css`、`useWorkbench.js`、`App.vue` 及全部 `.vue` 组件消除写死色值，彻底弃用浏览器 `zoom`，改为全站三档字号与布局密度变量联动（`data-font="s|m|l"`）；在「设置 → 外观与偏好」提供**浅色/深色/跟随系统**、**6 色带色点主色调下拉框**与默认关闭的**液态玻璃风格（Liquid Glass）**开关——保持极简干净底色，经用户同意引入 MIT 零子依赖包 `@wxperia/liquid-glass-vue@1.0.9` 的 `GlassFilter` 滤镜，配合自研 [useLiquidNavPill.js](frontend/src/composables/useLiquidNavPill.js) 与全局按键微物理追踪，将滑行弹簧玻璃胶囊、凸透镜折射、光标扫光与点击果冻回弹全部集中到导航按键、设置菜单、页签与按钮上（关闭时零开销）。
- **毕设实证实验与论文同步成品（位于 `E:\GraduationProject\论文成品\`）**：
  - 独立 16 项对照实验结果保留在 `evaluation/runs/thesis-eval-2026-12-10-04-18-38/`（DeepSeek 净耗 `¥0.15`，Group C 分支合规/缺料拦截/冲突澄清/引文核验均为 `100%`，单篇成本 `¥0.0079`）。
  - 全部 13 张插图、答辩提纲与官方 Word 论文已同步重编覆盖至 `E:\GraduationProject\论文成品\面向一人公司的AI运营智能体设计与实现-毕业设计.docx`（39 页、15,769 汉字、13 图、0 残留、15/15 文献齐备）。
- **验证与运行状态**：`npm run build` 成功；`npm test` **188/188 通过**；`npm run ui-check`（`local` + `multi_tenant` + 深色/6 色主色调下拉/小大字号布局适配/液态玻璃开关 + 390px 窄屏）**全部通过，0 控制台错误**；多态视觉 QA 复检全部 PASS；本机服务已通过后台任务监听 `http://127.0.0.1:4173/`。

---

## 2. 核心文件路径与接口/库约定

- **业务内核与导入**：[domain.mjs](domain.mjs)（5 态状态机、无工时阻断灵活排期、`item.versions` 10 版快照回退、`playbook` 20/10 上限、`diagnoses` 最近 5 条）、[metrics-importer.mjs](metrics-importer.mjs)、[document-importer.mjs](document-importer.mjs)。
- **持久化与认证**：[sqlite-store.mjs](sqlite-store.mjs)（Schema v2，`user_id` 复合主外键；`items` **21 列**含 `versions_json`；`profiles.weekly_hours` 保留作兼容列）、[store.mjs](store.mjs)、[auth.mjs](auth.mjs)、[crypto-creds.mjs](crypto-creds.mjs)、[mailer.mjs](mailer.mjs)、[rate-limit.mjs](rate-limit.mjs)。
- **AI 与服务路由**：[ai-client.mjs](ai-client.mjs)（+ `ai-providers.mjs`、`ai-usage-fallback.mjs`）、[ai-workflow.mjs](ai-workflow.mjs)（+ `workflow-rag.mjs`、`workflow-analysis.mjs`）、[server.mjs](server.mjs)。
- **前端工程**：`frontend/src/`（Vue 3 + Naive UI + [theme.js](frontend/src/theme.js) + [ios-theme.css](frontend/src/styles/ios-theme.css) + [useWorkbench.js](frontend/src/composables/useWorkbench.js) + 6 栏 `components/settings/Settings*Pane.vue` + [pdfImport.js](frontend/src/utils/pdfImport.js)，改前端须重跑 `npm run build` 更新 `dist/`）。

---

## 3. 绝对不能违反的反向约束与高频踩坑

1. **绝不跳过人工审核门禁**：`!item.externalRecord` 原创记录须处于 `approved`（无 `blocker`）才可标为 `published` 或导表转已发布；任何编辑/微调/恢复历史版本必须使旧审核失效回退 `draft`。
2. **绝不破坏 SQLite 多租户与真实数据**：`data/workbench.db` 含用户真实笔记与资料（17 份资料、15 篇内容），禁止清空或重建；手写 `INSERT INTO items` **必须显式 21 列**（含 `versions_json`）。
3. **绝不触碰平台风控与外部收费依赖**：禁止保存小红书 Cookie、禁止自动抓后台、禁止自动发帖；液态玻璃仅用 MIT 零子依赖包 `@wxperia/liquid-glass-vue@1.0.9` 且默认关闭。
4. **绝不放松密钥与费用护栏**：`.local/`、`data/`、`.env` 严禁打印或进 Git；单包 ≤12000 字节、识图单图 ≤1.5 MB、输出 ≤1600 tokens、并发锁、失败不自动重试、每日人民币护栏均不可删。
5. **前端高频坑**：Naive UI `darkTheme` 默认会把主按钮文字染黑，必须在 `theme.js` 的 `Button` 中显式写白 `textColorPrimary`/`textColorDisabledPrimary`；`pdfjs-dist` `PDFDocumentProxy` 禁止放进 Vue `ref()`。
6. **Git 与测试红线**：当前工作区有本轮未提交改动（HEAD 为 `d2c5fa4`，领先 `origin/main` 6 个提交），未经用户明确授权禁止 `git commit`/`git push`。

---

## 4. 下一步待办清单 & 新会话省额启动提示词

- **待办 1（用户试用并决定是否提交 Git）**：打开 `http://127.0.0.1:4173/` 体验精简文案、无工时限制选题及「设置 → 外观与偏好」中的深色模式、4 组主色调与液态玻璃开关；确认满意后由用户授权再执行本地提交或推送。
- **待办 2（核对同步版论文并补填封面）**：关闭旧版 Word 后可直接用 `E:\GraduationProject\论文成品\面向一人公司的AI运营智能体设计与实现-毕业设计-最新同步版.docx` 替换原文件，补填封面/任务书的姓名、班级与指导教师信息。
- **待办 3（答辩演练与按需迁云）**：按 `E:\GraduationProject\论文成品\答辩汇报提纲与高频提问应答清单.md` 制作 PPT 并演练 5 分钟现场软件演示。

**开新会话第一句话建议直接复制**：
> 先只阅读根目录 `AGENTS.md` 和 `HANDOFF.md`（以及执行 `git log -n 2 --stat`），不要读取其他源码文件；简要复述当前约束与我的需求范围，等我确认后再用 `agy-fast` 精确查看需要修改的局部代码。
