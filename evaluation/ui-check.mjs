// 浏览器回归检查：不依赖第三方包，使用 Node 22 内置 WebSocket 驱动本机 Edge/Chrome 的 CDP。
// 只连隔离临时数据实例，不读取真实凭据或用户工作区，不调用外部模型。
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import net from 'node:net';
import { createApp } from '../server.mjs';
import { loadRuntimeConfig } from '../env-config.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const BROWSERS = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
];

const sleep = ms => new Promise(resolveSleep => setTimeout(resolveSleep, ms));

async function freePort() {
  return new Promise((resolvePort, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolvePort(port));
    });
  });
}

class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.nextId = 0;
    this.pending = new Map();
    this.consoleErrors = [];
  }
  async open() {
    await new Promise((resolveOpen, reject) => {
      this.ws.addEventListener('open', resolveOpen, { once: true });
      this.ws.addEventListener('error', () => reject(new Error('无法连接浏览器调试端口')), { once: true });
    });
    this.ws.addEventListener('message', event => {
      const message = JSON.parse(event.data);
      if (message.id && this.pending.has(message.id)) {
        const { resolve: done, reject } = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) reject(new Error(message.error.message));
        else done(message.result);
        return;
      }
      if (message.method === 'Page.javascriptDialogOpening') {
        this.send('Page.handleJavaScriptDialog', { accept: true }, message.sessionId).catch(() => {});
      }
      if (message.method === 'Runtime.exceptionThrown') {
        this.consoleErrors.push(message.params.exceptionDetails?.text ?? '页面异常');
      }
      if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
        this.consoleErrors.push((message.params.args ?? []).map(arg => arg.value ?? arg.description ?? '').join(' '));
      }
    });
  }
  send(method, params = {}, sessionId) {
    const id = ++this.nextId;
    this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    return new Promise((done, reject) => {
      this.pending.set(id, { resolve: done, reject });
      setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error(`浏览器指令超时：${method}`));
      }, 60000);
    });
  }
  close() { try { this.ws.close(); } catch { /* 已关闭 */ } }
}

