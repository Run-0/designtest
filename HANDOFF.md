# HANDOFF（精简交接卡 · 每次换新会话只覆盖此文件）

> **新 AI 开工铁律**：先读 [AGENTS.md](AGENTS.md) 与本文件，**禁止上来通读全仓库**；先用 `agy-fast` 的 `batch_search`/`quick_outline` 精确定位需要的文件和行段，需要历史详情再按需查阅 [项目总路线.md](项目总路线.md)。

---

## 1. 当前已完成功能、毕设实验与论文成品基线（2026-12-10）

- **产品主闭环（7 页面 + 6 栏设置）**：待写选题（AI 重叠检测/避重，无工时阻断）→ 评估新想法 → 创作空间（轻量 RAG 切片/单双步 SSE 流式起草 + AI 局部流式微调 + 草稿历史版本最近 10 版一键回退 + 极简折叠发布前检查）→ 知识库（`.txt`/`.md`/`.docx`/`.srt`/`.vtt` + **纯本地电子文字 `.pdf` 免费提取与扫描件/公式/乱码自动体检拦截** + **在线修改资料标题/正文** + 精简去网址/去冗余分类）→ 发布管理（免填链接一键标记并记 `publishedTitle`）→ 数据复盘（`.xlsx`/`.csv` 导入 + 1 对 1 对齐/记别名）→ AI 诊断（极简 3 段式，每条改法配「拿去改草稿」与「下次写作记住它」）。
- **本轮未提交改动汇总（在本地基线 `1221a0e` 之上，尚未提交 Git）**：
  - **知识库纯本地 PDF 体检 + 在线编辑 + 表单瘦身**：彻底移除 AI 视觉识图（`chatVision`/`ocrImageToSourceText`/`POST /api/sources/ocr-image` 返回 404）；新增 `analyzePdfPageText` 自动识别扫描件（红灯拦截）、数学公式/乱码（黄灯默认禁用+勾选放行）；新增 `PATCH /api/sources/:id` 与资料修改弹窗，删除导入表单网址输入与「历史笔记/对标」下拉（仅自动区分参考文本 / 视频字幕）。
  - **API 模型单条删除**：在「设置 → 模型与连接」的模型选择弹窗每行新增 `×` 删除按钮，即时持久化并在删除当前激活模型时自动切换至剩余可用模型。
  - **双层分离液态玻璃悬浮动态 + 5 套淡雅背景 + 双语下拉**：升级 [useLiquidNavPill.js](frontend/src/composables/useLiquidNavPill.js) 为「双层分离」（`.lg-glide-pill` 稳态停靠激活项 + `.lg-hover-pill` 独立透明光学胶囊丝滑追随鼠标划过主侧边栏/分组按钮/设置菜单，移出区域原地淡出绝不倒飞乱跳）；「外观与偏好」支持 5 套淡雅背景（纯净留白 / 极淡晨雾 / 柔彩薄纱 / 微点纸纹 / 极细格栅，浅深色配套）及零依赖 `简体中文 / English` 语言下拉框。
  - **大厂极简登录页 + 服务端滑动拼图人机验证 + 网易邮箱 465 SSL 已正式启用**：新增 [captcha.mjs](captcha.mjs)（`GET /api/auth/captcha` + `POST /api/auth/captcha/verify`），后端实时随机生成无明文 `targetX` 的拼图 SVG、校验人类拖动轨迹与 ±6px 对齐（3 次错位作废）并签发严格单次绑定 IP 的 `captchaToken`，在 `POST /api/auth/send-code` 强制消费防脚本刷信；[AuthPage.vue](frontend/src/components/AuthPage.vue) 重塑为 Apple/Linear/DeepSeek 极简居中单卡风（去掉全部顶部套娃 Tab 与多余副标题，注册 3 项、重置密码保留二次确认），配套 [SliderCaptchaModal.vue](frontend/src/components/SliderCaptchaModal.vue) 滑动拼图弹窗；[SettingsAccountPane.vue](frontend/src/components/settings/SettingsAccountPane.vue) 改为单卡三行布局、修改密码收进弹窗、移除「退出所有设备」并将红色「退出登录」置于右下角。本机 `.env`（gitignored）已通过 `smtp.yeah.net:465` SSL 实测，已备份库并完成 3 个 AI 渠道（DeepSeek / 智谱 GLM / 小米 MiMo）无损迁移，正以 **`AUTH_MODE=multi_tenant` + `MAIL_MODE=smtp`** 运行在 `http://127.0.0.1:4173/`。
