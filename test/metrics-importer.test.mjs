import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import {
  extractMetricsFromInput,
  matchImportedMetricRows,
  normalizeTitleForMatch,
  parsePublishedTimestamp,
} from '../metrics-importer.mjs';

const REAL_XHS_EXPORT_CSV = [
  '最多导出排序后前1000条笔记,最多导出排序后前1000条笔记,最多导出排序后前1000条笔记,最多导出排序后前1000条笔记,最多导出排序后前1000条笔记,最多导出排序后前1000条笔记,最多导出排序后前1000条笔记,最多导出排序后前1000条笔记,最多导出排序后前1000条笔记,最多导出排序后前1000条笔记,最多导出排序后前1000条笔记,最多导出排序后前1000条笔记,最多导出排序后前1000条笔记',
  '笔记标题,首次发布时间,体裁,曝光,观看量,封面点击率,点赞,评论,收藏,涨粉,分享,人均观看时长,弹幕',
  '专升本  |  每日一积03,2026年12月05日18时00分00秒,图文,0,90,0,1,1,1,0,0,0,0',
  '每日一积03,2026年12月04日20时00分33秒,图文,622,161,0.154,5,3,4,1,0,16,0',
  '专升本积分02,2026年12月04日18时00分54秒,图文,1308,318,0.199,10,6,4,0,0,11,0',
  '每日一积02,2026年12月03日20时01分00秒,图文,669,114,0.145,5,2,3,0,1,30,0',
  '专升本积分01,2026年12月03日18时00分38秒,图文,1129,251,0.208,6,4,5,0,0,16,0',
  '考研积分 #02｜分部积分巧选原函数,2026年12月02日13时58分33秒,图文,214,18,0.075,1,0,0,0,0,6,0',
  '每日一积01,2026年12月01日15时27分11秒,图文,246,46,0.167,1,0,0,0,0,21,0',
].join('\n');

function buildZip(entries) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const rawBuf = Buffer.from(entry.data, 'utf8');
    const compressed = deflateRawSync(rawBuf);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(rawBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);

    const cd = Buffer.alloc(46 + nameBuf.length);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0, 8);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt32LE(compressed.length, 20);
    cd.writeUInt32LE(rawBuf.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    nameBuf.copy(cd, 46);

    localParts.push(local, compressed);
    cdParts.push(cd);
    offset += local.length + compressed.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

test('解析真实小红书导出 CSV 样本：跳过横幅行、解析中文时间与全漏斗指标', () => {
  const b64 = Buffer.from(`\uFEFF${REAL_XHS_EXPORT_CSV}`, 'utf8').toString('base64');
  const parsed = extractMetricsFromInput({ fileName: '内容分析_2026-12-05.csv', base64: b64 });
  assert.equal(parsed.sourceKind, 'xiaohongshu_export');
  assert.equal(parsed.rows.length, 7);

  const first = parsed.rows[0];
  assert.equal(first.title, '专升本  |  每日一积03');
  assert.equal(first.publishedAt, '2026-12-05T10:00:00.000Z');
  assert.equal(first.noteFormat, '图文');
  assert.equal(first.impressions, 0);
  assert.equal(first.views, 90);
  assert.equal(first.coverCtr, 0);

  const third = parsed.rows[2];
  assert.equal(third.title, '专升本积分02');
  assert.equal(third.impressions, 1308);
  assert.equal(third.views, 318);
  assert.equal(third.coverCtr, 0.199);
  assert.equal(third.likes, 10);
  assert.equal(third.comments, 6);
  assert.equal(third.saves, 4);
  assert.equal(third.avgWatchSeconds, 11);

  const fourth = parsed.rows[3];
  assert.equal(fourth.shares, 1);
  assert.equal(fourth.avgWatchSeconds, 30);
});

test('解析零依赖 .xlsx 压缩包（含合并首行、sharedStrings 与空白稀疏单元格）', () => {
  const xlsx = buildZip([
    {
      name: 'xl/workbook.xml',
      data: '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>',
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    },
    {
      name: 'xl/sharedStrings.xml',
      data: '<sst><si><t>最多导出排序后前1000条笔记</t></si><si><t>笔记标题</t></si><si><t>首次发布时间</t></si><si><t>曝光</t></si><si><t>观看量</t></si><si><t>封面点击率</t></si><si><t>点赞</t></si><si><t>评论</t></si><si><t>收藏</t></si><si><t>每日一积03</t></si><si><t>2026年12月04日20时00分33秒</t></si></sst>',
    },
    {
      name: 'xl/worksheets/sheet1.xml',
      data: `<worksheet><sheetData>
        <row r="1"><c r="A1" t="s"><v>0</v></c></row>
        <row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2" t="s"><v>2</v></c><c r="C2" t="s"><v>3</v></c><c r="D2" t="s"><v>4</v></c><c r="E2" t="s"><v>5</v></c><c r="F2" t="s"><v>6</v></c><c r="G2" t="s"><v>7</v></c><c r="H2" t="s"><v>8</v></c></row>
        <row r="3"><c r="A3" t="s"><v>9</v></c><c r="B3" t="s"><v>10</v></c><c r="D3"><v>161</v></c><c r="E3"><v>0.154</v></c><c r="F3"><v>5</v></c><c r="G3"><v>3</v></c><c r="H3"><v>4</v></c></row>
      </sheetData></worksheet>`,
    },
  ]);

  const parsed = extractMetricsFromInput({ fileName: 'export.xlsx', base64: xlsx.toString('base64') });
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0].title, '每日一积03');
  assert.equal(parsed.rows[0].impressions, null, '稀疏未填的 C3 曝光单元格不得导致后续列错位');
  assert.equal(parsed.rows[0].views, 161);
  assert.equal(parsed.rows[0].coverCtr, 0.154);
  assert.equal(parsed.rows[0].likes, 5);
  assert.equal(parsed.rows[0].saves, 4);
});

