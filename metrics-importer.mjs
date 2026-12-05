import { extname, basename } from 'node:path';
import { InputError } from './domain.mjs';
import { readZipEntries, decodeXmlEntities, MAX_IMPORT_BYTES } from './document-importer.mjs';

const MAX_ROWS = 1000;
const MAX_RAW_TEXT_BYTES = 512 * 1024;

const HEADER_ALIASES = new Map([
  ['笔记标题', 'title'],
  ['笔记名称', 'title'],
  ['标题', 'title'],
  ['内容标题', 'title'],
  ['笔记基础信息', 'title'],
  ['笔记信息', 'title'],
  ['内容', 'title'],
  ['title', 'title'],

  ['首次发布时间', 'publishedAt'],
  ['发布时间', 'publishedAt'],
  ['publishtime', 'publishedAt'],
  ['publishedat', 'publishedAt'],

  ['体裁', 'noteFormat'],
  ['笔记体裁', 'noteFormat'],
  ['笔记类型', 'noteFormat'],
  ['类型', 'noteFormat'],

  ['曝光', 'impressions'],
  ['曝光量', 'impressions'],
  ['曝光数', 'impressions'],
  ['impressions', 'impressions'],

  ['观看量', 'views'],
  ['观看', 'views'],
  ['观看数', 'views'],
  ['浏览量', 'views'],
  ['浏览', 'views'],
  ['阅读量', 'views'],
  ['播放量', 'views'],
  ['views', 'views'],

  ['封面点击率', 'coverCtr'],
  ['点击率', 'coverCtr'],
  ['ctr', 'coverCtr'],
  ['coverctr', 'coverCtr'],

  ['点赞', 'likes'],
  ['点赞数', 'likes'],
  ['点赞量', 'likes'],
  ['likes', 'likes'],

  ['评论', 'comments'],
  ['评论数', 'comments'],
  ['评论量', 'comments'],
  ['comments', 'comments'],

  ['收藏', 'saves'],
  ['收藏数', 'saves'],
  ['收藏量', 'saves'],
  ['saves', 'saves'],

  ['涨粉', 'newFollowers'],
  ['涨粉数', 'newFollowers'],
  ['新增粉丝', 'newFollowers'],
  ['直接涨粉', 'newFollowers'],
  ['newfollowers', 'newFollowers'],

  ['分享', 'shares'],
  ['分享数', 'shares'],
  ['分享量', 'shares'],
  ['转发', 'shares'],
  ['转发数', 'shares'],
  ['shares', 'shares'],

  ['人均观看时长', 'avgWatchSeconds'],
  ['平均观看时长', 'avgWatchSeconds'],
  ['观看时长', 'avgWatchSeconds'],
  ['avgwatchseconds', 'avgWatchSeconds'],

  ['弹幕', 'danmaku'],
  ['弹幕数', 'danmaku'],
  ['弹幕量', 'danmaku'],
  ['danmaku', 'danmaku'],
]);

function decodeCsvBytes(buffer) {
  if (buffer.includes(0)) {
    throw new InputError('表格包含二进制空字符，无法按 CSV 读取（如果是 Excel 文件，请确保扩展名为 .xlsx）。');
  }
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    try {
      text = new TextDecoder('gb18030', { fatal: true }).decode(buffer);
    } catch {
      text = buffer.toString('utf8');
    }
  }
  return text.replace(/^\uFEFF/, '');
}

