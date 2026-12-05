import { extname, basename } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { InputError } from './domain.mjs';

export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
export const MAX_XML_BYTES = 4 * 1024 * 1024;
export const MAX_SOURCE_CHARS = 20000;

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;

export function decodeXmlEntities(value) {
  return value.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, entity) => {
    if (entity === 'amp') return '&';
    if (entity === 'lt') return '<';
    if (entity === 'gt') return '>';
    if (entity === 'quot') return '"';
    if (entity === 'apos') return "'";
    const code = entity.startsWith('#x')
      ? Number.parseInt(entity.slice(2), 16)
      : Number.parseInt(entity.slice(1), 10);
    if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return '';
    try { return String.fromCodePoint(code); } catch { return ''; }
  });
}

function findEocdOffset(buffer) {
  const minOffset = Math.max(0, buffer.length - 65557);
  for (let offset = buffer.length - 22; offset >= minOffset; offset -= 1) {
    if (buffer.readUInt32LE(offset) === EOCD_SIG) return offset;
  }
  return -1;
}

export function readZipEntries(buffer, matchEntry, { formatLabel = '.docx', maxEntryXmlBytes = MAX_XML_BYTES } = {}) {
  if (buffer.length < 22 || buffer.readUInt16LE(0) !== 0x4b50) {
    throw new InputError(`不是有效的 ${formatLabel} 文件（文件头损坏）。`);
  }
  const eocdOffset = findEocdOffset(buffer);
  if (eocdOffset < 0) throw new InputError(`不是有效的 ${formatLabel} 文件（缺少压缩目录）。`);

  const diskNo = buffer.readUInt16LE(eocdOffset + 4);
  const cdDisk = buffer.readUInt16LE(eocdOffset + 6);
  const cdEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdSize = buffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);

  if (diskNo !== 0 || cdDisk !== 0) {
    throw new InputError(`不支持分卷压缩的 ${formatLabel} 文件。`);
  }
  if (cdEntries > 4096 || cdOffset + cdSize > eocdOffset) {
    throw new InputError(`该 ${formatLabel} 文件目录结构异常，已拒绝解析。`);
  }

  let cursor = cdOffset;
  let hasEncryptedPackage = false;
  const matched = [];

  for (let i = 0; i < cdEntries; i += 1) {
    if (cursor + 46 > eocdOffset || buffer.readUInt32LE(cursor) !== CD_SIG) {
      throw new InputError(`该 ${formatLabel} 压缩目录损坏，无法安全读取。`);
    }
    const flags = buffer.readUInt16LE(cursor + 8);
    const method = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const entryEnd = cursor + 46 + nameLen + extraLen + commentLen;
    if (entryEnd > eocdOffset) throw new InputError(`该 ${formatLabel} 文件目录越界，已拒绝读取。`);

    const name = buffer.toString('utf8', cursor + 46, cursor + 46 + nameLen);
    if (name.toLowerCase() === 'encryptedpackage') hasEncryptedPackage = true;
    if (matchEntry(name)) {
      matched.push({ name, flags, method, compressedSize, uncompressedSize, localOffset });
    }
    cursor = entryEnd;
  }

  const contents = new Map();
  let totalUncompressed = 0;
  for (const found of matched) {
    if ((found.flags & 0x0001) !== 0) {
      throw new InputError(`该 ${formatLabel} 文件已加密，请先取消密码保护后再导入。`);
    }
    if (found.uncompressedSize > maxEntryXmlBytes || found.compressedSize > MAX_IMPORT_BYTES) {
      throw new InputError(`该 ${formatLabel} 正文体积过大（超出 4 MB 解压上限），请拆分文档后再导入。`, 413);
    }
    if (found.localOffset + 30 > buffer.length || buffer.readUInt32LE(found.localOffset) !== LOCAL_SIG) {
      throw new InputError(`该 ${formatLabel} 数据块损坏，无法读取正文。`);
    }

    const localNameLen = buffer.readUInt16LE(found.localOffset + 26);
    const localExtraLen = buffer.readUInt16LE(found.localOffset + 28);
    const dataStart = found.localOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + found.compressedSize;
    if (dataEnd > buffer.length) {
      throw new InputError(`该 ${formatLabel} 数据长度异常，已停止解析。`);
    }

    const compressed = buffer.subarray(dataStart, dataEnd);
    let text;
    if (found.method === 0) {
      if (compressed.length > maxEntryXmlBytes) {
        throw new InputError(`该 ${formatLabel} 正文体积过大，已拒绝读取。`, 413);
      }
      text = compressed.toString('utf8');
    } else if (found.method === 8) {
      try {
        text = inflateRawSync(compressed, { maxOutputLength: maxEntryXmlBytes }).toString('utf8');
      } catch (error) {
        if (error?.code === 'ERR_BUFFER_TOO_LARGE' || /output/i.test(error?.message || '')) {
          throw new InputError(`该 ${formatLabel} 解压后体积超过安全上限，已停止解析。`, 413);
        }
        throw new InputError(`该 ${formatLabel} 文件解压失败，可能已损坏。`);
      }
    } else {
      throw new InputError(`暂不支持该 ${formatLabel} 使用的压缩方式（method ${found.method}）。`);
    }

    totalUncompressed += Buffer.byteLength(text, 'utf8');
    if (totalUncompressed > maxEntryXmlBytes * 2) {
      throw new InputError(`该 ${formatLabel} 解析内容累计体积超出安全上限。`, 413);
    }
    contents.set(found.name, text);
  }

  return { contents, hasEncryptedPackage };
}

