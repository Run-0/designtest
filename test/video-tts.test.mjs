import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { VOICE_PRESETS, cleanNarrationForSpeech, normalizeSpeechText, synthesizeSpeech, buildLocalStoryboard, normalizeMotion, inferMotionForScene } from '../video-tts.mjs';
import { generateVideoStoryboard } from '../ai-workflow.mjs';
import { createInitialState } from '../domain.mjs';
import { createApp } from '../server.mjs';
import { loadRuntimeConfig } from '../env-config.mjs';

test('video-tts：声线白名单、参数边界拦截与模拟语音流正常关闭', async () => {
  assert.equal(VOICE_PRESETS.length, 5);
  assert.equal(VOICE_PRESETS.some(v => v.id === 'en-US-AvaNeural'), false, '已移除无法念中文的纯英文音色');
  assert.equal(cleanNarrationForSpeech('**重点**[1] `code` 测试'), '重点 code 测试');
  const mathSpoken = normalizeSpeechText('【原题】计算 ∫₀^π x·sinx/(1+cos²x) dx，答案 π²/4');
  assert.match(mathSpoken, /先看原题/);
  assert.match(mathSpoken, /从 0 到派的定积分/);
  assert.match(mathSpoken, /cos x 的平方/);
  assert.match(mathSpoken, /4 分之派的平方/);
  assert.equal(/[∫π²【】]/.test(mathSpoken), false, '口语化后不应残留难以朗读的数学符号与方括号');

  await assert.rejects(() => synthesizeSpeech({ text: '   ' }), /不能为空/);
  await assert.rejects(() => synthesizeSpeech({ text: '字'.repeat(601) }), /最多 600 字/);
  await assert.rejects(() => synthesizeSpeech({ text: '你好', voice: 'unknown-voice' }), /不支持的语音声线/);
  await assert.rejects(() => synthesizeSpeech({ text: '你好', rate: 80 }), /-30% 到 \+40%/);

  let closed = false;
  let capturedRate = '';
  const fakeFactory = () => ({
    async setMetadata() {},
    toStream(_text, opts) {
      capturedRate = opts.rate;
      const audioStream = new EventEmitter();
      const metadataStream = new EventEmitter();
      queueMicrotask(() => {
        metadataStream.emit('data', Buffer.from(JSON.stringify({
          Metadata: [
            { Type: 'WordBoundary', Data: { Offset: 1000000, Duration: 3000000, text: { Text: '区间' } } },
            { Type: 'WordBoundary', Data: { Offset: 4000000, Duration: 4000000, text: { Text: '再现' } } },
          ],
        })));
        audioStream.emit('data', Buffer.from('FAKE_MP3_BYTES_1234567890'));
        audioStream.emit('end');
      });
      return { audioStream, metadataStream };
    },
    close() { closed = true; },
  });

  const out = await synthesizeSpeech({
    text: '区间再现一步消掉x',
    voice: 'zh-CN-YunxiNeural',
    rate: 10,
    ttsFactory: fakeFactory,
  });
  assert.equal(closed, true, '合成完成后必须关闭底层 WebSocket');
  assert.equal(capturedRate, '+10%');
  assert.equal(out.mimeType, 'audio/mpeg');
  assert.equal(out.words.length, 2);
  assert.equal(out.words[0].text, '区间');
  assert.equal(out.words[0].offsetMs, 100);
  assert.ok(out.durationMs >= 980);
  assert.equal(Buffer.from(out.audioBase64, 'base64').toString(), 'FAKE_MP3_BYTES_1234567890');
});

test('buildLocalStoryboard：自动识别【】小节并过滤源码复制行，0 费用拆出清晰分镜', () => {
  assert.throws(() => buildLocalStoryboard({ title: '空', body: '  ' }), /正文为空/);
  const scenes = buildLocalStoryboard({
    title: '考研积分｜区间再现一步消掉 x·sinx',
    body: [
      '【原题】计算定积分：∫₀^π x·sinx/(1+cos²x) dx',
      '【简单思路】令 t = π - x 做区间再现，原式相加消去前面的 x，再直接凑微分。',
      '【最终答案】π²/4',
      '复制制图源码：\n$\\int_0^\\pi$',
    ].join('\n\n'),
  });
  assert.equal(scenes.length, 4);
  assert.equal(scenes[0].badge, '开场');
  assert.equal(scenes[1].badge, '原题');
  assert.equal(scenes[2].badge, '简单思路');
  assert.equal(scenes[3].badge, '最终答案');
  assert.ok(scenes.every(s => !s.narration.includes('制图源码')));
});