- **毕设实验与论文同步约定（位于 `E:\GraduationProject\论文成品\`）**：
  - 独立 16 项对照实验结果保留在 `evaluation/runs/thesis-eval-2026-12-10-04-18-38/`（DeepSeek 净耗 `¥0.15`，Group C 分支合规/缺料拦截/冲突澄清/引文核验均为 `100%`，单篇成本 `¥0.0079`）。
  - **用户明确要求：后续产品迭代中间不再反复改动论文 Word，等全部功能彻底定版后最后一次性统一更新论文与插图。**
  - **任意供应商彻底删除 + 全设置页精简 + 折叠侧边栏提示修复 + 创作空间引文栏/圆角页签 + 人设底稿重构透传 AI**：[ai-client.mjs](ai-client.mjs) / [sqlite-store.mjs](sqlite-store.mjs) 支持彻底删除任意供应商（含内置预设）并清空密钥，可在「+ 添加渠道」空白加回；删除设置页冗余解释小字与无用的「快捷键与关于」区块，字体简化为「小 / 标准 / 大」；[SidebarNav.vue](frontend/src/components/SidebarNav.vue) 与 [theme.js](frontend/src/theme.js) 修复折叠侧边栏 Tooltip 白底白字并去除点击黑框；[StudioPage.vue](frontend/src/pages/StudioPage.vue) 右侧「引用依据摘录」栏拓宽至 `clamp(360px, 34%, 430px)` 并新增「收起 / 展开」；[SourcesPage.vue](frontend/src/pages/SourcesPage.vue) 与 [StudioPage.vue](frontend/src/pages/StudioPage.vue) 顶部页签改为 `10px` 圆角玻璃悬停；[SettingsProfilePane.vue](frontend/src/components/settings/SettingsProfilePane.vue) 删去「工作空间名称」「当前目标」，「发布平台」升级为可自定义下拉框（小红书图文 / 抖音 / B站 / YouTube），新增选填「写作要求与禁忌（`writingRules` / `profiles.writing_rules`）」，并全链路透传 `platform` 与 `writingRules` 至 [ai-workflow.mjs](ai-workflow.mjs) 起草/选题/评估与 [workflow-analysis.mjs](workflow-analysis.mjs) 微调/诊断。
  - **多选发布平台（前后端严控文字白名单）+ Open Canvas / Novel 风格「AI 局部微调」全面升级**：[SettingsProfilePane.vue](frontend/src/components/settings/SettingsProfilePane.vue) 与 [domain.mjs](domain.mjs)（`validatePlatformList`）为多选「发布平台」加上前后端双重强白名单校验（仅允许中文/英文字母/数字/词间空格，严禁一切标点、符号、表情和换行；最多 6 个、单个 ≤ 20 字、总长 ≤ 100 字，自动去重）；[workflow-analysis.mjs](workflow-analysis.mjs) 与 [server.mjs](server.mjs) 借鉴 Open Canvas 重构 `refineAiDraft` 为 XML 分层提示词（`<instruction>` 置顶最高优先 + 底部复核）并支持鼠标划选局部改写与流式替换；[StudioPage.vue](frontend/src/pages/StudioPage.vue) 与 [ModelSelector.vue](frontend/src/components/ModelSelector.vue) 将编辑器底部整理为单行工具栏 + 一体式指挥条 + 一键「撤回」。
- **验证与运行状态**：`npm run build` 成功；`npm test` **192/192 通过**（含划选局部替换与偏移拦截测试）；`npm run ui-check`（`local` + `multi_tenant` + 390px，含多选平台、划选胶囊与极简微调条校验）**全部通过，0 控制台错误**；多租户服务正运行在 `http://127.0.0.1:4173/`。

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
6. **Git 红线**：当前工作区有本轮未提交改动（HEAD 为 `1221a0e`，领先 `origin/main` 7 个提交），未经用户明确授权禁止 `git commit`/`git push`。

---

## 4. 下一步待办清单 & 新会话省额启动提示词

- **待办 1（首次注册认领管理员与旧数据）**：打开 `http://127.0.0.1:4173/` 切换到「邮箱注册」，用网易管理员邮箱收真实验证码完成注册，自动继承 18 份资料、15 篇内容与 3 个已迁移 AI 渠道；随后可顺手试一下「邮箱验证码快捷登录」。
- **待办 2（全部软件改动定版后再统一提交 Git 与一次性更新论文）**：确认登录体验、侧边栏液态玻璃动态和全部细节满意后，先按授权统一提交 Git，最后一次性同步更新论文 Word 与答辩提纲。

**开新会话第一句话建议直接复制**：
> 先只阅读根目录 `AGENTS.md` 和 `HANDOFF.md`（以及执行 `git log -n 2 --stat`），不要读取其他源码文件；简要复述当前约束与我的需求范围，等我确认后再用 `agy-fast` 精确查看需要修改的局部代码。
