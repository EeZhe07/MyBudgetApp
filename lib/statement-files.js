import { Unzip, UnzipInflate } from 'fflate';

const maxBytes = 20 * 1024 * 1024;
const tooLarge = 'This file is larger than 20 MB. Choose a smaller export to import safely.';

export class WorkbookLimitError extends Error {}

export function isExcelStatement(asset) {
  return /\.xlsx?$/i.test(asset.name) ||
    (!/\.(csv|xml)$/i.test(asset.name) && /excel|spreadsheet|officedocument/i.test(asset.mimeType ?? ''));
}

export async function readStatement(fileSystem, asset, encoding) {
  if (asset.size > maxBytes) throw new Error(tooLarge);
  // DocumentPicker copies the document to cache. Measure that copy even when
  // the provider reports a size, since it may be missing or stale.
  const info = await fileSystem.getInfoAsync(asset.uri);
  if (!info.exists || info.isDirectory || !Number.isSafeInteger(info.size) || info.size < 0) {
    throw new Error('Could not verify the file size. Choose a local copy of the file.');
  }
  if (info.size > maxBytes) throw new Error(tooLarge);
  return fileSystem.readAsStringAsync(asset.uri, { encoding });
}

// Feed SheetJS only the bytes measured here, so it never inflates the
// original ZIP a second time. Bound both individual bursts and total output.
export function expandWorkbook(bytes, limit = maxBytes) {
  const files = Object.create(null);
  const tooBig = new WorkbookLimitError('This Excel file expands beyond the import limit. Export fewer rows or use CSV.');
  let total = 0, count = 0, pending = 0;
  const archive = new Unzip(file => {
    if (++count > 512 || file.originalSize > limit - total) throw tooBig;
    if (files[file.name]) throw new Error('Duplicate workbook part.');
    pending++;
    const chunks = [];
    let length = 0;
    file.ondata = (error, chunk, final) => {
      if (error) throw error;
      total += chunk.length;
      if (total > limit) throw tooBig;
      chunks.push(chunk);
      length += chunk.length;
      if (!final) return;
      const content = new Uint8Array(length);
      let offset = 0;
      for (const part of chunks) {
        content.set(part, offset);
        offset += part.length;
      }
      files[file.name] = { name: file.name, type: 2, content };
      pending--;
    };
    file.start();
  });
  archive.register(UnzipInflate);
  for (let i = 0; i < bytes.length; i += 4096) {
    archive.push(bytes.subarray(i, i + 4096), i + 4096 >= bytes.length);
  }
  if (pending || !files['[Content_Types].xml']) throw new Error('Incomplete workbook.');
  return { files };
}

export function csvCell(value) {
  // Amounts arrive as numbers. Imported text stays literal in spreadsheets,
  // including text with leading whitespace or a spreadsheet control prefix.
  const numeric = Number.isFinite(value);
  const text = numeric ? value.toFixed(2) : String(value ?? '');
  const prefix = !numeric && /^\s*[=+@\-\t\r\n]/.test(text) ? "'" : '';
  return '"' + prefix + text.replaceAll('"', '""') + '"';
}
