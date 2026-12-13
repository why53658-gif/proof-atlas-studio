// 题目截图导入：把一张或多张图片合成一份只含图片页的 PDF，
// 之后沿用 documents.js 的 PDF 读取链路（保留原件、逐页 OCR、逐题校对）。
const encoder = new TextEncoder();
const IMAGE = /^image\/(?:png|jpe?g|webp|bmp)$/i;

export function isImageFile(file) {
  return !!file && (IMAGE.test(file.type || '') || /\.(?:png|jpe?g|webp|bmp)$/i.test(file.name || ''));
}

// 最小可用的 PDF 写入器：每页一张 JPEG（DCTDecode），页面尺寸取图片像素。
export function buildPdf(pages) {
  if (!pages || !pages.length) throw Error('没有可导入的图片。');
  const parts = [];
  let pos = 0;
  const offsets = [];
  const write = text => { const bytes = encoder.encode(text); parts.push(bytes); pos += bytes.length; };
  const writeBytes = bytes => { parts.push(bytes); pos += bytes.length; };
  const startObj = id => { offsets[id] = pos; write(id + ' 0 obj\n'); };

  write('%PDF-1.4\n');
  writeBytes(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  const pageIds = pages.map((_, i) => 3 + i * 3);
  startObj(1); write('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  startObj(2); write('<< /Type /Pages /Count ' + pages.length + ' /Kids [' + pageIds.map(id => id + ' 0 R').join(' ') + '] >>\nendobj\n');

  for (const [i, page] of pages.entries()) {
    const pageId = pageIds[i], contentId = pageId + 1, imageId = pageId + 2;
    const w = page.width, h = page.height;
    startObj(pageId);
    write('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + w + ' ' + h + '] /Resources << /XObject << /Im0 ' + imageId + ' 0 R >> >> /Contents ' + contentId + ' 0 R >>\nendobj\n');
    const content = 'q ' + w + ' 0 0 ' + h + ' 0 0 cm /Im0 Do Q\n';
    startObj(contentId);
    write('<< /Length ' + content.length + ' >>\nstream\n' + content + 'endstream\nendobj\n');
    startObj(imageId);
    write('<< /Type /XObject /Subtype /Image /Width ' + w + ' /Height ' + h + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + page.bytes.length + ' >>\nstream\n');
    writeBytes(page.bytes);
    write('\nendstream\nendobj\n');
  }

  const xref = pos;
  let table = 'xref\n0 ' + offsets.length + '\n0000000000 65535 f \n';
  for (let id = 1; id < offsets.length; id++) table += String(offsets[id]).padStart(10, '0') + ' 00000 n \n';
  table += 'trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  write(table);

  const total = parts.reduce((n, part) => n + part.length, 0), bytes = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) { bytes.set(part, offset); offset += part.length; }
  return bytes;
}

export async function imagesToPdf(files, { maxEdge = 2200, quality = 0.9, onProgress = () => {} } = {}) {
  const pages = [];
  for (const [i, file] of [...files].entries()) {
    onProgress('正在处理第 ' + (i + 1) + ' / ' + files.length + ' 张图片');
    if (!isImageFile(file)) throw Error('「' + (file.name || '图片') + '」不是可读取的图片，请换成 PNG 或 JPG。');
    if (/^image\/gif$/i.test(file.type || '')) throw Error('暂不支持动图，请截成静态图后再导入。');
    let bitmap;
    try { bitmap = await createImageBitmap(file); }
    catch { throw Error('无法读取图片「' + (file.name || '') + '」，请换成 PNG 或 JPG。'); }
    const ratio = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * ratio)), height = Math.max(1, Math.round(bitmap.height * ratio));
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff'; context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
    canvas.width = canvas.height = 0;
    if (!blob) throw Error('图片转换失败，请换一张图片重试。');
    pages.push({ bytes: new Uint8Array(await blob.arrayBuffer()), width, height });
  }
  return buildPdf(pages);
}