function parseDelimitedText(text, delimiter) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && field.length === 0) {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      row.push(field.trim());
      if (row.some(c => c !== '')) rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some(c => c !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  row.push(field.trim());
  if (row.some(c => c !== '')) rows.push(row);
  return rows;
}

function preprocessPastedWebTable(rawText) {
  const clean = rawText.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = clean.split('\n');
  const firstNonEmpty = lines.find(l => l.trim()) || '';
  const hasTabs = firstNonEmpty.includes('\t') || lines.some(l => (l.match(/\t/g) || []).length >= 3);
  if (!hasTabs) {
    return parseDelimitedText(clean, ',');
  }
  // 网页直接复制小红书表格时，“笔记标题”与下一行的“发布于YYYY-MM-DD HH:mm\t...”会被 \n 拆成两行，先按 \t 切分再合并。
  const rawRows = parseDelimitedText(clean, '\t');
  const mergedRows = [];
  for (const row of rawRows) {
    if (
      row.length >= 2
      && /^\s*发布于\s*\d{4}/.test(row[0])
      && mergedRows.length > 0
      && mergedRows.at(-1).length === 1
    ) {
      const prevTitleRow = mergedRows.pop();
      const combined = [...row];
      combined[0] = `${prevTitleRow[0]}\n${row[0]}`;
      mergedRows.push(combined);
    } else if (
      row.length === 1
      && /^\s*发布于\s*\d{4}/.test(row[0])
      && mergedRows.length > 0
    ) {
      const prevRow = mergedRows.at(-1);
      prevRow[0] = `${prevRow[0]}\n${row[0]}`;
    } else {
      mergedRows.push(row);
    }
  }
  return mergedRows;
}

function columnLettersToIndex(letters) {
  let idx = 0;
  for (const ch of letters.toUpperCase()) {
    const code = ch.charCodeAt(0) - 64;
    if (code < 1 || code > 26) return -1;
    idx = idx * 26 + code;
  }
  return idx - 1;
}

function parseSharedStrings(xml) {
  if (!xml) return [];
  const strings = [];
  const siMatches = xml.matchAll(/<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/gi);
  for (const m of siMatches) {
    const inner = m[1];
    const parts = [];
    for (const tMatch of inner.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gi)) {
      parts.push(decodeXmlEntities(tMatch[1]));
    }
    strings.push(parts.join(''));
  }
  return strings;
}

function resolveFirstSheetPath(contents) {
  const wbXml = contents.get('xl/workbook.xml');
  const relsXml = contents.get('xl/_rels/workbook.xml.rels');
  if (wbXml && relsXml) {
    const firstSheetMatch = wbXml.match(/<sheet\b[^>]*\br:id="([^"]+)"/i);
    if (firstSheetMatch) {
      const rId = firstSheetMatch[1];
      const relMatches = relsXml.matchAll(/<Relationship\b[^>]*>/gi);
      for (const rel of relMatches) {
        const tag = rel[0];
        const idMatch = tag.match(/\bId="([^"]+)"/i);
        const targetMatch = tag.match(/\bTarget="([^"]+)"/i);
        if (idMatch?.[1] === rId && targetMatch?.[1]) {
          const cleanTarget = targetMatch[1].replace(/^\/+/, '');
          const normalized = cleanTarget.startsWith('xl/') ? cleanTarget : `xl/${cleanTarget}`;
          if (contents.has(normalized)) return normalized;
        }
      }
    }
  }
  if (contents.has('xl/worksheets/sheet1.xml')) return 'xl/worksheets/sheet1.xml';
  const sheets = [...contents.keys()]
    .filter(k => /^xl\/worksheets\/sheet[^/]+\.xml$/i.test(k))
    .sort();
  return sheets[0] || null;
}

function excelSerialToIso(serial) {
  if (!Number.isFinite(serial) || serial < 25569 || serial > 80000) return null;
  // Excel 序列号默认代表当地墙钟时间（中国用户为东八区），扣除 8 小时还原准确 UTC 时间戳。
  const utcWallMs = Math.round((serial - 25569) * 86400_000);
  const adjusted = new Date(utcWallMs - 8 * 3600_000);
  return Number.isFinite(adjusted.getTime()) ? adjusted.toISOString() : null;
}

