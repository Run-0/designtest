# HANDOFF（精简交接卡 · 每次换新会话只覆盖此文件）

> **新 AI 开工铁律**：先读 [AGENTS.md](AGENTS.md) 与本文件，**禁止上来通读全仓库**；先用 `agy-fast` 的 `batch_search`/`quick_outline` 精确定位需要的文件和行段，需要历史详情再按需查阅 [项目总路线.md](项目总路线.md)。

---

## 1. 当前已完成功能、毕设实验与论文成品基线（2026-12-11）

- **产品主闭环（8 页面 + 6 栏设置）**：待写选题（AI 重叠检测/避重，无工时阻断）→ 评估新想法 → 创作空间（轻量 RAG 切片/单双步 SSE 流式起草 + Open Canvas 划选/整篇微调 + 最近 10 版历史回退 + 极简折叠发布前检查）→ **视频制作（独立侧边栏剪映/OpenCut 三栏剪辑台 + 底部镜头时间轴）** → 知识库（`.txt`/`.md`/`.docx`/`.srt`/`.vtt` + 纯本地电子 `.pdf` 体检与在线修改）→ 发布管理（免填链接一键标记）→ 数据复盘（`.xlsx`/`.csv` 导入与别名对齐）→ AI 诊断（极简 3 段式 + 经验卡闭环）。
- **本轮已提交基线（含独立「视频制作」三栏剪辑台与跨行业 6 大动态视觉积木 + 转场引擎）**：
  - **独立视频制作细节打磨**：删去顶部重复黑白切换与「空白脚本」的「（手写）」字样；切「空白脚本」或切其他文章时彻底清空旧素材/BGM/真声/旧成品并同步跟进创作空间选中的新文章；移除前后端无法念中文的 `Ava · English` 声线（保留 5 个中文神经声线）；清理导出视频顶部白色分段横条与底部跳动声波线，画面极致干净。
  - **跨行业通用动态视觉积木 + 镜头转场（零 Python / 零额外费用）**：新增 [videoMotionGraphics.js](frontend/src/utils/videoMotionGraphics.js) 并在 [video-tts.mjs](video-tts.mjs)、[workflow-analysis.mjs](workflow-analysis.mjs)、[videoStudioEngine.js](frontend/src/utils/videoStudioEngine.js) 与 [VideoPage.vue](frontend/src/pages/VideoPage.vue) 全链路贯通 **6 种跨行业动态积木**（荧光笔金句含跨行高亮 / 逐步推导流程图 / 正反对比红线划掉 / 大数字滚动冲击 / 动态柱状图 / 一笔画曲线填色）+ 无动画 + 4 种镜头转场（淡入 / 向上推入 / 缩放推进 / 无）；AI 拆镜与 0 费用本地拆镜均自动按语义逐幕配好动效；右侧新增第 4 页签「动画」按当前镜头实时编辑参数，左栏仅留极简小药丸不显臃肿。
- **验证与运行状态**：`npm run build` 成功（`av-cliper` 懒加载 54 KB gzip）；`npm test` **198/198 通过**（含跨行业动效清洗与智能匹配单测）；`npm run ui-check`（`local` + `multi_tenant` + 390px）**全部通过，0 控制台错误**；无头 Edge 实测 6 种动效全套截图与 WebAV 导出 **720×1280 / 35.23s / 5.16 MB 可播放 MP4** 全绿通过，6 图视觉巡检 **ALL PASS**；多租户服务正运行在 `http://127.0.0.1:4173/`。

---

## 2. 核心文件路径与接口/库约定