test('generateVideoStoryboard：通过受控 AI 通道拆镜并校验结构', async () => {
  const state = createInitialState();
  const calls = [];
  const fakeAi = {
    async chat(messages, opts) {
      calls.push({ messages, opts });
      return {
        provider: 'DeepSeek',
        model: 'deepseek-chat',
        requestId: 'req-sb-1',
        usage: { promptTokens: 200, completionTokens: 150, totalTokens: 350 },
        message: {
          content: JSON.stringify({
            status: 'storyboard',
            scenes: [
              { badge: '开场', headline: '一步消掉乘积 x', points: ['定积分高频秒杀技巧'], narration: '遇到带 x 的三角定积分千万别硬算！' },
              { badge: '关键一步', headline: '令 t = π - x', points: ['首尾相加得 2I', '直接凑微分化为 arctan'], narration: '先令 t 等于派减 x 做区间再现，分子前的 x 瞬间消失。' },
              { badge: '答案', headline: '最终结果 π²/4', points: ['别忘记最后除以 2'], narration: '代入上下限，答案就是四分之派平方。' },
            ],
          }),
        },
      };
    },
  };

  const out = await generateVideoStoryboard(fakeAi, state, {
    title: '区间再现秒杀第 6 题',
    body: '先令 t = π - x 消去分子前的 x，再凑微分得出答案 π²/4。',
  }, { aspectRatio: '9:16' });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].opts.taskLabel, '视频分镜脚本');
  assert.equal(out.scenes.length, 3);
  assert.equal(out.scenes[1].badge, '关键一步');
});

test('server：视频分镜接口与 TTS 接口鉴权、白名单和本地分镜闭环', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'video-api-'));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true }); } catch {} });

  const app = createApp({
    dbFile: join(dir, 'workbench.db'),
    config: loadRuntimeConfig({ AUTH_MODE: 'local', MAIL_MODE: 'console' }),
    ttsSynthesizer: async ({ text, voice, rate }) => ({
      audioBase64: Buffer.from(`MOCK:${voice}:${rate}:${text}`).toString('base64'),
      mimeType: 'audio/mpeg',
      durationMs: 2400,
      words: [{ offsetMs: 0, durationMs: 2000, text }],
      voice,
      rate,
    }),
  });
  await new Promise((res, rej) => { app.once('error', rej); app.listen(0, '127.0.0.1', res); });
  t.after(() => new Promise(res => { app.close(res); app.closeAllConnections(); }));
  const base = `http://127.0.0.1:${app.address().port}`;

  const voicesRes = await fetch(`${base}/api/tts/voices`).then(r => r.json());
  assert.ok(Array.isArray(voicesRes.voices) && voicesRes.voices.length >= 5);

  const ttsRes = await fetch(`${base}/api/tts/synthesize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: '大家好', voice: 'zh-CN-XiaoxiaoNeural', rate: 5 }),
  });
  assert.equal(ttsRes.status, 200);
  const ttsJson = await ttsRes.json();
  assert.equal(ttsJson.durationMs, 2400);

  // 非法字段拦截
  const badTts = await fetch(`${base}/api/tts/synthesize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: '你好', hack: 1 }),
  });
  assert.equal(badTts.status, 400);

  // 创建一条有正文的草稿，测试本地 0 费用分镜接口
  const planRes = await fetch(`${base}/api/plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ count: 1 }),
  }).then(r => r.json());
  const itemId = planRes.items[0].id;
  await fetch(`${base}/api/items/${itemId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: '测试短视频脚本',
      body: '第一段讲清核心痛点，为什么大家总觉得规划难坚持。\n\n第二段给出三类分法，立刻减负一半。\n\n第三段总结复盘动作，本周就能直接试起来。',
    }),
  });

  const sbRes = await fetch(`${base}/api/items/${itemId}/video-storyboard`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'local', aspectRatio: '9:16' }),
  });
  assert.equal(sbRes.status, 200);
  const sbJson = await sbRes.json();
  assert.equal(sbJson.mode, 'local');
  assert.ok(sbJson.scenes.length >= 3);
});