function parseWorksheetRows(sheetXml, sharedStrings) {
  const rows = [];
  const rowMatches = sheetXml.matchAll(/<row(?:\s[^>]*)?>([\s\S]*?)<\/row>/gi);
  for (const rm of rowMatches) {
    const cells = [];
    let fallbackCol = 0;
    const cellMatches = rm[1].matchAll(/<c\b([^>]*)(?:\/>|>([\s\S]*?)<\/c>)/gi);
    for (const cm of cellMatches) {
      const attrs = cm[1] || '';
      const body = cm[2] || '';
      const refMatch = attrs.match(/\br="([A-Z]+)\d+"/i);
      const colIdx = refMatch ? columnLettersToIndex(refMatch[1]) : fallbackCol;
      fallbackCol = Math.max(fallbackCol + 1, colIdx + 1);
      if (colIdx < 0 || colIdx > 128) continue;

      const typeMatch = attrs.match(/\bt="([^"]+)"/i);
      const cellType = typeMatch ? typeMatch[1] : '';
      let value = '';

      if (cellType === 'inlineStr') {
        const parts = [];
        for (const tMatch of body.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gi)) {
          parts.push(decodeXmlEntities(tMatch[1]));
        }
        value = parts.join('');
      } else {
        const vMatch = body.match(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/i);
        if (vMatch) {
          const rawVal = decodeXmlEntities(vMatch[1]).trim();
          if (cellType === 's') {
            value = sharedStrings[Number(rawVal)] ?? '';
          } else {
            value = rawVal;
          }
        }
      }
      cells[colIdx] = String(value ?? '').trim();
    }
    const normalizedRow = Array.from({ length: cells.length }, (_, idx) => cells[idx] ?? '');
    if (normalizedRow.some(v => v !== '')) rows.push(normalizedRow);
  }
  return rows;
}

function parseXlsxBuffer(buffer) {
  const { contents, hasEncryptedPackage } = readZipEntries(
    buffer,
    name => /^xl\//i.test(name),
    { formatLabel: '.xlsx' },
  );
  const sheetPath = resolveFirstSheetPath(contents);
  if (!sheetPath) {
    throw new InputError(hasEncryptedPackage
      ? '该 .xlsx 文件已加密保护，请先取消密码保护后再导入。'
      : '未能从 .xlsx 中读取到有效工作表数据。');
  }
  const sharedStrings = parseSharedStrings(contents.get('xl/sharedStrings.xml'));
  return parseWorksheetRows(contents.get(sheetPath), sharedStrings);
}

function normalizeHeaderCell(cell) {
  return String(cell || '')
    .replace(/\uFEFF/g, '')
    .replace(/\s+/g, '')
    .replace(/[？?()（）]/g, '')
    .toLowerCase();
}

function locateHeaderMapping(rows) {
  const scanLimit = Math.min(rows.length, 15);
  for (let rowIdx = 0; rowIdx < scanLimit; rowIdx += 1) {
    const row = rows[rowIdx];
    const colMap = {};
    let metricCols = 0;
    for (let colIdx = 0; colIdx < row.length; colIdx += 1) {
      const normalized = normalizeHeaderCell(row[colIdx]);
      const field = HEADER_ALIASES.get(normalized);
      if (field && colMap[field] === undefined) {
        colMap[field] = colIdx;
        if (!['title', 'publishedAt', 'noteFormat'].includes(field)) {
          metricCols += 1;
        }
      }
    }
    if (colMap.title !== undefined && metricCols >= 2) {
      return { headerRowIndex: rowIdx, colMap };
    }
  }
  throw new InputError('未能识别小红书导出表头，请确认文件或粘贴内容包含「笔记标题」及至少两项指标列（如观看量、点赞、收藏）。');
}

function isEmptyPlaceholder(raw) {
  const s = String(raw ?? '').trim();
  return !s || s === '-' || s === '--' || s === '—' || s === '/';
}

function parseMetricInt(raw) {
  if (isEmptyPlaceholder(raw)) return null;
  let clean = String(raw).trim().replace(/,/g, '');
  const wanMatch = clean.match(/^(\d+(?:\.\d+)?)\s*[w万]$/i);
  if (wanMatch) {
    const val = Math.round(Number(wanMatch[1]) * 10000);
    return Number.isSafeInteger(val) && val <= 1_000_000_000 ? val : null;
  }
  const num = Number(clean);
  if (!Number.isFinite(num) || num < 0) return null;
  const rounded = Math.round(num);
  return Number.isSafeInteger(rounded) && rounded <= 1_000_000_000 ? rounded : null;
}

function parseCtr(raw) {
  if (isEmptyPlaceholder(raw)) return null;
  const clean = String(raw).trim().replace(/,/g, '');
  let ratio;
  if (clean.endsWith('%')) {
    ratio = Number(clean.slice(0, -1).trim()) / 100;
  } else {
    const num = Number(clean);
    if (!Number.isFinite(num)) return null;
    ratio = num > 1 && num <= 100 ? num / 100 : num;
  }
  if (!Number.isFinite(ratio) || ratio < 0 || ratio > 1) return null;
  return Math.round(ratio * 1_000_000) / 1_000_000;
}

