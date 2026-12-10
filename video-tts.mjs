// 开源免费中文神经语音合成（基于 MIT 协议 msedge-tts）与零费用本地分镜拆解器
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { InputError } from './domain.mjs';

export const VOICE_PRESETS = Object.freeze([
  { id: 'zh-CN-XiaoxiaoNeural', label: '晓晓 · 自然女声', labelEn: 'Xiaoxiao (ZH Female)', lang: 'zh-CN' },
  { id: 'zh-CN-YunxiNeural', label: '云希 · 阳光男声', labelEn: 'Yunxi (ZH Male)', lang: 'zh-CN' },
  { id: 'zh-CN-XiaoyiNeural', label: '晓伊 · 温柔女声', labelEn: 'Xiaoyi (ZH Warm)', lang: 'zh-CN' },
  { id: 'zh-CN-YunjianNeural', label: '云健 · 稳重男声', labelEn: 'Yunjian (ZH Steady)', lang: 'zh-CN' },
  { id: 'zh-CN-YunyangNeural', label: '云扬 · 播音男声', labelEn: 'Yunyang (ZH News)', lang: 'zh-CN' },
  { id: 'en-US-AvaNeural', label: 'Ava · English', labelEn: 'Ava (EN Female)', lang: 'en-US' },
]);

const VALID_VOICE_IDS = new Set(VOICE_PRESETS.map(v => v.id));

// 将常见数学符号、公式与书面方括号转为自然中文口语读法，避免 TTS 朗读磕巴或跳字
export function normalizeSpeechText(raw) {
  let s = String(raw || '').replace(/\r\n?/g, '\n');
  // 去掉纯 LaTeX 外层美元符并把常见 LaTeX 表达转口语
  s = s.replace(/```[\s\S]*?```/g, ' ');
  s = s.replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, '$2 分之 $1');
  s = s.replace(/\\int_\{?([^{}\s^]+)\}?\^\{?([^{}\s]+)\}?/g, '从 $1 到 $2 的定积分 ');
  s = s.replace(/\\int/g, '积分 ');
  s = s.replace(/\\mathrm\{d\}/g, 'd ');
  s = s.replace(/\\pi/g, '派');
  s = s.replace(/\\infty/g, '无穷大');
  s = s.replace(/\\sqrt\{([^{}]+)\}/g, '根号下 $1');
  s = s.replace(/\\cdot/g, ' 乘以 ');
  s = s.replace(/\\times/g, ' 乘以 ');
  s = s.replace(/\\sin/g, 'sin ');
  s = s.replace(/\\cos/g, 'cos ');
  s = s.replace(/\\tan/g, 'tan ');
  s = s.replace(/\\ln/g, '自然对数 ');
  s = s.replace(/[$\\{}]/g, ' ');

  // 常见 Unicode 积分、上下标、分数与运算符口语化
  s = s.replace(/∫\s*[₀0]\s*\^\s*π/g, '从 0 到派的定积分 ');
  s = s.replace(/∫\s*[₀0]\s*\^\s*([a-zA-Z0-9]+)/g, '从 0 到 $1 的定积分 ');
  s = s.replace(/∫/g, '积分 ');
  s = s.replace(/π\s*[²2]\s*\/\s*(\d+)/g, '$1 分之派的平方');
  s = s.replace(/π\s*\/\s*(\d+)/g, '$1 分之派');
  s = s.replace(/π/g, '派');
  s = s.replace(/(sin|cos|tan)\s*(?:²|\^2)\s*([a-zA-Z])?/gi, (_m, fn, v) => `${fn} ${v || ''} 的平方`.replace(/\s+/g, ' '));
  s = s.replace(/([a-zA-Z])\s*[·*×]\s*/g, '$1 乘以 ');
  s = s.replace(/([a-zA-Z0-9])\s*(?:²|\^2)/g, '$1 的平方');
  s = s.replace(/([a-zA-Z0-9])\s*(?:³|\^3)/g, '$1 的立方');
  s = s.replace(/\^([a-zA-Z0-9]+)/g, ' 的 $1 次方');
  s = s.replace(/∞/g, '无穷大');
  s = s.replace(/√/g, '根号 ');
  s = s.replace(/≤/g, ' 小于等于 ');
  s = s.replace(/≥/g, ' 大于等于 ');
  s = s.replace(/≠/g, ' 不等于 ');
  s = s.replace(/≈/g, ' 约等于 ');
  s = s.replace(/±/g, ' 正负 ');
  s = s.replace(/\bd([xyzut])\b/g, 'd $1');
  s = s.replace(/\b2I\b/g, '2 倍的 I');

  // 常见书面小节括号转为自然口播过渡
  s = s.replace(/【\s*原题\s*】\s*/g, '先看原题，');
  s = s.replace(/【\s*(?:简单)?思路\s*】\s*/g, '解题思路很简单，');
  s = s.replace(/【\s*(?:最终)?答案\s*】\s*/g, '最终答案就是，');
  s = s.replace(/【([^】]{1,14})】\s*/g, '$1，');

  return s
    .replace(/[#*_`~<>|]/g, ' ')
    .replace(/\[\d+\]/g, '')
    .replace(/([a-zA-Z])\s*\/\s*\(([^)]+)\)/g, '$1 除以 $2')
    .replace(/(\d+)\s*\/\s*(\d+)/g, '$2 分之 $1')
    .replace(/\s+/g, ' ')
    .trim();
}