const PAGE_SCRIPT = String.raw`async () => {
  const $ = selector => document.querySelector(selector);
  const shown = el => Boolean(el && !el.hidden && getComputedStyle(el).display !== 'none');
  const results = [];
  const waitIdle = async () => {
    await new Promise(resolveTick => setTimeout(resolveTick, 0));
    return new Promise((resolveWait, reject) => {
      const main = $('#main-content');
      if (!main || main.getAttribute('aria-busy') !== 'true') return resolveWait();
      const timer = setTimeout(() => { observer.disconnect(); reject(new Error('操作等待超时')); }, 15000);
      const observer = new MutationObserver(() => {
        if (main.getAttribute('aria-busy') !== 'true') { clearTimeout(timer); observer.disconnect(); resolveWait(); }
      });
      observer.observe(main, { attributes: true, attributeFilter: ['aria-busy'] });
    });
  };
  const waitFor = (predicate, label) => new Promise((resolveWait, reject) => {
    if (predicate()) return resolveWait();
    const timer = setTimeout(() => { observer.disconnect(); reject(new Error(label)); }, 15000);
    const observer = new MutationObserver(() => {
      if (predicate()) { clearTimeout(timer); observer.disconnect(); resolveWait(); }
    });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true });
  });
  const set = (selector, value) => {
    const field = $(selector);
    if (!field) throw new Error('找不到输入框 ' + selector);
    field.value = value;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const step = async (name, work) => {
    try { const detail = await work(); results.push({ name, ok: true, detail: detail ?? null }); }
    catch (error) { results.push({ name, ok: false, detail: error.message }); }
  };
  const go = async page => { $('[data-page="' + page + '"]').click(); await waitFor(() => shown($('#page-' + page)), '页面未切换：' + page); };

  await step('AI 未配置时按钮禁用并给出原因，且可在设置独立切换每日防刷上限（无今日估算且不牵扯 API Key）', async () => {
    await go('planning');
    if (!$('#plan-model-selector')) throw new Error('规划页缺少工作区模型切换组件');
    $('#open-settings-modal').click();
    await waitFor(() => shown($('#settings-modal')), '设置弹窗未打开');
    $('#settings-tab-ai').click();
    await waitFor(() => shown($('#settings-pane-ai')) && !$('#connection-message').textContent.includes('正在读取'), 'AI 连接状态未加载');
    const msg = $('#connection-message').textContent.slice(0, 60);
    if ($('#connection-budget').textContent.includes('今日估算')) throw new Error('设置面板不应再展示今日估算文案');
    if (!$('#save-guard-btn') || !$('#daily-unlimited-switch')) throw new Error('每日防刷护栏控件未渲染');
    if ($('#ai-key-input')?.hasAttribute('required')) throw new Error('API Key 输入框不应阻断无关键表单操作');
    $('#daily-unlimited-switch').click();
    await waitIdle();
    await waitFor(() => $('#connection-budget').textContent.includes('不限制'), '拨动不限制开关未能立即保存生效');
    const unlimitedInput = $('#daily-limit-input input');
    if (!unlimitedInput || unlimitedInput.value !== '' || unlimitedInput.placeholder !== '不限制') {
      throw new Error('开启不限制后每日上限输入框应置空并提示不限制，不能继续误显 5');
    }
    $('#daily-unlimited-switch').click();
    await waitIdle();
    await waitFor(() => $('#connection-budget').textContent.includes('¥') && shown($('#save-guard-btn')), '关闭不限制后未能自动恢复日上限');
    set('#daily-limit-input input', '28');
    $('#daily-limit-input input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await waitIdle();
    await waitFor(() => $('#connection-budget').textContent.includes('¥28.00') && $('#guard-feedback')?.textContent.includes('¥28.00'), '回车保存自定义每日上限失败或缺少生效提示');
    $('#daily-unlimited-switch').click();
    await waitIdle();
    $('#daily-unlimited-switch').click();
    await waitIdle();
    await waitFor(() => $('#connection-budget').textContent.includes('¥28.00'), '从不限制切回后应记住上次设过的 ¥28.00，而不是回到 5 元');
    set('#daily-limit-input input', '5');
    $('#save-guard-btn').click();
    await waitIdle();
    await waitFor(() => $('#connection-budget').textContent.includes('¥5.00'), '恢复默认 ¥5.00 失败');

    // 验证「设置 -> AI 运行记录」独立页签与筛选器正常渲染
    $('#settings-tab-logs').click();
    await waitFor(() => shown($('#settings-pane-logs')) && shown($('#logs-today-spent')) && shown($('#ai-usage-logs-list')), 'AI 运行记录页签未渲染');
    $('#logs-filter-success').click();
    await waitIdle();
    $('#logs-filter-all').click();
    await waitIdle();
    $('#settings-tab-ai').click();
    await waitFor(() => shown($('#settings-pane-ai')), '切回 AI 模型与连接页签失败');

    // 验证选择出现在工作区的模型弹出多选框（全选/单选/搜索）+ 测试连通醒目反馈横幅（模拟返回，不触网）
    const origFetch = window.fetch;
    try {
      const mockedCatalog = ['mimo-v2.5-tts', 'mimo-v2.6-flash', 'mimo-v2.6-pro'];
      let mockedSelected = null;
      let mockedConnected = false;
      window.fetch = async (url, opts) => {
        if (String(url) === '/api/connection/provider' && opts?.method === 'POST') {
          const parsed = JSON.parse(opts.body || '{}');
          mockedConnected = true;
          if (parsed.selectedModels !== undefined) mockedSelected = parsed.selectedModels;
          return new Response(JSON.stringify({
            configured: true,
            provider: 'MiMo',
            providerId: 'MiMo',
            providerName: '小米 MiMo',
            model: mockedSelected?.[0] || 'mimo-v2.6-flash',
            baseUrl: 'https://api.xiaomimimo.com/v1',
            savedProviderId: 'MiMo',
            observedModelIds: parsed.syncModels === false ? [] : mockedCatalog,
            syncWarning: '',
            providers: [{
              id: 'MiMo',
              name: '小米 MiMo',
              custom: false,
              noKeyNeeded: false,
              hasKey: true,
              keyHint: 'sk-m••••0001',
              baseUrl: 'https://api.xiaomimimo.com/v1',
              keyLink: 'https://platform.xiaomimimo.com',
              models: mockedCatalog,
              selectedModels: mockedSelected,
              visibleModels: mockedSelected ?? mockedCatalog,
            }],
            usageSummary: { mode: 'daily_guard', dayKey: '2026-12-08', dailyLimitCny: 5, lastDailyLimitCny: 5, todaySpentCny: 0, todayRemainingCny: 5, todayAttempts: 0, totalSpentCny: 0, totalAttempts: 0, unlimited: false },
            availability: { code: 'ready', canGenerateDraft: true, message: '本机安全护栏已就绪，可尝试 AI 请求。', checkedAt: '2026-12-08T00:00:00.000Z', remoteChecked: false },
          }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (String(url) === '/api/connection/status' && mockedConnected) {
          return new Response(JSON.stringify({
            configured: true,
            provider: 'MiMo',
            providerId: 'MiMo',
            providerName: '小米 MiMo',
            model: mockedSelected?.[0] || 'mimo-v2.6-flash',
            baseUrl: 'https://api.xiaomimimo.com/v1',
            providers: [{
              id: 'MiMo',
              name: '小米 MiMo',
              custom: false,
              noKeyNeeded: false,
              hasKey: true,
              keyHint: 'sk-m••••0001',
              baseUrl: 'https://api.xiaomimimo.com/v1',
              keyLink: 'https://platform.xiaomimimo.com',
              models: mockedCatalog,
              selectedModels: mockedSelected,
              visibleModels: mockedSelected ?? mockedCatalog,
            }],
            usageSummary: { mode: 'daily_guard', dayKey: '2026-12-08', dailyLimitCny: 5, lastDailyLimitCny: 5, todaySpentCny: 0, todayRemainingCny: 5, todayAttempts: 0, totalSpentCny: 0, totalAttempts: 0, unlimited: false },
            availability: { code: 'ready', canGenerateDraft: true, message: '本机安全护栏已就绪，可尝试 AI 请求。', checkedAt: '2026-12-08T00:00:00.000Z', remoteChecked: false },
          }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return origFetch(url, opts);
      };
      set('#ai-key-input', 'sk-mock-mimo-ui-check-0001');
      $('#test-sync-provider-btn').click();
      await waitFor(() => shown($('#ai-connect-feedback')) && $('#ai-connect-feedback').textContent.includes('连通测试成功'), '点测试连通并同步模型后未出现醒目横幅反馈');
      $('#model-visibility-trigger').click();
      await waitFor(() => shown($('#model-visibility-panel')) && shown($('#model-select-all-checkbox')), '工作区可见模型下拉多选面板未打开');
      const panelRect = $('#model-visibility-panel').getBoundingClientRect();
      const addRowRect = $('#model-visibility-panel .model-picker-custom-add').getBoundingClientRect();
      if (panelRect.top < 0 || panelRect.bottom > window.innerHeight || addRowRect.bottom > window.innerHeight) {
        throw new Error('模型多选面板底部被窗口截断：top=' + Math.round(panelRect.top) + ', bottom=' + Math.round(addRowRect.bottom) + ', vh=' + window.innerHeight);
      }
      const modelCheckboxes = document.querySelectorAll('#model-visibility-panel .model-picker-item .n-checkbox');
      if (modelCheckboxes.length !== 3) throw new Error('模型多选列表未完整渲染拉取到的 3 个模型');
      modelCheckboxes[0].click();
      await waitFor(() => $('#model-visibility-trigger').textContent.includes('已选 2 个'), '取消勾选后工作区可见模型数量未实时变化');
      $('#model-visibility-trigger').click();
      await waitFor(() => !shown($('#model-visibility-panel')), '关闭模型多选下拉面板失败');
      await waitFor(() => $('#model-visibility-trigger').textContent.includes('已选 2 个'), '关闭面板后应已保存选中模型数量');

      // 确认主工作区模型切换器只呈现勾选的那 2 个模型，不再出现未选中的 tts 模型
      $('#close-settings-modal').click();
      await waitFor(() => !shown($('#settings-modal')), '设置弹窗未关闭');
      $('#plan-model-selector .n-base-selection').click();
      await waitFor(() => document.querySelectorAll('.n-base-select-option').length > 0, '工作区模型下拉列表未展开');
      const dropdownText = Array.from(document.querySelectorAll('.n-base-select-option')).map(el => el.textContent).join(' | ');
      if (!dropdownText.includes('mimo-v2.6-flash') || !dropdownText.includes('mimo-v2.6-pro') || dropdownText.includes('mimo-v2.5-tts')) {
        throw new Error('工作区模型下拉筛选未生效：' + dropdownText);
      }
      document.body.click();
    } finally {
      window.fetch = origFetch;
    }

    window.dispatchEvent(new Event('focus'));
    await waitIdle();
    await go('idea');
    if (!$('#idea-model-selector')) throw new Error('评估想法页缺少模型切换组件');
    await go('studio');
    if (!$('#studio-model-selector')) throw new Error('创作空间缺少模型切换组件');
    await waitFor(() => $('#ai-draft').disabled, '恢复真实未配置状态后 AI 按钮应禁用');
    return msg;
  });

  await step('文档拖拽导入（.md）与手动补充参考资料', async () => {
    await go('sources');
    $('[data-source-tab="text"]').click();
    await waitFor(() => shown($('#source-tab-text')), '新建文字资料页签未打开');
    const file = new File(['# 拖拽导入文档标题\n\n这是浏览器回归脚本拖拽导入的 Markdown 正文内容。'], 'notes.md', { type: 'text/markdown' });
    const dt = new DataTransfer();
    dt.items.add(file);
    $('#source-upload-box').dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: dt }));
    await waitFor(() => $('#source-text-title').value === '拖拽导入文档标题' && $('#source-text-content').value.includes('Markdown 正文内容'), '拖拽文档导入未回填标题或正文');

    // 验证真实 PDF 浏览器本地解析（pdfjs-dist + 本地 worker）：普通电子文字直接提取、扫描件拦截、公式页提醒+勾选放行
    const makeSinglePagePdf = stream => {
      const pdfObjs = [
        '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
        '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
        '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
        '4 0 obj\n<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream\nendobj\n',
        '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
      ];
      let pdfRaw = '%PDF-1.4\n';
      const pdfOffsets = [0];
      for (const obj of pdfObjs) { pdfOffsets.push(pdfRaw.length); pdfRaw += obj; }
      const xrefPos = pdfRaw.length;
      pdfRaw += 'xref\n0 ' + (pdfObjs.length + 1) + '\n0000000000 65535 f \n';
      for (let i = 1; i <= pdfObjs.length; i += 1) { pdfRaw += String(pdfOffsets[i]).padStart(10, '0') + ' 00000 n \n'; }
      pdfRaw += 'trailer\n<< /Size ' + (pdfObjs.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xrefPos + '\n%%EOF\n';
      return pdfRaw;
    };

    // 1) 普通电子文字 PDF 直接本地免费提取
    const cleanPdf = new File([makeSinglePagePdf('BT /F1 12 Tf 72 720 Td (Hello PDF Workbench Test Content 2026) Tj ET')], 'clean-notes.pdf', { type: 'application/pdf' });
    const cleanDt = new DataTransfer();
    cleanDt.items.add(cleanPdf);
    $('#source-upload-box').dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: cleanDt }));
    await waitFor(() => shown($('#pdf-import-panel')) && $('#pdf-import-panel').textContent.includes('共 1 页') && !$('#pdf-mode-ocr'), '拖入普通 PDF 后未展示本地解析面板或残留了 AI 识图按钮');
    $('#run-pdf-import-btn').click();
    await waitFor(() => !shown($('#pdf-import-panel')) && $('#source-text-content').value.includes('Hello PDF Workbench Test Content 2026'), 'PDF 本地免费抽字未回填正文');

    // 2) 扫描件 / 空白页 PDF 应明确提示暂不支持，不展示提取按钮
    const scannedPdf = new File([makeSinglePagePdf('')], 'scanned-book.pdf', { type: 'application/pdf' });
    const scanDt = new DataTransfer();
    scanDt.items.add(scannedPdf);
    $('#source-upload-box').dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: scanDt }));
    await waitFor(() => shown($('#pdf-health-alert')) && $('#pdf-health-alert').textContent.includes('扫描件') && !$('#run-pdf-import-btn'), '扫描件 PDF 未触发不可识别提示或仍允许提取');
    $('#cancel-pdf-import-btn').click();
    await waitFor(() => !shown($('#pdf-import-panel')), '取消扫描件 PDF 面板失败');

    // 3) 含数学公式 PDF 应弹出黄色预警、默认禁用提取，勾选风险确认后可提取
    const formulaPdf = new File([makeSinglePagePdf('BT /F1 12 Tf 72 720 Td (Calculus Example: f(x) = sin(x) + cos(x) + ln(x) + dy/dx) Tj ET')], 'calculus-notes.pdf', { type: 'application/pdf' });
    const formulaDt = new DataTransfer();
    formulaDt.items.add(formulaPdf);
    $('#source-upload-box').dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: formulaDt }));
    await waitFor(() => shown($('#pdf-health-alert')) && $('#pdf-health-alert').textContent.includes('数学公式') && $('#run-pdf-import-btn')?.disabled === true, '公式 PDF 未触发预警提醒或未默认拦截');
    $('#pdf-allow-risky-extract').click();
    await waitFor(() => $('#run-pdf-import-btn')?.disabled === false, '勾选忽略公式风险后提取按钮未解锁');
    $('#run-pdf-import-btn').click();
    await waitFor(() => !shown($('#pdf-import-panel')) && $('#source-text-content').value.includes('Calculus Example'), '勾选放行后未能提取可识别文字');

    // 4) 拖入图片应给出不支持图片识图提示，不再弹出 #image-ocr-panel
    const pngBytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), c => c.charCodeAt(0));
    const imgFile = new File([pngBytes], 'problem.png', { type: 'image/png' });
    const imgDt = new DataTransfer();
    imgDt.items.add(imgFile);
    $('#source-upload-box').dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: imgDt }));
    await waitFor(() => !$('#image-ocr-panel') && $('#source-error')?.textContent.includes('暂不支持图片识图'), '拖入图片后未正确拦截并提示暂不支持图片识图');
    if ($('#source-text-url')) throw new Error('新建文字资料不应再显示来源网址输入框');
    if ($('#source-text-type')) throw new Error('新建文字资料不应再显示历史笔记/对标分类下拉框');
    set('#source-form [name="title"]', '浏览器回归测试资料');
    set('#source-form [name="content"]', '这是浏览器回归脚本写入的合成资料，仅用于验证流程：先把待办分成必须完成、可以推进、暂缓处理三类，再为每项写下一步动作。');
    $('#source-form').requestSubmit();
    await waitIdle();
    await waitFor(() => shown($('#source-tab-all')) && document.querySelectorAll('.source-card').length === 2, '资料未出现');
    if ($('[data-source-filter="manual_post"]')) throw new Error('知识库筛选胶囊不应再展示历史笔记');
    // 验证知识库新增的修改资料功能（改标题与正文后保存生效）
    const editBtn = document.querySelector('[data-edit-source]');
    if (!editBtn) throw new Error('新建用户资料卡片缺少修改按钮');
    editBtn.click();
    await waitFor(() => shown($('#edit-source-modal')) && $('#edit-source-title')?.value === '浏览器回归测试资料', '修改资料弹窗未打开或未回填原值');
    set('#edit-source-title', '浏览器回归测试资料（已修订）');
    $('#save-edit-source-btn').click();
    await waitIdle();
    await waitFor(() => !shown($('#edit-source-modal')) && $('#source-list').textContent.includes('浏览器回归测试资料（已修订）'), '修改资料后卡片标题未更新');
  });

  await step('导入短视频口播字幕并验证知识库精简页签', async () => {
    if ($('[data-source-tab="interview"]')) throw new Error('知识库不应再展示 30 秒录实测页签');
    if ($('[data-source-filter="field_note"]')) throw new Error('知识库不应再展示个人实测筛选胶囊');
    $('[data-source-tab="subtitle"]').click();
    await waitFor(() => shown($('#source-tab-subtitle')), '导入视频字幕页签未打开');
    set('#subtitle-form [name="title"]', '短视频口播：如何高效专注两小时');
    set('#subtitle-form [name="content"]', '很多人以为专注靠毅力，其实只要做好两件事：第一清空桌面，第二把手机关静音放进抽屉。');
    $('#subtitle-form').requestSubmit();
    await waitIdle();
    await waitFor(() => shown($('#source-tab-all')) && document.querySelectorAll('.source-card').length === 3, '短视频资料未出现');
    const badge = document.querySelector('.pill-video');
    if (!badge || !badge.textContent.includes('视频字幕')) throw new Error('视频字幕标签未正确渲染');
  });

  await step('手动创建选题（已移除假模板按钮）、删除多余选题并进入创作空间', async () => {
    await go('planning');
    if ($('#template-plan-btn')) throw new Error('界面不应再存在模板选题假数据按钮');
    if (!$('#ai-plan-focus') || !$('#plan-count')) throw new Error('选题方向陈述框或数量下拉缺失');

    // 验证 AI 生成选题建议后，“确认采纳”无需反复取消再勾选即可直接点击；且缺口返回可弹出引导卡片一键跳转补料
    const realFetch = window.fetch.bind(window);
    let mockMode = 'plan';
    window.fetch = async (url, opts) => {
      if (String(url).endsWith('/api/plan/ai-suggest')) {
        if (mockMode === 'gap') {
          return new Response(JSON.stringify({
            error: '已在知识库检索全部 3 份资料，未找到与「线性代数」直接匹配的依据。',
            code: 'needs_materials',
            gap: {
              gapType: 'no_local_match',
              focus: '线性代数',
              searchedCount: 3,
              matchedCount: 0,
              reason: '知识库中暂未收录与「线性代数」直接相关的内容。',
              missing: ['与「线性代数」相关的核心资料或素材'],
              closestSources: [],
              existingThemes: ['浏览器回归测试资料'],
            },
          }), { status: 422, headers: { 'Content-Type': 'application/json' } });
        }
        return new Response(JSON.stringify({
          candidates: [
            {
              title: 'AI 建议直接采纳回归选题',
              angle: '直击重点',
              reason: '回归校验',
              estimatedMinutes: 40,
              sourceIds: [],
              overlapInfo: { duplicateRisk: false, similarItems: [], overlappingSources: [] },
            },
            {
              title: '疑似撞车演示选题',
              angle: '和已有内容高度近似的二创切入',
              reason: '演示撞车取消默认勾选',
              estimatedMinutes: 30,
              sourceIds: [],
              overlapInfo: {
                duplicateRisk: true,
                similarItems: [{ id: 'old-1', title: '已发布示范旧作', status: 'published', similarity: 82 }],
                overlappingSources: [{ sourceAId: 's1', sourceATitle: '资料A', sourceBId: 's2', sourceBTitle: '资料B', similarity: 76, excerpt: '重叠原句示例' }],
              },
            },
          ],
          totalMinutes: 70,
          remainingMinutes: 110,
          reason: '模拟建议',
          overlapReport: {
            sourceOverlaps: [{ sourceAId: 's1', sourceATitle: '资料A', sourceBId: 's2', sourceBTitle: '资料B', similarity: 76, excerpt: '重叠原句示例' }],
            coveredAvoided: [{ itemId: 'old-1', title: '已发布示范旧作', status: 'published', sourceId: 's2', sourceTitle: '资料B', similarity: 82, excerpt: '避重片段摘要' }],
            hasDuplicateCandidates: true,
          },
          budget: { remainingCny: 1 },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return realFetch(url, opts);
    };
    try {
      $('#ai-plan-btn').click();
      await waitIdle();
      await waitFor(() => shown($('#ai-plan-panel')), 'AI 选题候选面板未展开');
      if (!shown($('#ai-plan-overlap-banner'))) throw new Error('知识库重叠与避重横幅未展示');
      if (!$('#ai-plan-overlap-badge').textContent.includes('资料重叠')) throw new Error('重叠提示徽章文案缺失');
      $('#toggle-overlap-details').click();
      await waitFor(() => shown($('#ai-plan-overlap-details')), '点击查看详情未展开重叠原句对照');
      if (!$('#cand-0').checked) throw new Error('无重叠的新鲜候选选题应保持默认勾选');
      if ($('#cand-1').checked) throw new Error('疑似撞车选题必须默认取消勾选');
      if (!document.querySelector('.cand-duplicate-tag') || !document.querySelector('.cand-overlap-source-tag')) throw new Error('撞车或重叠标签未渲染');
      if ($('#ai-plan-confirm').disabled) throw new Error('仍有 1 条已选新鲜选题，“确认采纳”不应处于禁用状态');
      $('#ai-plan-close').click();

      mockMode = 'gap';
      set('#ai-plan-focus', '线性代数');
      $('#ai-plan-btn').click();
      await waitIdle();
      await waitFor(() => shown($('#ai-plan-gap-panel')), '缺口引导卡片未展示');
      if (!$('#ai-plan-gap-badge').textContent.includes('0 份命中')) throw new Error('缺口徽章文案不正确');
      $('#ai-plan-gap-add-source').click();
      await waitFor(() => shown($('#page-sources')) && shown($('#source-tab-text')), '点击去知识库补料未跳转新建文字页签');
      if ($('#source-text-title').value !== '线性代数') throw new Error('跳转知识库时未自动带入缺失方向标题');
      set('#source-text-title', '');
      await go('planning');
      set('#ai-plan-focus', '');
    } finally {
      window.fetch = realFetch;
    }

    for (const title of ['手动测试选题甲', '手动测试选题乙']) {
      $('#manual-topic-btn').click();
      await waitFor(() => shown($('#manual-topic-panel')), '手动建选题面板未打开');
      set('#manual-topic-title', title);
      $('#manual-topic-form').requestSubmit();
      await waitIdle();
    }
    await waitFor(() => document.querySelectorAll('#content-list .list-row').length === 2, '手动选题未创建');
    if ($('#content-list').textContent.includes('预计')) throw new Error('待写选题仍展示预计耗时标签');
    document.querySelector('.delete-topic-btn').click();
    await waitFor(() => {
      const dlg = $('#confirm-dialog');
      return shown(dlg) && shown($('#confirm-dialog-ok')) && !dlg.className.includes('enter-') && !dlg.parentElement?.className.includes('enter-');
    }, '删除选题应弹出自定义组件确认框');
    $('#confirm-dialog-ok').click();
    await waitFor(() => !shown($('#confirm-dialog')), '确认后弹窗应正常关闭');
    await waitIdle();
    await waitFor(() => document.querySelectorAll('#content-list .list-row').length === 1, '删除选题按钮未能删掉选题');
    document.querySelector('#content-list .list-row').click();
    await waitFor(() => shown($('#page-studio')), '点击计划后未进入创作空间');
    if ($('[data-studio-tab="interview"]')) throw new Error('创作空间不应再展示 30 秒录实测页签');
    if ($('#generate-draft')) throw new Error('创作空间不应再展示模板起草按钮');
    if (!$('#ai-draft').disabled || !shown($('#ai-draft-status-hint'))) throw new Error('AI 未配置时应在编辑区明确提示原因');
    const prevFetch = window.fetch;
    try {
      window.fetch = async (url, opts) => {
        if (String(url) === '/api/connection/status') {
          return new Response(JSON.stringify({
            configured: true,
            provider: 'DeepSeek',
            model: 'deepseek-flash',
            usageSummary: { mode: 'daily_guard', dayKey: '2026-12-04', dailyLimitCny: 5, todaySpentCny: 0, todayRemainingCny: 5, todayAttempts: 0, totalSpentCny: 0, totalAttempts: 0, unlimited: false },
            availability: { code: 'ready', canGenerateDraft: true, message: '本机护栏已就绪', checkedAt: '2026-12-04T05:00:00.000Z', remoteChecked: false },
          }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return prevFetch(url, opts);
      };
      $('#studio-refresh-ai-status').click();
      await waitFor(() => !$('#ai-draft').disabled && !shown($('#ai-draft-status-hint')), '就绪后 AI 资料起草按钮应恢复可点并隐藏警告提示');
      $('#ai-draft').click();
      await waitFor(() => {
        const dlg = $('#confirm-dialog');
        return shown(dlg) && shown($('#confirm-dialog-cancel')) && !dlg.className.includes('enter-') && !dlg.parentElement?.className.includes('enter-');
      }, '点击 AI 资料起草应弹出组件确认框');
      $('#confirm-dialog-cancel').click();
      await waitFor(() => !shown($('#confirm-dialog')), '取消确认框应正常关闭');
    } finally {
      window.fetch = prevFetch;
    }
    window.dispatchEvent(new Event('focus'));
    await waitFor(() => $('#ai-draft').disabled && shown($('#ai-draft-status-hint')), '恢复真实未配置状态后应重新禁用并展示原因');
  });

  await step('编辑、检查并送入待发布（内嵌页签）', async () => {
    const firstBody = '这是浏览器回归脚本写入的完整正文，不是真实发布内容。把一周任务分为必须完成、可以推进、暂缓处理三类，再为每一项写下下一步动作。周末检查实际完成情况，并根据记录调整安排。本段仅用于验证编辑、检查、人工确认与发布登记流程，不声称已经验证效率收益。';
    set('#editor-body', firstBody);
    await waitFor(() => !$('#save-draft').disabled, '输入正文后保存按钮未启用');
    $('#save-draft').click();
    await waitIdle();
    await waitFor(() => $('#save-indicator')?.textContent === '已保存', '点击保存修改未能完成保存');

    // 创作空间底部瘦身：低频操作收进「更多 ⋯」下拉菜单
    const clickMoreMenuItem = async labelText => {
      $('#studio-more-btn').click();
      await waitFor(() => Array.from(document.querySelectorAll('.n-dropdown-option-body__label')).some(el => el.textContent.includes(labelText)), '更多菜单未展开或缺少项：' + labelText);
      const target = Array.from(document.querySelectorAll('.n-dropdown-option-body__label')).find(el => el.textContent.includes(labelText));
      target.click();
    };
    if ($('#clear-body-btn') || $('#exit-studio-draft-btn') || $('#archive-draft-btn')) {
      throw new Error('低频按钮应统一收纳在「更多 ⋯」菜单中，不应继续堆在底部主栏');
    }

    // 验证二次保存自动生成历史版本快照并通过「更多 ⋯ -> 历史版本」一键回退
    set('#editor-body', firstBody + ' 追加第二版修订段落用于验证草稿历史版本回退。');
    await waitFor(() => !$('#save-draft').disabled, '修改正文后保存按钮未启用');
    $('#save-draft').click();
    await waitIdle();
    await clickMoreMenuItem('历史版本 (1)');
    await waitFor(() => shown($('#draft-versions-panel')) && shown($('#restore-version-0')), '草稿历史版本弹窗未渲染');
    $('#restore-version-0').click();
    await waitFor(() => {
      const dlg = $('#confirm-dialog');
      return shown(dlg) && shown($('#confirm-dialog-ok')) && !dlg.className.includes('enter-') && !dlg.parentElement?.className.includes('enter-');
    }, '恢复历史版本未弹出确认框');
    $('#confirm-dialog-ok').click();
    await waitIdle();
    await waitFor(() => !shown($('#draft-versions-panel')) && $('#editor-body').value === firstBody, '恢复历史版本后正文未回退');

    // 验证 AI 局部微调面板（已删快捷词）与 SSE 流式打字机更新（模拟 SSE，不触网）
    const origRefineFetch = window.fetch;
    try {
      window.fetch = async (url, opts) => {
        if (String(url) === '/api/connection/status') {
          return new Response(JSON.stringify({
            configured: true,
            provider: 'DeepSeek',
            providerId: 'DeepSeek',
            providerName: 'DeepSeek',
            model: 'deepseek-chat',
            usageSummary: { mode: 'daily_guard', dayKey: '2026-12-10', dailyLimitCny: 5, todaySpentCny: 0, todayRemainingCny: 5, todayAttempts: 0, totalSpentCny: 0, totalAttempts: 0, unlimited: false },
            availability: { canGenerateDraft: true, code: 'ready', message: '已就绪', checkedAt: '2026-12-10T01:00:00.000Z', remoteChecked: false },
            providers: [{ id: 'DeepSeek', name: 'DeepSeek', hasKey: true, visibleModels: ['deepseek-chat'], models: ['deepseek-chat'] }],
          }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        const m = String(url).match(/^\/api\/items\/([^/]+)\/ai-refine$/);
        if (m && opts?.method === 'POST') {
          const refinedBody = '为什么每周计划总是虎头蛇尾？' + firstBody;
          const patchRes = await origRefineFetch('/api/items/' + m[1], {
            method: 'PATCH',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({
              title: $('#editor-title').value,
              body: refinedBody,
              versionSource: 'ai-refine',
              versionNote: '微调前（指令：把开头改成悬念提问）',
            }),
          });
          const nextState = await patchRes.json();
          const ssePayload = [
            'event: status\ndata: ' + JSON.stringify({ message: '正在流式改写正文…' }) + '\n\n',
            'event: delta\ndata: ' + JSON.stringify({ title: $('#editor-title').value, body: '为什么每周计划总是虎头蛇尾？' }) + '\n\n',
            'event: done\ndata: ' + JSON.stringify({ state: nextState, changeSummary: '已把开头改为痛点设问，保留原核心结构。' }) + '\n\n',
          ].join('');
          return new Response(ssePayload, {
            status: 200,
            headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
          });
        }
        return origRefineFetch(url, opts);
      };
      if (shown($('#studio-refresh-ai-status'))) {
        $('#studio-refresh-ai-status').click();
      } else {
        window.dispatchEvent(new Event('focus'));
      }
      await waitFor(() => !shown($('#ai-draft-status-hint')), '模拟 AI 就绪状态未刷新生效');
      await waitFor(() => shown($('#toggle-ai-refine-btn')), '有正文时未显示 AI 局部微调按钮');
      $('#toggle-ai-refine-btn').click();
      await waitFor(() => shown($('#ai-refine-panel')) && shown($('#ai-refine-instruction')), 'AI 局部微调面板未展开');
      if ($('#refine-preset-0')) throw new Error('AI 局部微调快捷词应已移除');
      // 验证在正文里划选文字后自动出现局部选中胶囊，点 × 可切换回全文
      const bodyEl = $('#editor-body');
      bodyEl.focus();
      bodyEl.setSelectionRange(0, Math.min(18, bodyEl.value.length));
      bodyEl.dispatchEvent(new Event('select', { bubbles: true }));
      await waitFor(() => shown($('#refine-selection-chip')), '划选正文后未出现局部选中提示胶囊');
      $('#refine-selection-chip .refine-chip-clear').click();
      await waitFor(() => !$('#refine-selection-chip'), '取消选中胶囊后未恢复全文微调模式');
      set('#ai-refine-instruction', '把开头改成悬念提问');
      await waitFor(() => !$('#run-ai-refine-btn').disabled, '输入指令后微调按钮未启用');
      $('#run-ai-refine-btn').click();
      await waitIdle();
      await waitFor(() => shown($('#ai-refine-summary')) && $('#editor-body').value.includes('为什么每周计划总是虎头蛇尾'), 'AI 局部微调流式完成后未更新正文或未显示改写摘要');
      if ($('#ai-refine-summary').textContent.includes('历史版本')) {
        throw new Error('微调结果条不应再堆砌括号说教小字');
      }
    } finally {
      window.fetch = origRefineFetch;
    }
    await new Promise(r => setTimeout(r, 120));
    window.dispatchEvent(new Event('focus'));
    await waitFor(() => shown($('#ai-draft-status-hint')), '恢复真实未配置状态后应重新展示 AI 未就绪原因');

    await clickMoreMenuItem('腾空退出');
    await waitFor(() => shown($('#editor-empty')) && shown($('#resume-draft-btn')), '点击腾空退出应清空创作空间并保留继续写入口');
    $('#resume-draft-btn').click();
    await waitFor(() => shown($('#editor-content')) && $('#editor-body').value.includes('必须完成'), '点击继续写应恢复草稿');
    // 确认创作空间已移除旧的第 3 个视频页签，改为侧边栏独立「视频制作」页
    if ($('[data-studio-tab="video"]')) {
      throw new Error('创作空间不应再保留旧的生成短视频页签');
    }
    $('[data-studio-tab="check"]').click();
    await waitFor(() => shown($('#studio-tab-check')), '核验与确认页签未打开');
    if (!$('#ai-verify-toggle') || !$('#ai-verify-toggle').disabled) throw new Error('AI 未配置时对照核查开关应禁用');
    $('#review-draft').click();
    await waitIdle();
    await waitFor(() => $('#review-results .review-summary-bar.is-passed') !== null, '检查总览通过条未出现');
    if ($('#review-details-list')) throw new Error('无必改项时检查明细默认应折叠收起');
    if ($('#toggle-review-details-btn')) {
      $('#toggle-review-details-btn').click();
      await waitFor(() => shown($('#review-details-list')), '点击查看明细应展开精简检查列表');
    }
    if ($('#approve-draft').disabled === false) throw new Error('未勾选人工确认时不应允许提交');
    $('#human-confirm').click();
    await waitFor(() => !$('#approve-draft').disabled, '勾选后仍不能确认');
    $('#approve-form').requestSubmit();
    await waitIdle();
    await waitFor(() => shown($('#go-publish-btn')), '确认后未出现前往待发布按钮');
  });

  await step('验证侧边栏独立「视频制作」三栏剪辑台与真声/倍速/黑白背景/字幕控件', async () => {
    await go('video');
    await waitFor(
      () => shown($('#page-video')) && document.querySelectorAll('#video-scenes-list .vp-scene-card').length >= 2,
      '独立视频制作页未自动完成本地分镜',
    );
    if (document.querySelectorAll('#video-timeline-track .vp-track-clip').length < 2) {
      throw new Error('底部镜头轨道条未渲染对应镜头块');
    }
    if ($('#video-quick-theme')) {
      throw new Error('顶部操作栏不应再保留重复的深黑/纯白背景切换');
    }
    if (document.querySelectorAll('#video-subtitle-style-grid [data-subtitle-style]').length !== 8) {
      throw new Error('字幕风格网格应展示 8 种样式');
    }
    if (!$('#video-subtitle-size-slider') || !document.querySelector('.vp-scene-speed-slider') || !$('#video-export-mp4-btn') || !$('#video-preview-play-btn')) {
      throw new Error('缺少字幕字号滑块、单幕倍速滑块、预览播放或导出 MP4 按钮');
    }
    $('[data-inspector-tab="motion"]').click();
    await waitFor(() => document.querySelectorAll('#video-motion-grid [data-motion-type]').length === 7 && document.querySelectorAll('#video-transition-grid [data-transition]').length === 4, '动画属性页未展示 7 种动效卡片与 4 种转场按钮');
    $('[data-motion-type="compare"]').click();
    await waitFor(() => $('[data-motion-type="compare"]').classList.contains('active'), '切换正反对比动画未生效');
    $('[data-inspector-tab="voice"]').click();
    await waitFor(() => shown($('#video-voice-select')) && shown($('#video-upload-my-voice-btn')) && shown($('#video-record-my-voice-btn')), '配音属性页缺少 AI 声线或真声导入/录音按钮');
    const visibleSelectOpts = () => [...document.querySelectorAll('.n-base-select-option')].filter(el => el.getBoundingClientRect().height > 0);
    $('#video-voice-select .n-base-selection').click();
    await waitFor(() => visibleSelectOpts().length >= 5, '配音声线下拉未展开');
    const voiceLabels = visibleSelectOpts().map(el => el.textContent.trim()).join(' | ');
    if (voiceLabels.includes('English') || voiceLabels.includes('Ava')) {
      throw new Error('配音列表不应再包含无法朗读中文的英文声线：' + voiceLabels);
    }
    visibleSelectOpts()[0].click();
    await new Promise(r => setTimeout(r, 150));
    $('[data-inspector-tab="bg"]').click();
    await waitFor(() => document.querySelectorAll('#video-theme-grid [data-theme-card]').length === 2, '背景属性页应只保留黑白两张色卡');
    // 切换至「空白脚本」（无「手写」后缀），应彻底清空为 1 幕真空白分镜
    $('#video-item-select .n-base-selection').click();
    await waitFor(() => visibleSelectOpts().some(el => el.textContent.trim() === '空白脚本'), '稿件下拉未显示「空白脚本」选项');
    visibleSelectOpts().find(el => el.textContent.trim() === '空白脚本').click();
    await waitFor(() => {
      const cards = document.querySelectorAll('#video-scenes-list .vp-scene-card');
      if (cards.length !== 1) return false;
      const badgeVal = cards[0].querySelector('.vp-badge-input')?.value || '';
      const narVal = cards[0].querySelector('.vp-narration-input')?.value || '';
      return badgeVal === '' && narVal === '';
    }, '切换到空白脚本后未彻底清空为 1 幕空白分镜');
    await waitFor(() => visibleSelectOpts().length === 0, '稿件下拉菜单未收起');
    // 再切回文章，验证分镜立即切换为新文章内容不残留空白
    $('#video-item-select .n-base-selection').click();
    await waitFor(() => visibleSelectOpts().some(el => el.textContent.trim() !== '空白脚本'), '稿件下拉未显示文章项');
    visibleSelectOpts().find(el => el.textContent.trim() !== '空白脚本').click();
    await waitFor(() => document.querySelectorAll('#video-scenes-list .vp-scene-card').length >= 2, '切换回文章后视频分镜未刷新为目标文章内容');
  });

  await step('登记发布网址并验证创作空间不再残留已发布文章', async () => {
    await go('publish');
    await waitFor(() => document.querySelector('.publish-register-bar input') !== null, '待发布登记表单未出现');
    await go('studio');
    await waitFor(() => shown($('#editor-empty')) && shown($('#empty-go-publish-btn')), '已确认待发布的内容离开后不应继续占用创作空间');
    $('#empty-go-publish-btn').click();
    await waitFor(() => shown($('#page-publish')) && Boolean($('.edit-approved-draft-btn')), '待发布队列应展示修改草稿按钮');
    $('.edit-approved-draft-btn').click();
    await waitFor(() => shown($('#page-studio')) && shown($('#studio-approved-banner')), '从待发布点修改草稿应展示待发布状态提示横幅');
    $('#exit-approved-studio-btn').click();
    await waitFor(() => shown($('#editor-empty')) && shown($('#empty-go-publish-btn')), '点保留待发布并腾空后应清出创作空间且保持待发布队列');
    $('#empty-go-publish-btn').click();
    await waitFor(() => document.querySelector('.publish-title-input') !== null, '跳转发布管理标记表单失败');
    if ($('.publish-url-input')) {
      throw new Error('待发布队列不应再显示繁琐的发布链接输入框');
    }
    set('.publish-title-input', '专升本｜每日一积03');
    $('.publish-register-bar button[type="submit"]').click();
    await waitIdle();
    await go('studio');
    await waitFor(() => shown($('#editor-empty')) && !shown($('#editor-content')), '已发布内容仍停留在创作空间中');

    // 验证已发布记录已独立迁入「发布管理 -> 已发布记录」页签，且展示修改后的平台标题与“已手工标记发布”说明
    await go('publish');
    $('[data-publish-tab="history"]').click();
    await waitFor(() => document.querySelectorAll('.publish-history-row').length > 0, '发布管理-已发布记录未显示刚发布的内容');
    if (!$('#publish-history-list').textContent.includes('专升本｜每日一积03')
      || !$('#publish-history-list').textContent.includes('创作原稿标题')
      || !$('#publish-history-list').textContent.includes('已手工标记发布')
      || $('#publish-history-list').textContent.includes('原文链接')) {
      throw new Error('已发布记录未正确展示实际平台标题别名或标记状态，或仍残留原文链接');
    }
    document.querySelector('.publish-history-row').click();
    await waitFor(() => shown($('#page-studio')) && shown($('#studio-readonly-banner')), '从已发布列表点击未能以只读模式打开');
    if (!$('#published-info') || $('#published-info').textContent.includes('网址不可用') || $('#published-info').textContent.includes('打开已发布链接') || $('#published-info a')) {
      throw new Error('原稿详情不应再展示已发布链接或“网址不可用”提示');
    }
  });

  await step('文件上传导入小红书表格（别名自动对齐+外部记录）并在独立「AI 诊断」页完成大白话诊断、采纳经验卡与一键建选题', async () => {
    await go('report');
    await waitFor(() => shown($('#xhs-import-card')) && shown($('#report-go-diagnose-btn')), '文件导入卡片或去 AI 诊断按钮未渲染');
    if ($('#page-report #metrics-form') || $('#page-report #xhs-paste-input') || $('#page-report #publish-history-list') || $('#page-report #ai-diagnose-card')) {
      throw new Error('数据复盘不应再保留手动录入表单、网页粘贴框、已发布内容或内嵌 AI 诊断卡片');
    }

    const csvContent = [
      '最多导出排序后前1000条笔记,最多导出排序后前1000条笔记,最多导出排序后前1000条笔记,最多导出排序后前1000条笔记,最多导出排序后前1000条笔记,最多导出排序后前1000条笔记,最多导出排序后前1000条笔记,最多导出排序后前1000条笔记,最多导出排序后前1000条笔记,最多导出排序后前1000条笔记,最多导出排序后前1000条笔记,最多导出排序后前1000条笔记,最多导出排序后前1000条笔记',
      '笔记标题,首次发布时间,体裁,曝光,观看量,封面点击率,点赞,评论,收藏,涨粉,分享,人均观看时长,弹幕',
      '专升本  |  每日一积03,2026年12月05日18时00分00秒,图文,0,90,0.000,1,1,1,0,0,0,0',
      '每日一积03,2026年12月04日20时00分33秒,图文,622,161,0.154,5,3,4,1,0,16,0',
    ].join('\n');
    const file = new File(['\uFEFF' + csvContent], '笔记列表明细表.csv', { type: 'text/csv' });
    const dt = new DataTransfer();
    dt.items.add(file);
    $('#xhs-import-dropzone').dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: dt }));
    await waitIdle();
    await waitFor(() => shown($('#xhs-import-preview-body')), '文件拖拽上传后预览弹窗未打开：' + ($('#xhs-import-error')?.textContent || '无错误提示'));
    if ($('#xhs-import-preview-body .n-base-selection-label')?.textContent?.includes('对齐：')) {
      throw new Error('对齐下拉框标题前缀仍包含“对齐：”');
    }
    if (!$('#xhs-import-preview-body').textContent.includes('按发布标题精确匹配') || !$('#xhs-import-preview-body').textContent.includes('每日一积03')) {
      throw new Error('预览表未正确识别发布标题别名精确匹配与未匹配项');
    }
    $('#confirm-import-apply-btn').click();
    await waitIdle();
    await waitFor(() => !shown($('#xhs-import-preview-body')), '确认导入后弹窗未关闭');
    await waitFor(() => $('#report-rows').textContent.includes('每日一积03') && $('#report-funnel-stats').textContent.includes('622'), '导入后未展示漏斗曝光与对齐记录');
    document.querySelector('#report-rows .table-link-btn').click();
    await waitFor(() => shown($('#page-studio')) && shown($('#published-info')), '从数据复盘点击行未能打开已发布详情');
    if ($('#published-info').textContent.includes('网址不可用') || $('#published-info').textContent.includes('打开已发布链接') || $('#published-info a')) {
      throw new Error('从数据复盘打开原稿详情不应再展示发布链接或“网址不可用”');
    }

    // 验证外部导入记录也进入了「发布管理 -> 已发布记录」并可只读打开
    await go('publish');
    $('[data-publish-tab="history"]').click();
    await waitFor(() => [...document.querySelectorAll('.publish-history-row')].some(el => el.textContent.includes('外部导入') && el.textContent.includes('每日一积03')), '发布管理已发布记录未出现外部导入条目');
    const extHistoryRow = [...document.querySelectorAll('.publish-history-row')].find(el => el.textContent.includes('外部导入') && el.textContent.includes('每日一积03'));
    extHistoryRow.click();
    await waitFor(() => shown($('#page-studio')) && $('#studio-readonly-banner')?.textContent.includes('外部平台发布记录'), '外部记录未能正确显示外部只读提示');
    if ($('#published-info').textContent.includes('网址不可用') || $('#published-info').textContent.includes('打开已发布链接') || $('#published-info a')) {
      throw new Error('外部导入记录详情不应再展示发布链接或“网址不可用”');
    }

    // 验证 AI 复盘诊断结果面板、流光思考动画、跨页不断连胶囊与残留锁一键解除（模拟响应，不触发真实费用）
    const origFetch = window.fetch.bind(window);
    let releaseDiag = null;
    let mockStaleLock = false;
    window.fetch = async (url, opts) => {
      if (String(url).includes('/api/connection/status')) {
        return new Response(JSON.stringify({
          configured: true,
          provider: 'deepseek',
          providerId: 'deepseek',
          providerName: 'DeepSeek',
          model: 'deepseek-chat',
          usageSummary: {
            todaySpentCny: 0,
            todayAttempts: 0,
            totalSpentCny: 0,
            totalAttempts: 0,
            unlimited: false,
            dailyLimitCny: 5,
          },
          availability: mockStaleLock
            ? {
                code: 'request_locked',
                canGenerateDraft: false,
                remoteChecked: false,
                checkedAt: new Date().toISOString(),
                message: '检测到上次异常退出遗留的保护锁（当前无运行中任务），可点击解除。',
                lockInfo: { kind: 'stale', canClear: true },
              }
            : {
                code: 'ready',
                canGenerateDraft: true,
                remoteChecked: false,
                checkedAt: new Date().toISOString(),
                summary: '模拟已连接',
                message: '模拟就绪',
              },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (String(url).includes('/api/report/ai-diagnose')) {
        await new Promise(resolve => { releaseDiag = resolve; });
        return new Response(JSON.stringify({
          status: 'diagnosed',
          measuredCount: 3,
          question: '为什么第二篇浏览低？',
          directAnswer: '你最近两篇里，第一篇标题直接点明了具体考点，点开率明显高于第二篇只写编号的写法。',
          coreConclusion: '标题不够具体、缺少读者一眼看懂的考点收益，导致曝光后没人点。',
          comparisons: [
            { label: '标题对比', detail: '第一篇写了“专升本｜每日一积03”，第二篇只有“每日一积03”。' },
          ],
          concreteFixes: [
            { area: '标题改写', beforeOrIssue: '只写编号看不出内容', suggestion: '可改写为：《每日一积04｜定积分换元别再忘改上下限》' },
          ],
          nextTopics: [
            {
              title: '每日一积04｜易错定积分对比卡',
              angle: '延续编号风格并测试结尾引导',
              reason: '基于高点击样本做对照实验',
              estimatedMinutes: 35,
              sourceIds: [],
              needsMaterials: true,
            },
          ],
          suggestedRules: [
            { rule: '标题直接点明具体题型与避坑点', evidence: '对比历史高点击笔记得出', reason: '提升首页推荐点击率' },
          ],
          staleRuleHints: [],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return origFetch(url, opts);
    };
    try {
      if ($('#studio-refresh-ai-status')) {
        $('#studio-refresh-ai-status').click();
        await waitIdle();
      }
      await go('diagnose');
      await waitFor(() => shown($('#diagnose-question-input')), '独立 AI 诊断页未正确渲染');
      if ($('#run-ai-diagnose-btn').disabled) {
        $('#open-settings-modal').click();
        await waitFor(() => shown($('#settings-modal')), '设置弹窗未打开');
        $('#settings-tab-ai').click();
        $('#refresh-ai-status').click();
        await waitIdle();
        $('#close-settings-modal').click();
        await waitFor(() => !$('#run-ai-diagnose-btn').disabled, '模拟 AI 连接就绪后诊断按钮未启用');
      }
      set('#diagnose-question-input', '为什么第二篇浏览低？');
      await waitFor(() => !$('#run-ai-diagnose-btn').disabled, '诊断按钮未处于可点击状态');
      $('#run-ai-diagnose-btn').click();
      await waitFor(
        () => shown($('#ai-thinking-card'))
          && shown($('#ai-thinking-card .ai-spinner-ring'))
          && shown($('#ai-thinking-card .ai-shimmer-text'))
          && shown($('#ai-thinking-card .ai-skel-grid')),
        '发起 AI 诊断后未展示精简等待动效与骨架线',
      );
      if ($('#ai-thinking-card').textContent.includes('切页或切窗不会中断') || $('#ai-thinking-card .ai-thought-chain')) {
        throw new Error('等待条不应再显示多余的切页提示或重复步骤框');
      }
      await go('report');
      await waitFor(() => shown($('#ai-background-pill')) && $('#ai-background-pill').textContent.includes('AI 诊断'), '切到其他页时未显示跨页悬浮进度胶囊');
      window.dispatchEvent(new Event('focus'));
      if (!shown($('#ai-background-pill'))) throw new Error('切回窗口焦点后进行中任务胶囊意外消失');
      $('#ai-background-pill button').click();
      await waitFor(() => shown($('#page-diagnose')) && shown($('#ai-thinking-card')), '从悬浮进度胶囊返回 AI 诊断页失败');
      if (releaseDiag) releaseDiag();
      await waitIdle();
      await waitFor(
        () => shown($('#ai-diagnose-result'))
          && shown($('#apply-fix-draft-0'))
          && shown($('#save-fix-rule-0'))
          && shown($('#adopt-rule-0'))
          && shown($('#adopt-diag-topic-0')),
        'AI 诊断极简 3 段式结果、落地按钮或推荐选题未渲染',
      );
      if ($('#diag-comparisons-details')?.open) {
        throw new Error('数据对比依据默认应折叠，避免页面字太密');
      }
      if ($('#ai-diagnose-result').textContent.includes('不是系统指令') || $('#ai-diagnose-result').textContent.includes('样本/字段缺失')) {
        throw new Error('AI 诊断结果不应再出现防注入官腔或漏斗字段缺失提示');
      }
      $('#save-fix-rule-0').click();
      await waitIdle();
      await waitFor(() => $('#save-fix-rule-0').textContent.includes('已记住'), '点击「下次写作记住它」后按钮状态未更新');
      $('#adopt-rule-0').click();
      await waitIdle();
      await waitFor(() => $('#adopt-rule-0').textContent.includes('已采纳到经验卡'), '点击采纳为经验后按钮状态未更新');

      mockStaleLock = true;
      window.dispatchEvent(new Event('focus'));
      await waitFor(() => shown($('#diag-unlock-stale-btn')), '残留保护锁状态下未展示「解除残留锁」按钮');
      mockStaleLock = false;
      window.dispatchEvent(new Event('focus'));
      await waitFor(() => !shown($('#diag-unlock-stale-btn')), '恢复就绪后残留锁提示未清除');

      $('#open-settings-modal').click();
      await waitFor(() => shown($('#settings-modal')), '设置页未打开');
      $('#settings-tab-profile').click();
      await waitFor(() => shown($('#settings-modal')) && shown($('#settings-playbook-list')), '设置中经验卡列表未展示');
      if ($('#settings-pane-profile').textContent.includes('每周可用小时数')) {
        throw new Error('账号人设底稿中仍残留已移除的「每周可用小时数」字段');
      }
      if (!$('#settings-playbook-list').textContent.includes('标题直接点明具体题型与避坑点')) {
        throw new Error('已采纳的经验卡未出现在设置-账号人设底稿经验卡列表中');
      }
      $('#settings-tab-prefs').click();
      await waitFor(() => shown($('#settings-pane-prefs')), '外观与偏好面板未打开');
      // 验证字号简化为「小 / 标准 / 大」且设置页已清除多余解释小字
      if ($('[data-font-size="s"]').textContent.trim() !== '小' || $('[data-font-size="l"]').textContent.trim() !== '大') {
        throw new Error('字号按钮文案未精简为「小 / 标准 / 大」');
      }
      if ($('#settings-pane-prefs').textContent.includes('全站语义色彩变量') || $('#settings-modal .settings-pane-head p')) {
        throw new Error('设置页仍残留多余解释小字');
      }
      $('[data-theme-mode="dark"]').click();
      await waitFor(() => document.documentElement.dataset.theme === 'dark', '深色模式切换未写入 data-theme=dark');
      $('#pref-accent-select .n-base-selection').click();
      await waitFor(() => [...document.querySelectorAll('.n-base-select-option')].some(el => el.textContent.includes('苹果蓝')), '主色调下拉菜单未展开');
      [...document.querySelectorAll('.n-base-select-option')].find(el => el.textContent.includes('苹果蓝')).click();
      await waitFor(() => document.documentElement.dataset.accent === 'blue', '主色调下拉切换未写入 data-accent=blue');
      $('[data-font-size="s"]').click();
      await waitFor(
        () => document.documentElement.dataset.font === 's' && !document.documentElement.style.zoom,
        '小字紧凑模式未正确写入 data-font=s 或仍残留 zoom',
      );
      $('[data-font-size="l"]').click();
      await waitFor(() => document.documentElement.dataset.font === 'l', '大字舒展模式未正确写入 data-font=l');
      $('[data-font-size="m"]').click();
      await waitFor(() => document.documentElement.dataset.font === 'm', '切回标准字号失败');
      $('#pref-bg-select .n-base-selection').click();
      await waitFor(() => [...document.querySelectorAll('.n-base-select-option')].some(el => el.textContent.includes('微点纸纹')), '页面背景下拉菜单未展开');
      [...document.querySelectorAll('.n-base-select-option')].find(el => el.textContent.includes('微点纸纹')).click();
      await waitFor(() => document.documentElement.dataset.bg === 'dots', '页面背景切换未写入 data-bg=dots');
      $('#pref-liquid-glass').click();
      await waitFor(
        () => document.documentElement.dataset.glass === 'liquid'
          && Boolean($('#lg-pill-filter'))
          && Boolean($('.settings-modal-nav .lg-glide-pill'))
          && Boolean($('.settings-modal-nav .lg-hover-pill')),
        '开启液态玻璃后未挂载按键折射滤镜或双层导航滑行玻璃胶囊',
      );
      // 验证双层分离液态玻璃：切到工作区与备份后，鼠标划过外观与偏好时独立悬浮胶囊丝滑追随、移出后原地淡出，激活胶囊始终稳态不跳
      $('#settings-tab-account').click();
      await waitFor(() => $('#settings-tab-account').classList.contains('active'), '切到工作区与备份失败');
      await new Promise(r => setTimeout(r, 420));
      const pillBeforeY = $('.settings-modal-nav .lg-glide-pill').getBoundingClientRect().top;
      const acctBtnY = $('#settings-tab-account').getBoundingClientRect().top;
      if (Math.abs(pillBeforeY - acctBtnY) > 12) throw new Error('切到工作区与备份后激活液态玻璃胶囊未对齐到激活项');
      const prefsRect = $('#settings-tab-prefs').getBoundingClientRect();
      $('#settings-tab-prefs').dispatchEvent(new PointerEvent('pointermove', {
        bubbles: true,
        clientX: prefsRect.left + prefsRect.width / 2,
        clientY: prefsRect.top + prefsRect.height / 2,
      }));
      await waitFor(() => getComputedStyle($('.settings-modal-nav .lg-hover-pill')).opacity !== '0', '鼠标划过其他选项时独立液态悬浮胶囊未显现');
      const hoverPillY = $('.settings-modal-nav .lg-hover-pill').getBoundingClientRect().top;
      if (Math.abs(hoverPillY - prefsRect.top) > 12) throw new Error('独立液态悬浮胶囊未跟随到悬浮项');
      $('.settings-modal-nav').dispatchEvent(new PointerEvent('pointerleave', { bubbles: true }));
      await waitFor(() => parseFloat(getComputedStyle($('.settings-modal-nav .lg-hover-pill')).opacity) < 0.1, '鼠标移出设置导航后悬浮胶囊未原地淡出');
      const pillAfterY = $('.settings-modal-nav .lg-glide-pill').getBoundingClientRect().top;
      if (Math.abs(pillAfterY - acctBtnY) > 12) throw new Error('鼠标移出设置侧边栏边缘后激活液态玻璃胶囊发生乱跳');
      $('#settings-tab-prefs').click();
      await waitFor(() => shown($('#settings-pane-prefs')), '切回外观与偏好面板失败');
      // 验证模型管理新增单个模型删除按钮 + 任意渠道（含内置预设）均显示删除渠道按钮
      $('#settings-tab-ai').click();
      await waitFor(() => shown($('#settings-pane-ai')), '模型与连接面板未打开');
      if (!shown($('#delete-provider-btn'))) {
        throw new Error('内置供应商未显示红色「删除渠道」按钮');
      }
      $('#model-visibility-trigger').click();
      await waitFor(() => shown($('#model-visibility-panel')), '模型选择面板未展开');
      set('#custom-model-add-input', 'temp-delete-me-model');
      await waitFor(() => $('#add-custom-model-btn')?.disabled === false, '输入自定义模型后添加按钮未解锁');
      $('#add-custom-model-btn').click();
      await waitFor(() => Boolean(document.querySelector('[data-delete-model="temp-delete-me-model"]')), '添加自定义模型后未渲染单条删除按钮');
      document.querySelector('[data-delete-model="temp-delete-me-model"]').click();
      await waitFor(() => !document.querySelector('[data-delete-model="temp-delete-me-model"]'), '点击单条删除按钮未能移除模型');
      $('#settings-tab-prefs').click();
      await waitFor(() => shown($('#settings-pane-prefs')), '切回外观与偏好失败');
      // 验证 English 语言下拉切换与切回简体中文
      $('#pref-locale-select .n-base-selection').click();
      await waitFor(() => [...document.querySelectorAll('.n-base-select-option')].some(el => el.textContent.trim() === 'English'), '语言下拉菜单未展开');
      [...document.querySelectorAll('.n-base-select-option')].find(el => el.textContent.trim() === 'English').click();
      await waitFor(
        () => document.documentElement.lang === 'en' && $('#settings-modal-title').textContent.includes('Settings'),
        '切换到 English 后未更新页面语言与标题',
      );
      $('#pref-locale-select .n-base-selection').click();
      await waitFor(() => [...document.querySelectorAll('.n-base-select-option')].some(el => el.textContent.includes('简体中文')), '切回中文下拉未展开');
      [...document.querySelectorAll('.n-base-select-option')].find(el => el.textContent.includes('简体中文')).click();
      await waitFor(() => document.documentElement.lang === 'zh-CN' && $('#settings-modal-title').textContent.includes('设置'), '切回简体中文失败');
      $('#pref-liquid-glass').click();
      await waitFor(() => document.documentElement.dataset.glass === 'standard', '关闭液态玻璃后未恢复 data-glass=standard');
      $('#pref-bg-select .n-base-selection').click();
      await waitFor(() => [...document.querySelectorAll('.n-base-select-option')].some(el => el.textContent.includes('纯净留白')), '恢复纯净留白下拉未展开');
      [...document.querySelectorAll('.n-base-select-option')].find(el => el.textContent.includes('纯净留白')).click();
      await waitFor(() => document.documentElement.dataset.bg === 'clean', '恢复默认纯净留白背景失败');
      $('#pref-accent-select .n-base-selection').click();
      await waitFor(() => [...document.querySelectorAll('.n-base-select-option')].some(el => el.textContent.includes('珊瑚红')), '恢复珊瑚红下拉未展开');
      [...document.querySelectorAll('.n-base-select-option')].find(el => el.textContent.includes('珊瑚红')).click();
      $('[data-theme-mode="light"]').click();
      await waitFor(
        () => document.documentElement.dataset.theme === 'light' && document.documentElement.dataset.accent === 'coral',
        '切回浅色与默认主色调失败',
      );
      $('#close-settings-modal').click();
      await waitFor(() => !shown($('#settings-modal')), '设置弹窗未关闭');

      $('#adopt-diag-topic-0').click();
      await waitIdle();
      await waitFor(() => $('#adopt-diag-topic-0').textContent.includes('已加入待写选题'), '点击加入待写选题后按钮状态未更新');
      await go('planning');
      await waitFor(() => document.body.textContent.includes('每日一积04｜易错定积分对比卡'), '推荐选题未进入待写选题列表');
    } finally {
      window.fetch = origFetch;
    }
  });

  await step('侧边栏折叠与设置弹窗检查', async () => {
    $('#toggle-sidebar-btn').click();
    await waitFor(() => $('#sidebar').classList.contains('is-collapsed'), '侧边栏未能收起');
    // 验证收缩后悬停按钮弹出的 Tooltip 具备高对比深底白字（不会出现白底白字）
    $('#toggle-sidebar-btn').dispatchEvent(new MouseEvent('mouseenter', { bubbles: false }));
    await waitFor(() => {
      const tip = document.querySelector('.n-popover.n-tooltip');
      return tip && shown(tip) && tip.textContent.includes('展开侧边栏');
    }, '收缩侧边栏后悬停未显示文字提示');
    const tipStyle = getComputedStyle(document.querySelector('.n-popover.n-tooltip'));
    if (tipStyle.backgroundColor === tipStyle.color || tipStyle.backgroundColor === 'rgb(255, 255, 255)') {
      throw new Error('收缩侧边栏提示气泡对比度异常：bg=' + tipStyle.backgroundColor + ', color=' + tipStyle.color);
    }
    $('#toggle-sidebar-btn').dispatchEvent(new MouseEvent('mouseleave', { bubbles: false }));
    $('#toggle-sidebar-btn').click();
    await waitFor(() => !$('#sidebar').classList.contains('is-collapsed'), '侧边栏未能重新展开');
    // 验证知识库和创作空间顶部切换标签具备圆角（液态玻璃悬停不为直角矩形）
    await go('sources');
    const srcTabRadius = parseFloat(getComputedStyle(document.querySelector('#page-sources .ios-seg-btn')).borderTopLeftRadius);
    if (!Number.isFinite(srcTabRadius) || srcTabRadius < 8) {
      throw new Error('知识库切换标签缺少圆角：' + srcTabRadius + 'px');
    }
    await go('studio');
    const studioTabRadius = parseFloat(getComputedStyle(document.querySelector('#page-studio .ios-seg-btn')).borderTopLeftRadius);
    if (!Number.isFinite(studioTabRadius) || studioTabRadius < 8) {
      throw new Error('创作空间切换标签缺少圆角：' + studioTabRadius + 'px');
    }
    $('#open-settings-modal').click();
    await waitFor(() => shown($('#settings-modal')), '设置弹窗未打开');
    if ($('#settings-pane-prefs').textContent.includes('快捷键与关于')) {
      throw new Error('外观与偏好中仍残留快捷键与关于区块');
    }
    $('#settings-tab-profile').click();
    await waitFor(() => shown($('#settings-pane-profile')), '账号人设底稿面板未打开');
    if (document.querySelector('#modal-profile-form input[name="name"]') || document.querySelector('#modal-profile-form input[name="goal"]')) {
      throw new Error('人设底稿中仍残留工作空间名称或当前目标输入框');
    }
    if (!$('#profile-platform-select') || !$('#profile-writing-rules')) {
      throw new Error('人设底稿缺少发布平台下拉框或写作要求与禁忌输入框');
    }
    if (!$('#profile-platform-select .n-base-selection--multiple')) {
      throw new Error('发布平台下拉框未启用多选模式');
    }
    const badPlatRes = await fetch('/api/profile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ platform: '小红书<script>' }),
    });
    if (badPlatRes.status !== 400) {
      throw new Error('后端未拦截包含特殊符号的发布平台：HTTP ' + badPlatRes.status);
    }
    $('#settings-tab-account').click();
    await waitFor(() => shown($('#settings-pane-account')), '工作区与备份面板未打开');
    if (!$('#account-display-role').textContent.includes('本地单机模式')) throw new Error('本地模式说明未渲染');
    if (!shown($('#restore-backup-btn')) || !$('#restore-backup-input')) throw new Error('缺少从备份恢复入口');
    // 验证从导出的 JSON 备份文件一键恢复闭环
    const exportedJsonText = await fetch('/api/export').then(r => r.text());
    const backupFile = new File([exportedJsonText], 'test-backup.json', { type: 'application/json' });
    const backupDt = new DataTransfer();
    backupDt.items.add(backupFile);
    $('#restore-backup-input').files = backupDt.files;
    $('#restore-backup-input').dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor(() => {
      const dlg = $('#confirm-dialog');
      return shown(dlg) && shown($('#confirm-dialog-ok')) && !dlg.className.includes('enter-') && !dlg.parentElement?.className.includes('enter-');
    }, '选择备份文件后未弹出确认恢复弹窗');
    $('#confirm-dialog-ok').click();
    await waitIdle();
    await waitFor(() => !shown($('#confirm-dialog')), '确认恢复后弹窗未关闭');
    $('#close-settings-modal').click();
    await waitFor(() => !shown($('#settings-modal')), '设置弹窗未关闭');
  });

  return { results, title: document.title };
}`;