test('解析网页直接复制粘贴表格文本（含“发布于”、百分比、秒数与“-”占位符）', () => {
  const pasted = [
    '笔记基础信息\t曝光\t观看\t封面点击率\t点赞\t评论\t收藏\t涨粉\t分享\t人均观看时长\t弹幕',
    '专升本｜每日一积03',
    '发布于2026-12-05 18:00\t-\t70\t-\t1\t1\t1\t-\t0\t-\t-',
    '每日一积03',
    '发布于2026-12-04 20:00\t622\t161\t15.40%\t5\t3\t4\t1\t0\t16s\t0',
  ].join('\n');

  const parsed = extractMetricsFromInput({ rawText: pasted });
  assert.equal(parsed.sourceKind, 'table_paste');
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.rows[0].title, '专升本｜每日一积03');
  assert.equal(parsed.rows[0].impressions, null);
  assert.equal(parsed.rows[0].coverCtr, null);
  assert.equal(parsed.rows[0].views, 70);
  assert.equal(parsed.rows[1].coverCtr, 0.154);
  assert.equal(parsed.rows[1].avgWatchSeconds, 16);
  assert.equal(parsed.rows[1].newFollowers, 1);
});

test('标题标准化与模糊匹配：全半角与多余空格精准匹配，外部未命中行保持 unmatched', () => {
  assert.equal(normalizeTitleForMatch('专升本  |  每日一积03'), '专升本 | 每日一积03');
  assert.equal(normalizeTitleForMatch('专升本｜每日一积03'), '专升本|每日一积03');
  assert.ok(parsePublishedTimestamp('2026年12月05日18时00分00秒'));

  const parsed = extractMetricsFromInput({ rawText: REAL_XHS_EXPORT_CSV });
  const matched = matchImportedMetricRows(parsed.rows, [
    { id: 'item-1', title: '专升本｜每日一积03', status: 'published', archived: false },
    { id: 'item-2', title: '专升本积分 02（高数练习）', status: 'approved', archived: false },
    { id: 'item-archived', title: '每日一积01', status: 'draft', archived: true },
  ]);

  assert.equal(matched.rows[0].matchedItemId, 'item-1');
  assert.equal(matched.rows[0].matchType, 'exact');
  assert.equal(matched.rows[2].matchedItemId, 'item-2');
  assert.equal(matched.rows[2].matchType, 'fuzzy');
  assert.equal(matched.rows[6].matchedItemId, null, '已归档任务不参与匹配');
  assert.equal(matched.rows[6].matchType, 'unmatched');
});

test('发布标题别名匹配：创作原标题不同但 publishedTitle 一致时精准命中，且同批 1 对 1 分配不冲突', () => {
  const parsed = extractMetricsFromInput({ rawText: REAL_XHS_EXPORT_CSV });
  const matched = matchImportedMetricRows(parsed.rows, [
    {
      id: 'item-alias',
      title: 'AI 生成的原始标题：定积分换元详解',
      publishedTitle: '专升本 | 每日一积03',
      status: 'published',
      archived: false,
    },
  ]);

  assert.equal(matched.rows[0].matchedItemId, 'item-alias');
  assert.equal(matched.rows[0].matchType, 'exact');
  assert.equal(matched.rows[0].matchedVia, 'publishedTitle');
  assert.equal(matched.rows[1].matchedItemId, null, '已被高分精确认领的条目不能被含子串的另一行重复占用');
  assert.equal(matched.rows[1].matchType, 'unmatched');
});

test('异常表格拒绝：缺少表头或不支持后缀报错清晰', () => {
  assert.throws(
    () => extractMetricsFromInput({ rawText: '随便两行\n毫无意义的文本' }),
    /未能识别小红书导出表头/,
  );
  assert.throws(
    () => extractMetricsFromInput({ fileName: 'report.pdf', base64: Buffer.from('abc').toString('base64') }),
    /仅支持导入/,
  );
});
