// 내보낸 PDF 검사: 페이지 수/크기/회전
import fs from 'node:fs';
import { PDFDocument } from 'pdf-lib';

for (const f of process.argv.slice(2)) {
  const bytes = fs.readFileSync(f);
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const pages = doc.getPages().map(p => {
    const s = p.getSize();
    return `${Math.round(s.width)}x${Math.round(s.height)}@${p.getRotation().angle}`;
  });
  console.log(`${f}: ${doc.getPageCount()} pages | ${(bytes.length / 1024).toFixed(1)}KB | ${pages.join(', ')}`);
}