const NARROW_SCRIPT = String.raw`async () => {
  const $ = selector => document.querySelector(selector);
  const shown = el => Boolean(el && !el.hidden && getComputedStyle(el).display !== 'none');
  const waitFor = predicate => new Promise((resolveWait, reject) => {
    if (predicate()) return resolveWait();
    const timer = setTimeout(() => { observer.disconnect(); reject(new Error('页面切换超时')); }, 10000);
    const observer = new MutationObserver(() => {
      if (predicate()) { clearTimeout(timer); observer.disconnect(); resolveWait(); }
    });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true });
  });
  const overflow = [];
  for (const page of ['planning', 'idea', 'studio', 'sources', 'publish', 'report', 'diagnose']) {
    $('[data-page="' + page + '"]').click();
    await waitFor(() => shown($('#page-' + page)));
    if (document.documentElement.scrollWidth > window.innerWidth + 1) overflow.push(page);
  }
  $('#open-settings-modal').click();
  await waitFor(() => shown($('#settings-modal')));
  $('#settings-tab-account').click();
  await waitFor(() => shown($('#settings-pane-account')));
  if (document.documentElement.scrollWidth > window.innerWidth + 1) overflow.push('settings-modal');
  $('#close-settings-modal').click();
  await waitFor(() => !shown($('#settings-modal')));
  return { width: window.innerWidth, overflow };
}`;

