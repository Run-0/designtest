// 本地浏览器 PDF 解析、页码范围解析、扫描件自动检测与画布转图（基于 Mozilla pdfjs-dist，零外部 CDN）

let pdfjsPromise = null;

async function loadPdfJs() {
  if (!pdfjsPromise) {
    pdfjsPromise = Promise.all([
      import('pdfjs-dist'),
      import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
    ]).then(([pdfjsLib, workerMod]) => {
      if (pdfjsLib?.GlobalWorkerOptions && workerMod?.default) {
        pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;
      }
      return pdfjsLib;
    });
  }
  return pdfjsPromise;
}

export function parsePageRanges(raw, totalPages, maxPages = 50) {
  if (!Number.isSafeInteger(totalPages) || totalPages < 1) {
    throw new Error('PDF 总页数无效。');
  }
  const clean = String(raw || '')
    .trim()
    .replace(/[，、;；]/g, ',')
    .replace(/[～~—–]/g, '-');
  if (!clean) {
    const end = Math.min(totalPages, maxPages);
    return Array.from({ length: end }, (_, idx) => idx + 1);
  }
  const pages = new Set();
  for (const part of clean.split(',')) {
    const token = part.trim();
    if (!token) continue;
    const rangeMatch = token.match(/^(\d+)\s*-\s*(\d+)$/);
    if (rangeMatch) {
      const start = Number(rangeMatch[1]);
      const end = Number(rangeMatch[2]);
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < 1 || start > end) {
        throw new Error(`页码范围「${token}」格式无效，请写如 1-5 或 1,3,5。`);
      }
      if (end > totalPages) {
        throw new Error(`页码 ${end} 超出该 PDF 总页数（共 ${totalPages} 页）。`);
      }
      for (let p = start; p <= end; p += 1) {
        pages.add(p);
        if (pages.size > maxPages) {
          throw new Error(`当前模式单次最多处理 ${maxPages} 页，请缩小页码范围后分批导入。`);
        }
      }
    } else if (/^\d+$/.test(token)) {
      const p = Number(token);
      if (p < 1 || p > totalPages) {
        throw new Error(`页码 ${p} 超出该 PDF 总页数（共 ${totalPages} 页）。`);
      }
      pages.add(p);
      if (pages.size > maxPages) {
        throw new Error(`当前模式单次最多处理 ${maxPages} 页，请缩小页码范围后分批导入。`);
      }
    } else {
      throw new Error(`无法识别的页码「${token}」，请使用如 1-5 或 1,3,5 的格式。`);
    }
  }
  if (!pages.size) {
    throw new Error('请至少指定 1 个有效页码。');
  }
  return [...pages].sort((a, b) => a - b);
}

function reconstructPageLines(textContent) {
  const items = Array.isArray(textContent?.items) ? textContent.items : [];
  let out = '';
  let lastY = null;
  for (const item of items) {
    if (typeof item?.str !== 'string') continue;
    const str = item.str;
    const y = Array.isArray(item.transform) ? Math.round(item.transform[5]) : null;
    if (lastY !== null && y !== null && Math.abs(y - lastY) > 6) {
      out = out.replace(/[ \t]+$/, '') + '\n';
    }
    out += str;
    if (item.hasEOL) {
      out = out.replace(/[ \t]+$/, '') + '\n';
      lastY = null;
    } else if (y !== null && str.trim()) {
      lastY = y;
    }
  }
  return out
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function inspectPdfFile(file) {
  const pdfjsLib = await loadPdfJs();
  const data = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjsLib.getDocument({ data, useSystemFonts: true });
  const doc = await loadingTask.promise;
  const totalPages = doc.numPages || 0;
  if (totalPages < 1) {
    try { await loadingTask.destroy(); } catch { /* ignore */ }
    throw new Error('该 PDF 不包含可读取页面。');
  }
  const sampledCount = Math.min(totalPages, 8);
  let totalChars = 0;
  let lowTextPages = 0;
  for (let p = 1; p <= sampledCount; p += 1) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const compactLen = reconstructPageLines(tc).replace(/\s+/g, '').length;
    totalChars += compactLen;
    if (compactLen < 20) lowTextPages += 1;
  }
  const avgChars = Math.round(totalChars / sampledCount);
  const likelyScanned = avgChars < 30 || lowTextPages * 2 >= sampledCount;
  const defaultEnd = Math.min(totalPages, likelyScanned ? 3 : 10);
  return {
    doc,
    loadingTask,
    totalPages,
    sampledCount,
    lowTextPages,
    avgChars,
    likelyScanned,
    fileName: file.name || '导入文档.pdf',
    defaultRange: totalPages === 1 ? '1' : `1-${defaultEnd}`,
  };
}

export async function extractPdfTextPages(doc, pageNumbers) {
  const sections = [];
  const emptyPages = [];
  for (const p of pageNumbers) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const text = reconstructPageLines(tc);
    if (!text) {
      emptyPages.push(p);
      continue;
    }
    sections.push(pageNumbers.length > 1 ? `【第 ${p} 页】\n${text}` : text);
  }
  return {
    text: sections.join('\n\n').trim(),
    emptyPages,
  };
}

function estimateDataUrlBytes(dataUrl) {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) return 0;
  return Math.ceil(((dataUrl.length - commaIdx - 1) * 3) / 4);
}

export async function renderPdfPageToDataUrl(doc, pageNumber, { maxWidth = 1600, maxBytes = 1_380_000 } = {}) {
  const page = await doc.getPage(pageNumber);
  const baseViewport = page.getViewport({ scale: 1 });
  let scale = Math.min(2.0, maxWidth / Math.max(1, baseViewport.width));
  if (scale < 0.7) scale = 0.7;

  const renderAt = async (s, quality) => {
    const viewport = page.getViewport({ scale: s });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    const url = canvas.toDataURL('image/jpeg', quality);
    canvas.width = 0;
    canvas.height = 0;
    return url;
  };

  let dataUrl = await renderAt(scale, 0.88);
  if (estimateDataUrlBytes(dataUrl) > maxBytes) {
    dataUrl = await renderAt(scale * 0.82, 0.76);
  }
  if (estimateDataUrlBytes(dataUrl) > maxBytes) {
    dataUrl = await renderAt(scale * 0.65, 0.68);
  }
  if (estimateDataUrlBytes(dataUrl) > maxBytes) {
    throw new Error(`第 ${pageNumber} 页图片过大，压缩后仍超过 1.5 MB 识图上限。`);
  }
  return dataUrl;
}

export async function prepareImageFileToDataUrl(file, { maxWidth = 1600, maxBytes = 1_380_000 } = {}) {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('无法读取该图片，请确认文件未损坏。'));
      el.src = objectUrl;
    });
    const ratio = img.naturalWidth > maxWidth ? (maxWidth / img.naturalWidth) : 1;
    const draw = (r, quality) => {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * r));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * r));
      const ctx = canvas.getContext('2d', { alpha: false });
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const url = canvas.toDataURL('image/jpeg', quality);
      canvas.width = 0;
      canvas.height = 0;
      return url;
    };
    let dataUrl = draw(ratio, 0.88);
    if (estimateDataUrlBytes(dataUrl) > maxBytes) dataUrl = draw(ratio * 0.8, 0.75);
    if (estimateDataUrlBytes(dataUrl) > maxBytes) dataUrl = draw(ratio * 0.65, 0.68);
    if (estimateDataUrlBytes(dataUrl) > maxBytes) {
      throw new Error('图片压缩后仍超过 1.5 MB 识图上限，请裁剪后再试。');
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