- **业务内核与导入**：[domain.mjs](domain.mjs)（5 态状态机、无工时阻断、`PATCH /api/sources/:id`、`item.versions` 10 版快照、`playbook` 20/10、`diagnoses` 最近 5 条）、[metrics-importer.mjs](metrics-importer.mjs)、[document-importer.mjs](document-importer.mjs)。
- **持久化与认证**：[sqlite-store.mjs](sqlite-store.mjs)（Schema v2，`user_id` 复合主外键；`items` **21 列**含 `versions_json`；`profiles.weekly_hours` 保留作兼容列）、[store.mjs](store.mjs)、[auth.mjs](auth.mjs)、[crypto-creds.mjs](crypto-creds.mjs)、[mailer.mjs](mailer.mjs)、[rate-limit.mjs](rate-limit.mjs)。
- **AI 与服务路由**：[ai-client.mjs](ai-client.mjs)（+ `ai-providers.mjs`、`ai-usage-fallback.mjs`，纯文本受控通道）、[ai-workflow.mjs](ai-workflow.mjs)（+ `workflow-rag.mjs`、`workflow-analysis.mjs`）、[server.mjs](server.mjs)。
- **前端工程**：`frontend/src/`（Vue 3 + Naive UI + [theme.js](frontend/src/theme.js) + [i18n/index.js](frontend/src/i18n/index.js) + [ios-theme.css](frontend/src/styles/ios-theme.css) + [useWorkbench.js](frontend/src/composables/useWorkbench.js) + [useLiquidNavPill.js](frontend/src/composables/useLiquidNavPill.js) + 6 栏 `components/settings/Settings*Pane.vue` + [pdfImport.js](frontend/src/utils/pdfImport.js)，改前端须重跑 `npm run build` 更新 `dist/`）。

---

## 3. 绝对不能违反的反向约束与高频踩坑

1. **绝不跳过人工审核门禁**：`!item.externalRecord` 原创记录须处于 `approved`（无 `blocker`）才可标为 `published` 或导表转已发布；任何编辑/微调/恢复历史版本必须使旧审核失效回退 `draft`。
2. **绝不破坏 SQLite 多租户与真实数据**：`data/workbench.db` 含用户真实笔记与资料（17 份资料、15 篇内容），禁止清空或重建；手写 `INSERT INTO items` **必须显式 21 列**（含 `versions_json`）。
3. **绝不触碰平台风控与越界依赖**：禁止保存小红书 Cookie、禁止自动抓后台、禁止自动发帖；液态玻璃仅用 MIT 零子依赖包 `@wxperia/liquid-glass-vue@1.0.9` 且默认关闭；知识库仅保留纯本地电子 PDF 提取（`pdfjs-dist` 零 CDN）。
4. **绝不放松密钥与费用护栏**：`.local/`、`data/`、`.env` 严禁打印或进 Git；单包 ≤12000 字节、输出 ≤1600 tokens、并发锁、失败不自动重试、每日人民币护栏均不可删。
5. **前端高频坑 & UI 铁律**：**凡用户一眼能看懂的地方绝不偷加解释性小字、副标题或括号补充**（如禁止写 `管理员（含继承资产）`、`按个人账号强隔离` 等）；Naive UI `darkTheme` 主按钮文字必须在 `theme.js` 中显式写白；`<n-popover>` / 下拉浮层须保持实色底板避免深色液态玻璃下底层表单透字；`<n-modal>` 内层根元素不要加 `v-if`；`pdfjs-dist` `PDFDocumentProxy` 禁止放进 Vue `ref()`；窄屏 `.settings-modal-nav` 须保持 `position: relative`。
6. **Git 红线**：当前分支仅留本地提交，未经用户明确授权禁止 `git commit`/`git push`。

---

## 4. 下一步待办清单 & 新会话省额启动提示词

- **待办 1（首次注册认领管理员与旧数据）**：打开 `http://127.0.0.1:4173/` 切换到「邮箱注册」，用网易管理员邮箱收真实验证码完成注册，自动继承 18 份资料、15 篇内容与 3 个已迁移 AI 渠道；随后可顺手试一下「邮箱验证码快捷登录」。
- **待办 2（全部软件改动定版后再统一提交 Git 与一次性更新论文）**：确认登录体验、侧边栏液态玻璃动态和全部细节满意后，先按授权统一提交 Git，最后一次性同步更新论文 Word 与答辩提纲。

**开新会话第一句话建议直接复制**：
> 先只阅读根目录 `AGENTS.md` 和 `HANDOFF.md`（以及执行 `git log -n 2 --stat`），不要读取其他源码文件；简要复述当前约束与我的需求范围，等我确认后再用 `agy-fast` 精确查看需要修改的局部代码。