function parseDurationSeconds(raw) {
  if (isEmptyPlaceholder(raw)) return null;
  const clean = String(raw).trim().replace(/,/g, '');
  const cnMatch = clean.match(/^(?:(\d+)分)?\s*(\d+(?:\.\d+)?)\s*[s秒]?$/i);
  if (cnMatch) {
    const mins = cnMatch[1] ? Number(cnMatch[1]) : 0;
    const secs = Number(cnMatch[2]);
    const total = Math.round(mins * 60 + secs);
    return Number.isSafeInteger(total) && total >= 0 && total <= 86400 ? total : null;
  }
  const colonMatch = clean.match(/^(\d+):(\d{1,2})$/);
  if (colonMatch) {
    const total = Number(colonMatch[1]) * 60 + Number(colonMatch[2]);
    return Number.isSafeInteger(total) && total >= 0 && total <= 86400 ? total : null;
  }
  return parseMetricInt(clean);
}

export function parsePublishedTimestamp(raw) {
  const clean = String(raw ?? '').trim();
  if (!clean) return null;
  if (/^\d{5}(?:\.\d+)?$/.test(clean)) {
    return excelSerialToIso(Number(clean));
  }
  const zh = clean.match(/(\d{4})年(\d{1,2})月(\d{1,2})日(?:\s*(\d{1,2})时(\d{1,2})分(?:(\d{1,2})秒)?)?/);
  if (zh) {
    const y = zh[1];
    const m = zh[2].padStart(2, '0');
    const d = zh[3].padStart(2, '0');
    const hh = (zh[4] || '00').padStart(2, '0');
    const mm = (zh[5] || '00').padStart(2, '0');
    const ss = (zh[6] || '00').padStart(2, '0');
    const ts = Date.parse(`${y}-${m}-${d}T${hh}:${mm}:${ss}+08:00`);
    return Number.isFinite(ts) ? new Date(ts).toISOString() : null;
  }
  const isoLike = clean.replace(/^发布于\s*/, '').match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/);
  if (isoLike) {
    const y = isoLike[1];
    const m = isoLike[2].padStart(2, '0');
    const d = isoLike[3].padStart(2, '0');
    const hh = (isoLike[4] || '00').padStart(2, '0');
    const mm = (isoLike[5] || '00').padStart(2, '0');
    const ss = (isoLike[6] || '00').padStart(2, '0');
    const ts = Date.parse(`${y}-${m}-${d}T${hh}:${mm}:${ss}+08:00`);
    return Number.isFinite(ts) ? new Date(ts).toISOString() : null;
  }
  const parsed = Date.parse(clean);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