test('videoStudioEngine 精简双色背景、单幕独立倍速与 WSOLA 保调变速正确', async () => {
  const engine = await import('../frontend/src/utils/videoStudioEngine.js');
  assert.equal(engine.VIDEO_THEMES.length, 2);
  assert.deepEqual(engine.VIDEO_THEMES.map(t => t.id), ['dark', 'light']);
  assert.equal(engine.resolveVideoTheme('light').dark, false);
  assert.equal(engine.resolveVideoTheme('unknown').dark, true);

  assert.equal(engine.clampSceneSpeed(0.2), 0.5);
  assert.equal(engine.clampSceneSpeed(3.5), 2.0);
  assert.equal(engine.clampSceneSpeed(1.25), 1.25);

  const fastDur = engine.getSceneDurationSec({ audioDurationMs: 4000, speed: 2.0 });
  const normDur = engine.getSceneDurationSec({ audioDurationMs: 4000, speed: 1.0 });
  const slowDur = engine.getSceneDurationSec({ audioDurationMs: 4000, speed: 0.5 });
  assert.ok(fastDur < normDur && normDur < slowDur);

  const cues = engine.buildKineticCues(
    '今天讲一个核心技巧',
    [{ text: '今天讲', offsetMs: 0, durationMs: 1000 }, { text: '核心技巧', offsetMs: 1000, durationMs: 1000 }],
    1.2,
    12,
    2.0,
  );
  assert.ok(cues.length >= 1);
  assert.ok(cues[0].endMs <= 1100);

  const sr = 24000;
  const tone = new Float32Array(sr); // 1.0s 440Hz 正弦波
  for (let i = 0; i < sr; i += 1) tone[i] = Math.sin((2 * Math.PI * 440 * i) / sr) * 0.5;
  const faster = engine.timeStretchMonoPcm(tone, sr, 1.5);
  const slower = engine.timeStretchMonoPcm(tone, sr, 0.75);
  assert.ok(Math.abs(faster.length - Math.round(sr / 1.5)) <= 48);
  assert.ok(Math.abs(slower.length - Math.round(sr / 0.75)) <= 48);
  assert.ok(faster.every(v => Number.isFinite(v) && v >= -1 && v <= 1));
  assert.ok(slower.every(v => Number.isFinite(v) && v >= -1 && v <= 1));
});

test('videoMotionGraphics 与后端跨行业动效积木自动选配及清洗正常', async () => {
  const mg = await import('../frontend/src/utils/videoMotionGraphics.js');
  assert.equal(mg.MOTION_TYPES.length, 7);
  assert.equal(mg.TRANSITION_TYPES.length, 4);
  assert.equal(mg.CURVE_PRESETS.length, 4);

  for (const mt of mg.MOTION_TYPES) {
    const def = mg.createDefaultMotion(mt.id, { badge: '要点', visualText: '效率翻3倍', narration: '第一步拆解目标，第二步执行。' });
    assert.equal(def.type, mt.id);
    const cleaned = normalizeMotion(def);
    assert.equal(cleaned.type, mt.id);
  }

  // 非法输入自动兜底为 none 或 fallback
  assert.equal(normalizeMotion({ type: 'hack_script', evil: true }).type, 'none');

  // 跨行业智能匹配：数学题 + 职场效率文均能按语义匹配不同动效
  const mathScenes = buildLocalStoryboard({
    title: '考研积分 | sin x 定积分面积',
    body: '【原题】求 ∫₀^π sin x dx\n\n【注意】不要在负负得正时漏掉括号，先写括号再代值。\n\n【最终答案】2',
  });
  assert.equal(mathScenes[0].motion.type, 'highlight');
  assert.equal(mathScenes[1].motion.type, 'curve');
  assert.equal(mathScenes[2].motion.type, 'compare');
  assert.equal(mathScenes[3].motion.type, 'stat');

  const workMotion = inferMotionForScene({
    badge: '效率提升',
    visualText: '周报耗时下降 75%',
    rawText: '用结构化模板后周报耗时下降 75%',
    index: 2,
  });
  assert.equal(workMotion.type, 'stat');
  assert.equal(workMotion.value, '75%');
});