export function cleanNarrationForSpeech(raw) {
  return normalizeSpeechText(raw);
}

export async function synthesizeSpeech({
  text = '',
  voice = VOICE_PRESETS[0].id,
  rate = 0,
  timeoutMs = 15000,
  ttsFactory = () => new MsEdgeTTS(),
} = {}) {
  if (typeof text !== 'string') throw new InputError('配音文案必须是文字。');
  const cleaned = cleanNarrationForSpeech(text);
  if (!cleaned) throw new InputError('配音文案不能为空。');
  if (Array.from(cleaned).length > 600) throw new InputError('单段配音文案最多 600 字。');
  if (!VALID_VOICE_IDS.has(voice)) throw new InputError('不支持的语音声线。');
  const numericRate = Number.isFinite(Number(rate)) ? Math.round(Number(rate)) : 0;
  if (numericRate < -30 || numericRate > 40) throw new InputError('语速调整须在 -30% 到 +40% 之间。');
  const rateStr = `${numericRate >= 0 ? '+' : ''}${numericRate}%`;

  const tts = ttsFactory();
  let timer = null;
  try {
    await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3, {
      wordBoundaryEnabled: true,
    });
    const { audioStream, metadataStream } = tts.toStream(cleaned, { rate: rateStr });
    const chunks = [];
    const words = [];

    await new Promise((resolveDone, rejectDone) => {
      let settled = false;
      const finish = (err = null) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        if (err) rejectDone(err);
        else resolveDone();
      };
      timer = setTimeout(() => finish(new InputError('免费在线配音服务响应超时，可稍后重试或改用静音/上传本地配音。', 503)), timeoutMs);
      audioStream.on('data', chunk => {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      });
      metadataStream?.on('data', metaChunk => {
        try {
          const parsed = JSON.parse(metaChunk.toString());
          for (const entry of parsed?.Metadata || []) {
            if (entry?.Type === 'WordBoundary' && entry.Data) {
              const offsetMs = Math.max(0, Math.round(Number(entry.Data.Offset || 0) / 10000));
              const durationMs = Math.max(20, Math.round(Number(entry.Data.Duration || 0) / 10000));
              const wordText = String(entry.Data.text?.Text || '').trim();
              if (wordText) words.push({ offsetMs, durationMs, text: wordText });
            }
          }
        } catch {
          // 忽略非 JSON 元数据帧
        }
      });
      audioStream.on('end', () => finish(null));
      audioStream.on('error', err => finish(new InputError(`免费在线配音合成失败：${err?.message || '网络异常'}，可改用静音或上传配音。`, 503)));
    });

    const audioBuffer = Buffer.concat(chunks);
    if (!audioBuffer.length) {
      throw new InputError('配音服务未返回有效音频数据，请稍后重试。', 503);
    }

    // 48kbps MP3 约 6 字节/毫秒，结合最后一个词边界时间取较准确的展示时长
    const lastWordEnd = words.length ? (words.at(-1).offsetMs + words.at(-1).durationMs + 180) : 0;
    const byteEstimatedMs = Math.round(audioBuffer.length / 6);
    const durationMs = Math.max(800, lastWordEnd, byteEstimatedMs);

    return {
      audioBase64: audioBuffer.toString('base64'),
      mimeType: 'audio/mpeg',
      durationMs,
      words,
      voice,
      rate: numericRate,
    };
  } finally {
    if (timer) clearTimeout(timer);
    try { tts.close?.(); } catch { /* 已关闭 */ }
  }
}

