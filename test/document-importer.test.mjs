import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { extractDocumentSource, extractTextFromDocxXml, MAX_IMPORT_BYTES, MAX_SOURCE_CHARS, MAX_XML_BYTES } from '../document-importer.mjs';

function buildZip(entries) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const rawBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf8');
    const method = entry.method ?? 8;
    const compressed = method === 8 ? deflateRawSync(rawBuf) : rawBuf;
    const flags = entry.flags ?? 0;

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(0, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(rawBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    const cd = Buffer.alloc(46 + nameBuf.length);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(flags, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(0, 16);
    cd.writeUInt32LE(compressed.length, 20);
    cd.writeUInt32LE(rawBuf.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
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

test('extractDocumentSource：导入 .txt 与 .md，自动去 BOM、提标题并标记超长而非截断', () => {
  const txt = Buffer.from('\uFEFF第一行内容\r\n第二行内容', 'utf8').toString('base64');
  const txtRes = extractDocumentSource({ fileName: '学习笔记.txt', base64: txt });
  assert.equal(txtRes.title, '学习笔记');
  assert.equal(txtRes.content, '第一行内容\n第二行内容');
  assert.equal(txtRes.exceedsLimit, false);

  const md = Buffer.from(`# 考研积分复习清单\n\n${'字'.repeat(MAX_SOURCE_CHARS + 50)}`, 'utf8').toString('base64');
  const mdRes = extractDocumentSource({ fileName: 'folder/../ignored-path/calc.md', base64: md });
  assert.equal(mdRes.title, '考研积分复习清单');
  assert.equal(mdRes.exceedsLimit, true);
  assert.equal(mdRes.charCount, MAX_SOURCE_CHARS + '# 考研积分复习清单\n\n'.length + 50);
  assert.equal([...mdRes.content].length, mdRes.charCount, '超出 2 万字时必须完整保留并提示，不得静默截断');
});

test('extractDocumentSource：零依赖解析 .docx 压缩包（Deflate 与 Store）并还原段落/数学/实体', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
  <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">
    <w:body>
      <w:p><w:r><w:t>第一段：定积分 &amp; 换元法</w:t></w:r><w:del><w:delText>已删除文字</w:delText></w:del></w:p>
      <w:p><w:r><w:t xml:space="preserve">符号 </w:t></w:r><m:r><m:t>&#x222B; x dx</m:t></m:r><w:r><w:br/><w:t>第二行答案：1/2</w:t></w:r></w:p>
    </w:body>
  </w:document>`;

  for (const method of [8, 0]) {
    const zip = buildZip([
      { name: '[Content_Types].xml', data: '<Types/>', method },
      { name: 'word/document.xml', data: xml, method },
    ]);
    const res = extractDocumentSource({ fileName: '高数错题整理.docx', base64: zip.toString('base64') });
    assert.equal(res.title, '高数错题整理');
    assert.equal(res.fileType, 'docx');
    assert.match(res.content, /第一段：定积分 & 换元法/);
    assert.doesNotMatch(res.content, /已删除文字/);
    assert.match(res.content, /符号 ∫ x dx\n第二行答案：1\/2/);
  }
});

test('extractDocumentSource：拒绝 PDF、旧版 .doc、加密 docx、损坏压缩包、二进制文本与炸弹', () => {
  const sample = Buffer.from('hello').toString('base64');
  assert.throws(() => extractDocumentSource({ fileName: '真题.pdf', base64: sample }), /暂不支持 PDF/);
  assert.throws(() => extractDocumentSource({ fileName: '旧文档.doc', base64: sample }), /暂不支持 PDF 或旧版 \.doc/);
  assert.throws(() => extractDocumentSource({ fileName: '假word.docx', base64: sample }), /文件头损坏/);
  assert.throws(() => extractDocumentSource({ fileName: 'binary.txt', base64: Buffer.from([65, 0, 66]).toString('base64') }), /空字符/);

  const encrypted = buildZip([{ name: 'EncryptedPackage', data: 'locked' }]);
  assert.throws(() => extractDocumentSource({ fileName: '加密.docx', base64: encrypted.toString('base64') }), /加密/);

  const flagEncrypted = buildZip([{ name: 'word/document.xml', data: '<w:document><w:body><w:p><w:r><w:t>x</w:t></w:r></w:p></w:body></w:document>', flags: 1 }]);
  assert.throws(() => extractDocumentSource({ fileName: '密码.docx', base64: flagEncrypted.toString('base64') }), /加密/);

  const hugeZip = buildZip([{ name: 'word/document.xml', data: `<w:p><w:t>${'A'.repeat(MAX_XML_BYTES + 1024)}</w:t></w:p>`, method: 8 }]);
  assert.throws(() => extractDocumentSource({ fileName: '炸弹.docx', base64: hugeZip.toString('base64') }), /体积过大|上限/);

  const emptyXml = buildZip([{ name: 'word/document.xml', data: '<w:document><w:body><w:p/></w:body></w:document>', method: 8 }]);
  assert.throws(() => extractDocumentSource({ fileName: '空白.docx', base64: emptyXml.toString('base64') }), /未能从文档中提取到可读文字/);

  const tooBigB64 = 'A'.repeat(Math.ceil(MAX_IMPORT_BYTES * 1.4) + 100);
  assert.throws(() => extractDocumentSource({ fileName: 'huge.txt', base64: tooBigB64 }), /2 MB 上限/);

  assert.equal(extractTextFromDocxXml('<w:p><w:r><w:t>简单校验</w:t></w:r></w:p>'), '简单校验');
});
