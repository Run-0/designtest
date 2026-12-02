// 浏览器回归检查：不依赖第三方包，使用 Node 22 内置 WebSocket 驱动本机 Edge/Chrome 的 CDP。
// 只连隔离临时数据实例，不读取真实凭据或用户工作区，不调用外部模型。
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import net from 'node:net';
import { createApp } from '../server.mjs';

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
      }, 30000);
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

  await step('AI 未配置时按钮禁用并给出原因', async () => {
    await go('planning');
    $('#open-settings-modal').click();
    await waitFor(() => shown($('#settings-modal')), '设置弹窗未打开');
    $('#settings-tab-ai').click();
    await waitFor(() => shown($('#settings-pane-ai')) && !$('#connection-message').textContent.includes('正在读取'), 'AI 连接状态未加载');
    const msg = $('#connection-message').textContent.slice(0, 60);
    $('#close-settings-modal').click();
    await waitFor(() => !shown($('#settings-modal')), '设置弹窗未关闭');
    await go('studio');
    if (!$('#ai-draft').disabled) throw new Error('AI 按钮应禁用');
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
    set('#source-form [name="title"]', '浏览器回归测试资料');
    set('#source-form [name="content"]', '这是浏览器回归脚本写入的合成资料，仅用于验证流程：先把待办分成必须完成、可以推进、暂缓处理三类，再为每项写下一步动作。');
    $('#source-form').requestSubmit();
    await waitIdle();
    await waitFor(() => shown($('#source-tab-all')) && document.querySelectorAll('.source-card').length === 2, '资料未出现');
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
          candidates: [{ title: 'AI 建议直接采纳回归选题', angle: '直击重点', reason: '回归校验', estimatedMinutes: 40, sourceIds: [] }],
          totalMinutes: 40, remainingMinutes: 140, reason: '模拟建议', budget: { remainingCny: 1 },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return realFetch(url, opts);
    };
    try {
      $('#ai-plan-btn').click();
      await waitIdle();
      await waitFor(() => shown($('#ai-plan-panel')), 'AI 选题候选面板未展开');
      if ($('#ai-plan-confirm').disabled) throw new Error('生成选题建议后默认全选，“确认采纳”不应处于禁用状态');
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
    await waitIdle();
    await waitFor(() => document.querySelectorAll('#content-list .list-row').length === 1, '删除选题按钮未能删掉选题');
    document.querySelector('#content-list .list-row').click();
    await waitFor(() => shown($('#page-studio')), '点击计划后未进入创作空间');
    if ($('[data-studio-tab="interview"]')) throw new Error('创作空间不应再展示 30 秒录实测页签');
    if ($('#generate-draft')) throw new Error('创作空间不应再展示模板起草按钮');
  });

  await step('编辑、检查并送入待发布（内嵌页签）', async () => {
    set('#editor-body', '这是浏览器回归脚本写入的完整正文，不是真实发布内容。把一周任务分为必须完成、可以推进、暂缓处理三类，再为每一项写下下一步动作。周末检查实际完成情况，并根据记录调整安排。本段仅用于验证编辑、检查、人工确认与发布登记流程，不声称已经验证效率收益。');
    $('#save-draft').click();
    await waitIdle();
    $('[data-studio-tab="check"]').click();
    await waitFor(() => shown($('#studio-tab-check')), '核验与确认页签未打开');
    if (!$('#ai-verify-toggle') || !$('#ai-verify-toggle').disabled) throw new Error('AI 未配置时对照核查开关应禁用');
    $('#review-draft').click();
    await waitIdle();
    await waitFor(() => $('#review-results .check-list') !== null, '检查结果未出现');
    if ($('#approve-draft').disabled === false) throw new Error('未勾选人工确认时不应允许提交');
    $('#human-confirm').click();
    await waitFor(() => !$('#approve-draft').disabled, '勾选后仍不能确认');
    $('#approve-form').requestSubmit();
    await waitIdle();
    await waitFor(() => shown($('#go-publish-btn')), '确认后未出现前往待发布按钮');
  });

  await step('登记发布网址并验证创作空间不再残留已发布文章', async () => {
    await go('publish');
    await waitFor(() => document.querySelector('.publish-register-bar input') !== null, '待发布登记表单未出现');
    set('.publish-register-bar input', 'https://example.com/browser-regression-not-a-real-post');
    $('.publish-register-bar button[type="submit"]').click();
    await waitIdle();
    await go('studio');
    await waitFor(() => shown($('#editor-empty')) && !shown($('#editor-content')), '已发布内容仍停留在创作空间中');
    await go('report');
    await waitFor(() => document.querySelectorAll('.publish-history-row').length > 0, '数据复盘未显示已发布历史');
    await waitFor(() => $('#metrics-item').options.length > 0, '复盘下拉未加载');
    set('#metrics-form [name="views"]', '100');
    set('#metrics-form [name="likes"]', '15');
    set('#metrics-form [name="comments"]', '3');
    set('#metrics-form [name="saves"]', '2');
    $('#metrics-form').requestSubmit();
    await waitIdle();
    await waitFor(() => $('#report-rows').textContent.includes('20%'), '互动率未显示 20%');
    document.querySelector('.publish-history-row').click();
    await waitFor(() => shown($('#page-studio')) && shown($('#studio-readonly-banner')), '从已发布列表点击未能以只读模式打开');
  });

  await step('侧边栏折叠与设置弹窗检查', async () => {
    $('#toggle-sidebar-btn').click();
    await waitFor(() => $('#sidebar').classList.contains('is-collapsed'), '侧边栏未能收起');
    $('#toggle-sidebar-btn').click();
    await waitFor(() => !$('#sidebar').classList.contains('is-collapsed'), '侧边栏未能重新展开');
    $('#open-settings-modal').click();
    await waitFor(() => shown($('#settings-modal')), '设置弹窗未打开');
    $('#settings-tab-account').click();
    await waitFor(() => shown($('#settings-pane-account')), '工作区与备份面板未打开');
    if (!$('#account-display-role').textContent.includes('本地单机模式')) throw new Error('本地模式说明未渲染');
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
  for (const page of ['planning', 'idea', 'studio', 'sources', 'publish', 'report']) {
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
  const app = createApp({ dataFile: join(dataDirectory, 'workspace.json') });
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
    console.log('浏览器回归完成：全部步骤通过（隔离数据，未调用模型）');
  } finally {
    cdp?.close();
    browser.kill();
    await new Promise(resolveClose => { app.close(resolveClose); app.closeAllConnections(); });
    await sleep(500);
    try { rmSync(dataDirectory, { recursive: true, force: true }); } catch { /* Windows 可能仍占用 */ }
    try { rmSync(profileDirectory, { recursive: true, force: true }); } catch { /* Windows 可能仍占用 */ }
  }
}

main().catch(error => {
  console.error('浏览器回归失败：' + error.message);
  process.exitCode = 1;
});