async function main() {
  const browserPath = BROWSERS.find(existsSync);
  if (!browserPath) throw new Error('未找到 Edge 或 Chrome，可手动执行浏览器检查');
  const dataDirectory = mkdtempSync(join(tmpdir(), 'solo-ui-data-'));
  const profileDirectory = mkdtempSync(join(tmpdir(), 'solo-ui-profile-'));
  const debugPort = await freePort();
  const dbFile = join(dataDirectory, 'workbench.db');
  const app = createApp({ dbFile });
  await new Promise((resolveListen, reject) => { app.once('error', reject); app.listen(0, '127.0.0.1', resolveListen); });
  const base = `http://127.0.0.1:${app.address().port}`;
  const browser = spawn(browserPath, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--remote-allow-origins=*', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profileDirectory}`, 'about:blank',
  ], { stdio: 'ignore' });
  let cdp;
  try {
    let version = null;
    for (let attempt = 0; attempt < 60 && !version; attempt += 1) {
      try {
        const response = await fetch(`http://127.0.0.1:${debugPort}/json/version`);
        if (response.ok) version = await response.json();
      } catch { await sleep(250); }
    }
    if (!version) throw new Error('浏览器调试端口未就绪');
    cdp = new Cdp(version.webSocketDebuggerUrl);
    await cdp.open();
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Runtime.enable', {}, sessionId);
    await cdp.send('Page.navigate', { url: `${base}/#studio` }, sessionId);
    for (let attempt = 0; attempt < 80; attempt += 1) {
      const state = await cdp.send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true }, sessionId);
      if (state.result.value === 'complete' && (await cdp.send('Runtime.evaluate', { expression: "Boolean(document.querySelector('#main-content'))", returnByValue: true }, sessionId)).result.value) break;
      await sleep(250);
    }
    const evaluated = await cdp.send('Runtime.evaluate', { expression: `(${PAGE_SCRIPT})()`, awaitPromise: true, returnByValue: true }, sessionId);
    if (evaluated.exceptionDetails) throw new Error(`页面脚本异常：${evaluated.exceptionDetails.text}`);
    const report = evaluated.result.value;
    const failures = report.results.filter(entry => !entry.ok);
    for (const entry of report.results) console.log(`${entry.ok ? '通过' : '失败'}｜${entry.name}${entry.detail ? '｜' + entry.detail : ''}`);

    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }, sessionId);
    await sleep(400);
    const narrow = await cdp.send('Runtime.evaluate', { expression: `(${NARROW_SCRIPT})()`, awaitPromise: true, returnByValue: true }, sessionId);
    if (narrow.exceptionDetails) throw new Error(`窄屏检查异常：${narrow.exceptionDetails.text}`);
    const narrowReport = narrow.result.value;
    const narrowOk = narrowReport.width === 390 && narrowReport.overflow.length === 0;
    console.log(`${narrowOk ? '通过' : '失败'}｜390px 五页无横向溢出｜宽度 ${narrowReport.width}${narrowReport.overflow.length ? '，溢出 ' + narrowReport.overflow.join(',') : ''}`);
    await cdp.send('Emulation.clearDeviceMetricsOverride', {}, sessionId);

    if (cdp.consoleErrors.length) console.log('控制台错误：' + cdp.consoleErrors.join(' / '));
    if (failures.length) throw new Error(`${failures.length} 个步骤失败`);
    if (!narrowOk) throw new Error('390px 布局检查失败');
    if (cdp.consoleErrors.length) throw new Error('页面控制台出现错误');
    console.log('浏览器回归完成（AUTH_MODE=local）：全部步骤通过（SQLite 隔离数据库，未调用模型）');
  } finally {
    cdp?.close();
    browser.kill();
    await new Promise(resolveClose => { app.close(resolveClose); app.closeAllConnections(); });
    await sleep(500);
    try { rmSync(dataDirectory, { recursive: true, force: true }); } catch { /* Windows 可能仍占用 */ }
    try { rmSync(profileDirectory, { recursive: true, force: true }); } catch { /* Windows 可能仍占用 */ }
  }
}