export function normalizeTitleForMatch(rawTitle) {
  return String(rawTitle || '')
    .replace(/[\uFF01-\uFF5E]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    .replace(/[｜丨]/g, '|')
    .replace(/[“”‘’"'`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function titleBigramSimilarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const compactA = a.replace(/[\s|:#·\-—()（）[\]【】]/g, '');
  const compactB = b.replace(/[\s|:#·\-—()（）[\]【】]/g, '');
  if (!compactA || !compactB) return 0;
  if (compactA === compactB) return 0.98;
  if (compactA.length < 2 || compactB.length < 2) return 0;

  const shorter = compactA.length <= compactB.length ? compactA : compactB;
  const longer = compactA.length <= compactB.length ? compactB : compactA;
  if (shorter.length >= 5 && longer.includes(shorter)) {
    return Math.min(0.94, 0.78 + (shorter.length / longer.length) * 0.16);
  }

  const mapA = new Map();
  for (let i = 0; i < compactA.length - 1; i += 1) {
    const bg = compactA.slice(i, i + 2);
    mapA.set(bg, (mapA.get(bg) || 0) + 1);
  }
  let overlap = 0;
  for (let i = 0; i < compactB.length - 1; i += 1) {
    const bg = compactB.slice(i, i + 2);
    const cnt = mapA.get(bg) || 0;
    if (cnt > 0) {
      overlap += 1;
      mapA.set(bg, cnt - 1);
    }
  }
  return (2 * overlap) / (compactA.length - 1 + (compactB.length - 1));
}

function splitTitleCell(rawTitleCell) {
  const lines = String(rawTitleCell || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean);
  let title = lines[0] || '';
  let extractedPublishedAt = null;
  for (const extra of lines.slice(1)) {
    if (/^发布于\s*\d{4}/.test(extra) && !extractedPublishedAt) {
      extractedPublishedAt = parsePublishedTimestamp(extra);
    }
  }
  title = title.replace(/\0/g, '').trim().slice(0, 200);
  return { title, extractedPublishedAt };
}

function parseStructuredMetricRows(rows) {
  const { headerRowIndex, colMap } = locateHeaderMapping(rows);
  const parsed = [];

  for (let i = headerRowIndex + 1; i < rows.length; i += 1) {
    if (parsed.length >= MAX_ROWS) break;
    const row = rows[i];
    const rawTitleCell = row[colMap.title] ?? '';
    const { title, extractedPublishedAt } = splitTitleCell(rawTitleCell);
    if (!title) continue;

    const getCell = field => (colMap[field] !== undefined ? row[colMap[field]] : undefined);
    const publishedAt = (colMap.publishedAt !== undefined ? parsePublishedTimestamp(getCell('publishedAt')) : null) || extractedPublishedAt;
    const rawFormat = colMap.noteFormat !== undefined ? String(getCell('noteFormat') || '').trim().slice(0, 30) : '';

    const views = parseMetricInt(getCell('views')) ?? 0;
    const likes = parseMetricInt(getCell('likes')) ?? 0;
    const comments = parseMetricInt(getCell('comments')) ?? 0;
    const saves = parseMetricInt(getCell('saves')) ?? 0;
    const impressions = colMap.impressions !== undefined ? parseMetricInt(getCell('impressions')) : null;
    const coverCtr = colMap.coverCtr !== undefined ? parseCtr(getCell('coverCtr')) : null;
    const newFollowers = colMap.newFollowers !== undefined ? parseMetricInt(getCell('newFollowers')) : null;
    const shares = colMap.shares !== undefined ? parseMetricInt(getCell('shares')) : null;
    const avgWatchSeconds = colMap.avgWatchSeconds !== undefined ? parseDurationSeconds(getCell('avgWatchSeconds')) : null;
    const danmaku = colMap.danmaku !== undefined ? parseMetricInt(getCell('danmaku')) : null;

    parsed.push({
      rowIndex: i + 1,
      title,
      publishedAt,
      noteFormat: rawFormat || '',
      views,
      likes,
      comments,
      saves,
      impressions,
      coverCtr,
      newFollowers,
      shares,
      avgWatchSeconds,
      danmaku,
    });
  }

  if (!parsed.length) {
    throw new InputError('表格里未读取到任何有效笔记数据行。');
  }
  return parsed;
}

export function extractMetricsFromInput({ fileName = '', base64 = '', rawText = '' } = {}) {
  let rawRows;
  let sourceKind = 'table_paste';

  if (typeof rawText === 'string' && rawText.trim()) {
    if (Buffer.byteLength(rawText, 'utf8') > MAX_RAW_TEXT_BYTES || rawText.includes('\0')) {
      throw new InputError('粘贴的表格文本过长或包含非法字符。');
    }
    rawRows = preprocessPastedWebTable(rawText);
    sourceKind = 'table_paste';
  } else {
    if (typeof fileName !== 'string' || !fileName.trim() || fileName.length > 255 || fileName.includes('\0')) {
      throw new InputError('文件名无效，或请粘贴表格内容。');
    }
    if (typeof base64 !== 'string' || !base64.trim()) {
      throw new InputError('文件内容为空。');
    }
    if (base64.length > Math.ceil(MAX_IMPORT_BYTES * 1.4)) {
      throw new InputError('文件体积超过 2 MB 上限。', 413);
    }
    const safeName = basename(fileName.trim());
    const ext = extname(safeName).toLowerCase();
    if (!['.xlsx', '.csv', '.txt', '.tsv'].includes(ext)) {
      throw new InputError('仅支持导入 .xlsx、.csv（或 .tsv/.txt）导出表格文件。');
    }
    const buffer = Buffer.from(base64.replace(/\s+/g, ''), 'base64');
    if (!buffer.length) throw new InputError('读取到的文件内容为空。');
    if (buffer.length > MAX_IMPORT_BYTES) {
      throw new InputError('文件体积超过 2 MB 上限。', 413);
    }
    if (ext === '.xlsx') {
      rawRows = parseXlsxBuffer(buffer);
    } else {
      const text = decodeCsvBytes(buffer);
      rawRows = ext === '.tsv' ? preprocessPastedWebTable(text) : parseDelimitedText(text, ',');
    }
    sourceKind = 'xiaohongshu_export';
  }

  return {
    sourceKind,
    rows: parseStructuredMetricRows(rawRows),
  };
}

const STATUS_MATCH_PRIORITY = {
  published: 5,
  approved: 4,
  reviewed: 3,
  draft: 2,
  idea: 1,
};

export function matchImportedMetricRows(parsedRows, items = []) {
  const candidates = items
    .filter(item => !item.archived)
    .map(item => ({
      id: item.id,
      title: item.title,
      publishedTitle: item.publishedTitle || '',
      status: item.status,
      externalRecord: Boolean(item.externalRecord),
      norm: normalizeTitleForMatch(item.title),
      pubNorm: item.publishedTitle ? normalizeTitleForMatch(item.publishedTitle) : '',
      priority: STATUS_MATCH_PRIORITY[item.status] || 0,
    }));

  // 计算所有达标 (rowIdx, itemIdx) 候选对，按分数从高到低执行 1 对 1 贪心分配，避免同一工作台条目被两行同时自动占用
  const candidatePairs = [];
  for (let rowIdx = 0; rowIdx < parsedRows.length; rowIdx += 1) {
    const rowNorm = normalizeTitleForMatch(parsedRows[rowIdx].title);
    for (const item of candidates) {
      const titleScore = titleBigramSimilarity(rowNorm, item.norm);
      const aliasScore = item.pubNorm ? titleBigramSimilarity(rowNorm, item.pubNorm) : 0;
      const score = Math.max(aliasScore, titleScore);
      if (score >= 0.72) {
        candidatePairs.push({
          rowIdx,
          item,
          score,
          viaAlias: aliasScore > titleScore,
        });
      }
    }
  }
  candidatePairs.sort((a, b) => (
    (Math.abs(b.score - a.score) > 0.001 ? b.score - a.score : 0)
    || (b.item.priority - a.item.priority)
    || ((b.viaAlias ? 1 : 0) - (a.viaAlias ? 1 : 0))
  ));

  const assignedByRow = new Map();
  const claimedItems = new Set();
  for (const pair of candidatePairs) {
    if (assignedByRow.has(pair.rowIdx) || claimedItems.has(pair.item.id)) continue;
    assignedByRow.set(pair.rowIdx, pair);
    claimedItems.add(pair.item.id);
  }

  const previewRows = [];
  let matchedCount = 0;
  let unmatchedCount = 0;

  for (let rowIdx = 0; rowIdx < parsedRows.length; rowIdx += 1) {
    const row = parsedRows[rowIdx];
    const hit = assignedByRow.get(rowIdx);
    if (hit) {
      matchedCount += 1;
      previewRows.push({
        ...row,
        matchType: hit.score >= 0.98 ? 'exact' : 'fuzzy',
        matchedVia: hit.viaAlias ? 'publishedTitle' : 'title',
        similarity: Math.round(hit.score * 100),
        matchedItemId: hit.item.id,
        matchedItemTitle: hit.item.title,
        matchedItemPublishedTitle: hit.item.publishedTitle || '',
        matchedItemStatus: hit.item.status,
      });
    } else {
      unmatchedCount += 1;
      previewRows.push({
        ...row,
        matchType: 'unmatched',
        matchedVia: '',
        similarity: 0,
        matchedItemId: null,
        matchedItemTitle: '',
        matchedItemPublishedTitle: '',
        matchedItemStatus: '',
      });
    }
  }

  return {
    rows: previewRows,
    matchedCount,
    unmatchedCount,
  };
}
