# HANDOFF（精简交接卡 · 每次换新会话只覆盖此文件）

> **新 AI 开工铁律**：先读 [AGENTS.md](AGENTS.md) 与本文件，**禁止上来通读全仓库**；先用 `agy-fast` 的 `batch_search`/`quick_outline` 精确定位需要的文件和行段，需要历史详情再按需查阅 [项目总路线.md](项目总路线.md)。

---

## 1. 当前已完成功能、毕设实验与论文成品基线（2026-12-11）

- **产品主闭环（8 页面 + 6 栏设置）**：待写选题（AI 重叠检测/避重，无工时阻断）→ 评估新想法 → 创作空间（轻量 RAG 切片/单双步 SSE 流式起草 + Open Canvas 划选/整篇微调 + 最近 10 版历史回退 + 极简折叠发布前检查）→ **视频制作（独立侧边栏剪映/OpenCut 三栏剪辑台 + 底部镜头时间轴）** → 知识库（`.txt`/`.md`/`.docx`/`.srt`/`.vtt` + 纯本地电子 `.pdf` 体检与在线修改）→ 发布管理（免填链接一键标记）→ 数据复盘（`.xlsx`/`.csv` 导入与别名对齐）→ AI 诊断（极简 3 段式 + 经验卡闭环）。
- **本轮已落地基线（本地提交包含完整「视频制作」独立模块）**：
  - **上一提交 `0fb7c2b`**：多租户网易邮箱 465 SSL 登录 + 服务端滑动拼图人机验证、Open Canvas XML 分层与划选局部微调、多选发布平台前后端白名单校验、纯本地 PDF 体检与知识库在线编辑、双层液态玻璃与 5 套背景、全站中英双语、设置页精简与折叠侧边栏高对比提示。
  - **独立「视频制作」三栏剪辑台（WebAV + Edge-TTS + 真声导入 + 单幕保调倍速 + 画布拖字幕 + 弹性可拖宽分镜）**：在侧边栏「创作空间」正下方新增独立页面 [VideoPage.vue](frontend/src/pages/VideoPage.vue)，参考 **OpenCut / Cutia / 剪映** 采用「顶部栏 + 左弹性分镜栏 + 可拖动竖向分隔条 + 中大画布 + 右 3 页签属性面板 + 底部镜头轨道条」全屏布局（收起侧边栏自动拓宽分镜栏，长口播框自适应增高）；支持选已有稿件或空白脚本；**配音**保留免费 Edge-TTS（含公式口语化）并新增**作者真声导入（单幕/整段上传音频 + 网页按麦录音）**；**单幕独立倍速**（`0.5x~2.0x`，内置纯 JS **WSOLA 保调变速**）；**字幕**支持 8 样式卡片、滚轮字号（`50%~180%`）与**画布鼠标直接拖动定位**（居中磁吸 + 复位）；**背景**精简为「深黑 / 纯白」两套；**播放预览**自动补齐未合成 AI 配音并同步发声；导出标准 H.264/AAC `.mp4`（`@webav/av-cliper@1.2.8`）及 `.srt`/`.wav`。
- **毕设实验与论文同步约定（位于 `E:\GraduationProject\论文成品\`）**：16 项对照实验结果保留在 `evaluation/runs/thesis-eval-2026-12-10-04-18-38/`（DeepSeek 净耗 `¥0.15`，单篇 `¥0.0079`）；**用户要求迭代中间不再反复改动论文 Word，等全部软件功能定版后最后一次性统一更新论文与插图。**
- **验证与运行状态**：`npm run build` 成功（`av-cliper` 懒加载独立分包 54 KB gzip）；`npm test` **197/197 通过**（含 `test/video-tts.test.mjs` 双色背景、单幕倍速与 WSOLA 保调变速单测）；`npm run ui-check`（`local` + `multi_tenant` + 390px）**全部通过，0 控制台错误**；实机无头 Edge 端到端实测画布拖字幕、1.35x 单幕变速、上传作者真声 WAV、点播放自动出声与真实 WebAV 导出 **720×1280 / 26.53s / 4.73 MB 可播放 MP4** 全绿通过且 0 报错，视觉巡检 `01/02/03` 全 PASS；多租户服务正运行在 `http://127.0.0.1:4173/`。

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