function readZipEntry(buffer, targetName) {
  const { contents, hasEncryptedPackage } = readZipEntries(
    buffer,
    name => name === targetName || name.toLowerCase() === targetName,
    { formatLabel: '.docx' },
  );
  const direct = contents.get(targetName);
  if (direct !== undefined) return direct;
  for (const [k, v] of contents) {
    if (k.toLowerCase() === targetName) return v;
  }
  throw new InputError(hasEncryptedPackage
    ? '该 .docx 文件已加密保护，请先在 Word 中取消密码保护后再导入。'
    : '无法在 .docx 中找到正文内容（word/document.xml）。');
}

export function extractTextFromDocxXml(xml) {
  let out = '';
  let inText = false;
  let paragraphStarted = false;
  const tokens = xml.match(/<[^>]+>|[^<]+/g) || [];

  for (const token of tokens) {
    if (token.startsWith('<')) {
      if (token.startsWith('<w:p ') || token === '<w:p>') {
        paragraphStarted = true;
      } else if (token.startsWith('<w:t>') || token.startsWith('<w:t ') || token.startsWith('<m:t>') || token.startsWith('<m:t ')) {
        inText = true;
      } else if (token === '</w:t>' || token === '</m:t>') {
        inText = false;
      } else if (token.startsWith('<w:tab')) {
        if (paragraphStarted) out += ' ';
      } else if (token.startsWith('<w:br') || token.startsWith('<w:cr')) {
        out += '\n';
      } else if (token === '</w:tc>') {
        out = out.replace(/[ \t]+$/, '') + '  ';
      } else if (token === '</w:p>' || token === '</w:tr>') {
        out = out.replace(/[ \t]+$/, '') + '\n';
        paragraphStarted = false;
      }
    } else if (inText) {
      out += decodeXmlEntities(token);
    }
  }

  return out
    .replace(/\r\n?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function extractDocumentSource({ fileName, base64 }) {
  if (typeof fileName !== 'string' || !fileName.trim() || fileName.length > 255 || fileName.includes('\0')) {
    throw new InputError('文件名无效。');
  }
  if (typeof base64 !== 'string' || !base64.trim()) {
    throw new InputError('文件内容为空。');
  }
  if (base64.length > Math.ceil(MAX_IMPORT_BYTES * 1.4)) {
    throw new InputError('文件体积超过 2 MB 上限，请精简后再导入。', 413);
  }

  const safeName = basename(fileName.trim());
  const ext = extname(safeName).toLowerCase();
  if (!['.txt', '.md', '.markdown', '.docx'].includes(ext)) {
    throw new InputError('仅支持导入 .txt、.md 或 .docx 文件；暂不支持 PDF 或旧版 .doc。');
  }

  const buffer = Buffer.from(base64.replace(/\s+/g, ''), 'base64');
  if (!buffer.length) throw new InputError('读取到的文件内容为空。');
  if (buffer.length > MAX_IMPORT_BYTES) {
    throw new InputError('文件体积超过 2 MB 上限，请精简后再导入。', 413);
  }

  let content = '';
  if (ext === '.docx') {
    const xml = readZipEntry(buffer, 'word/document.xml');
    content = extractTextFromDocxXml(xml);
  } else {
    if (buffer.includes(0)) {
      throw new InputError('文件包含二进制空字符，不能作为纯文本文档导入。');
    }
    content = buffer.toString('utf8').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  }

  if (!content) {
    throw new InputError('未能从文档中提取到可读文字（可能是纯图片或空白文件）。');
  }

  const baseTitle = safeName.slice(0, safeName.length - ext.length).trim();
  let title = baseTitle || '导入文档';
  if ((ext === '.md' || ext === '.markdown')) {
    const h1 = content.match(/^#\s+([^\n]+)/);
    if (h1 && h1[1].trim()) title = h1[1].trim();
  }
  title = title.slice(0, 200);

  const charCount = [...content].length;
  return {
    title,
    content,
    fileType: ext.slice(1),
    charCount,
    maxChars: MAX_SOURCE_CHARS,
    exceedsLimit: charCount > MAX_SOURCE_CHARS,
  };
}