function splitSentences(paragraph) {
  return String(paragraph || '')
    .split(/(?<=[。！？!?；;])/)
    .map(s => s.trim())
    .filter(Boolean);
}

function trimPoint(text, maxLen = 28) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  const chars = Array.from(clean);
  if (chars.length <= maxLen) return clean;
  return `${chars.slice(0, maxLen - 1).join('')}…`;
}

export function buildLocalStoryboard({ title = '', body = '' } = {}) {
  const cleanTitle = String(title || '').trim() || '知识要点分享';
  const cleanBody = String(body || '').replace(/\r\n?/g, '\n').trim();
  if (!cleanBody) {
    throw new InputError('当前正文为空，请先写一点正文内容或 AI 起草后再生成分镜。');
  }

  // 过滤纯 LaTeX 源码复制行（如“复制制图源码：$...$”），避免口播念出晦涩源码
  const rawParagraphs = cleanBody
    .split(/\n{2,}/)
    .map(p => p.trim())
    .filter(Boolean)
    .filter(p => !/^复制.*源码[：:]?/.test(p));

  const paragraphs = rawParagraphs.length ? rawParagraphs : [cleanBody];
  const scenes = [];

  // 识别【原题】/【简单思路】/【最终答案】这类结构化小节（画面只放精炼视觉锚点，口播全部转自然人话）
  const bracketed = paragraphs.filter(p => /^【[^】]{1,14}】/.test(p));
  if (bracketed.length >= 2) {
    const firstContent = bracketed[0].replace(/^【[^】]+】\s*/, '').trim();
    scenes.push({
      badge: '开场',
      visualText: trimPoint(cleanTitle.replace(/[｜|]/g, ' '), 24),
      headline: trimPoint(cleanTitle, 20),
      points: [],
      narration: cleanNarrationForSpeech(`今天带你看一道高频题，${cleanTitle.replace(/[｜|]/g, '，')}。`),
    });
    for (const para of paragraphs.slice(0, 6)) {
      const m = para.match(/^【([^】]{1,14})】\s*([\s\S]*)$/);
      const label = m ? m[1].trim() : '要点';
      const rest = (m ? m[2] : para).trim();
      if (!rest) continue;
      const sents = splitSentences(rest);
      const isShortFormula = Array.from(rest).length <= 42;
      scenes.push({
        badge: trimPoint(label, 8),
        visualText: isShortFormula ? rest : trimPoint(sents[0] || label, 28),
        headline: trimPoint(sents[0] || label, 18),
        points: [],
        narration: cleanNarrationForSpeech(`${label}：${rest}`).slice(0, 140),
      });
    }
    if (firstContent && scenes.length === 1) {
      scenes[0].visualText = trimPoint(firstContent, 28);
    }
    return scenes.slice(0, 7);
  }

  // 通用文章：每幕只保留 1 句视觉锚点（可选）+ 自然口播短句，绝不堆项目符号 PPT
  const firstSents = splitSentences(paragraphs[0]);
  scenes.push({
    badge: '开场',
    visualText: trimPoint(cleanTitle, 22),
    headline: trimPoint(cleanTitle, 20),
    points: [],
    narration: cleanNarrationForSpeech(firstSents[0] || cleanTitle).slice(0, 120),
  });

  const bodyBlocks = paragraphs.length > 1 ? paragraphs.slice(1) : firstSents.slice(1);
  const picked = bodyBlocks.slice(0, 5);
  picked.forEach((block, idx) => {
    const sents = splitSentences(block);
    const shortAnchor = trimPoint(sents[0] || block, 22);
    scenes.push({
      badge: idx === picked.length - 1 ? '总结' : `第 ${idx + 1} 步`,
      visualText: shortAnchor,
      headline: shortAnchor,
      points: [],
      narration: cleanNarrationForSpeech(block).slice(0, 140),
    });
  });

  if (scenes.length < 2) {
    scenes.push({
      badge: '总结',
      visualText: '核心回顾',
      headline: '核心回顾',
      points: [],
      narration: cleanNarrationForSpeech(cleanBody).slice(0, 140),
    });
  }

  return scenes.slice(0, 7);
}