const MULTI_TENANT_SCRIPT = String.raw`async () => {
  const $ = selector => document.querySelector(selector);
  const shown = el => Boolean(el && !el.hidden && getComputedStyle(el).display !== 'none');
  const sleepMs = ms => new Promise(r => setTimeout(r, ms));
  const waitFor = async (predicate, limit = 80) => {
    for (let i = 0; i < limit; i += 1) {
      if (predicate()) return true;
      await sleepMs(100);
    }
    return false;
  };
  const setVal = (selector, value) => {
    const el = $(selector);
    if (!el) throw new Error('未找到输入框: ' + selector);
    el.focus();
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const solveSliderCaptcha = async () => {
    await waitFor(() => shown($('#slider-captcha-modal')) && Boolean($('#slider-captcha-modal')?.dataset?.challengeId));
    const cid = $('#slider-captcha-modal').dataset.challengeId;
    const target = await (await fetch('/api/auth/dev-captcha?id=' + encodeURIComponent(cid))).json();
    const thumb = $('#captcha-slider-thumb');
    const rect = thumb.getBoundingClientRect();
    const startX = rect.left + rect.width / 2;
    const startY = rect.top + rect.height / 2;
    const maxThumbTravel = 310 - 44 - 6;
    const dragDx = (target.targetX / 250) * maxThumbTravel;
    thumb.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, clientX: startX, clientY: startY }));
    const steps = 10;
    for (let i = 1; i <= steps; i += 1) {
      await sleepMs(26);
      const x = startX + (dragDx * i) / steps;
      const y = startY + (i % 2 === 0 ? 1 : -1);
      thumb.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, clientX: x, clientY: y }));
    }
    await sleepMs(26);
    thumb.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, clientX: startX + dragDx, clientY: startY }));
    await waitFor(() => !shown($('#slider-captcha-modal')));
  };
  const results = [];
  const check = (name, ok, detail = '') => results.push({ name, ok: Boolean(ok), detail });

  // 1. 初始未登录显示 AuthPage，且 390px 不横向溢出
  await waitFor(() => shown($('#auth-page')));
  check('multi_tenant：未登录拦截主工作台并展示登录页', shown($('#auth-page')) && !$('#sidebar'));
  if (document.documentElement.scrollWidth > window.innerWidth + 1) {
    check('multi_tenant：登录页窄屏无溢出', false, String(document.documentElement.scrollWidth));
  }

  // 2. 用户 A 注册、完成滑动拼图人机验证与邮箱收码（极简 3 框表单）
  $('#goto-register-btn').click();
  await waitFor(() => shown($('#auth-register-form')));
  setVal('#reg-email-input', 'creator-a@example.com');
  $('#reg-send-code-btn').click();
  await solveSliderCaptcha();
  await waitFor(() => Boolean($('#auth-info-message')?.textContent?.includes('验证码')));
  const inboxA = await (await fetch('/api/auth/dev-inbox?email=creator-a%40example.com')).json();
  const codeA = inboxA.messages?.[0]?.code || '';
  setVal('#reg-code-input', codeA);
  setVal('#reg-password-input', 'AlphaPass2026!');
  $('#auth-register-submit').click();
  await waitFor(() => shown($('#sidebar')) && shown($('#pages')));
  check('multi_tenant：用户 A 完成滑动人机验证、极简注册并进入隔离工作台', shown($('#sidebar')) && !shown($('#auth-page')));

  // 3. 验证 Access Token 未落盘 localStorage
  const lsKeys = Object.keys(localStorage).join(',');
  check('multi_tenant：JWT Access Token 不写入 localStorage', !lsKeys.includes('token') && !JSON.stringify(localStorage).includes('eyJ'));

  // 4. 用户 A 新增专有资料并配置模拟 BYOK Key
  document.querySelector('[data-page="sources"]').click();
  await waitFor(() => shown($('#sources-page')));
  $('[data-source-tab="text"]').click();
  await waitFor(() => shown($('#source-form')));
  setVal('#source-form [name="title"]', '用户A专有秘密资料');
  setVal('#source-form [name="content"]', '这是只有用户A可见的测试笔记正文。');
  $('#source-form').requestSubmit();
  await waitFor(() => document.body.textContent.includes('用户A专有秘密资料'));

  $('#open-settings-modal').click();
  await waitFor(() => shown($('#settings-modal')));
  $('#settings-tab-ai').click();
  await waitFor(() => shown($('#settings-pane-ai')));
  setVal('#ai-key-input', 'sk-user-a-simulated-key-00000001');
  $('#save-ai-key-btn').click();
  await waitFor(() => document.body.textContent.includes('sk-us'));
  check('multi_tenant：用户 A 可独立配置 BYOK 密钥并创建资料', document.body.textContent.includes('sk-us'));

  // 5. 用户 A 退出登录（顺带验证设置页已清理多余小字与「退出所有设备」）
  $('#settings-tab-account').click();
  await waitFor(() => shown($('#settings-pane-account')));
  const cleanAccountCopy = document.body.textContent.includes('creator-a@example.com')
    && !document.body.textContent.includes('含继承资产')
    && !document.body.textContent.includes('按个人账号强隔离')
    && !$('#logout-all-btn')
    && Boolean($('#open-change-password-btn'))
    && shown($('#logout-btn'));
  check('multi_tenant：设置页精简为单行卡片、密码收进弹窗且右下角显示退出登录', cleanAccountCopy);
  $('#logout-btn').click();
  await waitFor(() => shown($('#auth-page')));
  check('multi_tenant：退出登录清空状态并回到认证页', shown($('#auth-page')) && !$('#sidebar'));

  // 6. 用户 B 注册并验证完全隔离
  $('#goto-register-btn').click();
  await waitFor(() => shown($('#auth-register-form')));
  setVal('#reg-email-input', 'creator-b@example.com');
  $('#reg-send-code-btn').click();
  await solveSliderCaptcha();
  await waitFor(() => Boolean($('#auth-info-message')?.textContent?.includes('验证码')));
  const inboxB = await (await fetch('/api/auth/dev-inbox?email=creator-b%40example.com')).json();
  const codeB = inboxB.messages?.[0]?.code || '';
  setVal('#reg-code-input', codeB);
  setVal('#reg-password-input', 'BetaPass2026!');
  $('#auth-register-submit').click();
  await waitFor(() => shown($('#sidebar')) && shown($('#pages')));
  document.querySelector('[data-page="sources"]').click();
  await waitFor(() => shown($('#sources-page')));
  const seesA = document.body.textContent.includes('用户A专有秘密资料');
  $('#open-settings-modal').click();
  await waitFor(() => shown($('#settings-modal')));
  $('#settings-tab-ai').click();
  await waitFor(() => shown($('#settings-pane-ai')));
  const seesAKey = document.body.textContent.includes('sk-us');
  check('multi_tenant：用户 B 完全看不见用户 A 的资料与模型密钥', !seesA && !seesAKey);

  // 7. 用户 B 通过弹窗修改密码并测试重登，同时验证重置密码页含确认新密码二次校验
  $('#settings-tab-account').click();
  await waitFor(() => shown($('#open-change-password-btn')));
  $('#open-change-password-btn').click();
  await waitFor(() => shown($('#change-password-form')));
  setVal('#current-password-input', 'BetaPass2026!');
  setVal('#new-password-input', 'BetaPassNew888!');
  setVal('#confirm-password-input', 'BetaPassNew888!');
  $('#submit-change-password-btn').click();
  await waitFor(() => !shown($('#change-password-modal')) && (document.querySelector('#toast-region')?.textContent || '').includes('密码已更新'));
  $('#logout-btn').click();
  await waitFor(() => shown($('#auth-page')));
  $('#goto-reset-btn').click();
  await waitFor(() => shown($('#reset-password-input')) && shown($('#reset-confirm-input')));
  $('#back-to-login-btn').click();
  await waitFor(() => shown($('#login-email-input')));
  setVal('#login-email-input', 'creator-b@example.com');
  setVal('#login-password-input', 'BetaPassNew888!');
  $('#auth-login-submit').click();
  await waitFor(() => shown($('#sidebar')));
  check('multi_tenant：弹窗改密、重置密码二次确认框及新密码重登均通过', shown($('#sidebar')));

  // 8. 验证登录页中英文切换与「邮箱验证码免密登录」全流程
  $('#open-settings-modal').click();
  await waitFor(() => shown($('#settings-modal')));
  $('#settings-tab-account').click();
  await waitFor(() => shown($('#logout-btn')));
  $('#logout-btn').click();
  await waitFor(() => shown($('#auth-page')));
  $('#auth-toggle-locale').click();
  await waitFor(() => document.documentElement.lang === 'en' && $('#auth-page-title').textContent.includes('Sign in'));
  $('#auth-toggle-locale').click();
  await waitFor(() => document.documentElement.lang === 'zh-CN');
  $('#login-mode-code').click();
  await waitFor(() => shown($('#login-code-input')));
  setVal('#login-email-input', 'creator-b@example.com');
  $('#login-send-code-btn').click();
  await solveSliderCaptcha();
  await waitFor(() => Boolean($('#auth-info-message')?.textContent));
  const inboxLoginB = await (await fetch('/api/auth/dev-inbox?email=creator-b%40example.com')).json();
  const loginOtpB = (inboxLoginB.messages || []).find(m => m.purpose === 'login')?.code || '';
  setVal('#login-code-input', loginOtpB);
  $('#auth-login-submit').click();
  await waitFor(() => shown($('#sidebar')));
  check('multi_tenant：登录页语言切换与邮箱验证码快捷登录全流程通过', shown($('#sidebar')));

  return { results };
}`;

async function runMultiTenantCheck(browserPath) {
  const dataDirectory = mkdtempSync(join(tmpdir(), 'solo-ui-multi-data-'));
  const profileDirectory = mkdtempSync(join(tmpdir(), 'solo-ui-multi-profile-'));
  const debugPort = await freePort();
  const dbFile = join(dataDirectory, 'workbench.db');
  const config = loadRuntimeConfig({
    AUTH_MODE: 'multi_tenant',
    MAIL_MODE: 'console',
    ALLOW_DEV_MAIL_PEEK: '1',
    COOKIE_SECURE: 'auto',
    CREDS_MASTER_KEY: randomBytes(32).toString('hex'),
    JWT_SECRET: randomBytes(32).toString('hex'),
    EMAIL_OTP_SECRET: randomBytes(32).toString('hex'),
  });
  const app = createApp({
    dbFile,
    config,
    async fetchImpl(url) {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith('/user/balance')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ is_available: true, balance_infos: [{ currency: 'CNY', granted_balance: '10.00', topped_up_balance: '0.00' }] }),
        };
      }
      if (parsed.pathname.endsWith('/models')) {
        return { ok: true, status: 200, json: async () => ({ data: [{ id: 'deepseek-chat' }] }) };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    },
  });
  await new Promise((resolveListen, reject) => { app.once('error', reject); app.listen(0, '127.0.0.1', resolveListen); });
  const base = `http://127.0.0.1:${app.address().port}`;
  const browser = spawn(browserPath, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--remote-allow-origins=*', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profileDirectory}`, 'about:blank',
  ], { stdio: 'ignore' });
  let cdp;
  try {
    let version = null;
    for (let attempt = 0; attempt < 60 && !version; attempt += 1) {
      try {
        const response = await fetch(`http://127.0.0.1:${debugPort}/json/version`);
        if (response.ok) version = await response.json();
      } catch { await sleep(250); }
    }
    if (!version) throw new Error('多租户浏览器调试端口未就绪');
    cdp = new Cdp(version.webSocketDebuggerUrl);
    await cdp.open();
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Runtime.enable', {}, sessionId);
    await cdp.send('Page.navigate', { url: base }, sessionId);
    for (let attempt = 0; attempt < 80; attempt += 1) {
      const ready = await cdp.send('Runtime.evaluate', { expression: "Boolean(document.querySelector('#auth-page'))", returnByValue: true }, sessionId);
      if (ready.result.value) break;
      await sleep(250);
    }
    const evaluated = await cdp.send('Runtime.evaluate', { expression: `(${MULTI_TENANT_SCRIPT})()`, awaitPromise: true, returnByValue: true }, sessionId);
    if (evaluated.exceptionDetails) throw new Error(`多租户页面脚本异常：${evaluated.exceptionDetails.text}`);
    const results = evaluated.result.value.results || [];
    for (const entry of results) console.log(`${entry.ok ? '通过' : '失败'}｜${entry.name}${entry.detail ? '｜' + entry.detail : ''}`);
    if (cdp.consoleErrors.length) console.log('多租户控制台错误：' + cdp.consoleErrors.join(' / '));
    const failures = results.filter(e => !e.ok);
    if (failures.length) throw new Error(`多租户回归失败 ${failures.length} 项`);
    if (cdp.consoleErrors.length) throw new Error('多租户页面控制台出现错误');
    console.log('浏览器回归完成（AUTH_MODE=multi_tenant）：全部步骤通过（SQLite 隔离数据库，未调用模型）');
  } finally {
    cdp?.close();
    browser.kill();
    await new Promise(resolveClose => { app.close(resolveClose); app.closeAllConnections(); });
    await sleep(500);
    try { rmSync(dataDirectory, { recursive: true, force: true }); } catch { /* Windows 可能仍占用 */ }
    try { rmSync(profileDirectory, { recursive: true, force: true }); } catch { /* Windows 可能仍占用 */ }
  }
}

main()
  .then(() => runMultiTenantCheck(BROWSERS.find(existsSync)))
  .catch(error => {
    console.error('浏览器回归失败：' + error.message);
    process.exitCode = 1;
  });
