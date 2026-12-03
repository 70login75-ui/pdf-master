// 테스트용 샘플 PDF 생성 (pdf-lib)
import { PDFDocument, StandardFonts, rgb, degrees } from 'pdf-lib';
import fs from 'node:fs';
import path from 'node:path';

const out = path.resolve('testdata');
fs.mkdirSync(out, { recursive: true });

async function makeDoc(pages, name, { rotateFirst = 0 } = {}) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  for (let i = 0; i < pages; i++) {
    const page = doc.addPage([595.28, 841.89]);
    page.drawText(`Page ${i + 1}`, { x: 60, y: 760, size: 34, font: bold, color: rgb(0.05, 0.09, 0.16) });
    page.drawText('PAYMENT CONFIRMATION', { x: 60, y: 720, size: 14, font, color: rgb(0.4, 0.45, 0.5) });
    page.drawText('Invoice No. 2026-1203-' + (i + 1), { x: 60, y: 680, size: 12, font });
    page.drawText('Name: HONG GILDONG', { x: 60, y: 640, size: 12, font });
    page.drawText('Amount: 1,250,000 KRW', { x: 60, y: 620, size: 12, font });
    page.drawRectangle({ x: 60, y: 500, width: 475, height: 80, borderColor: rgb(0.8, 0.85, 0.9), borderWidth: 1 });
    page.drawText('This document is a sample for testing.', { x: 72, y: 545, size: 11, font, color: rgb(0.3, 0.35, 0.4) });
    for (let r = 0; r < 6; r++) {
      page.drawLine({ start: { x: 60, y: 460 - r * 28 }, end: { x: 535, y: 460 - r * 28 }, thickness: 0.7, color: rgb(0.88, 0.9, 0.93) });
    }
    page.drawText('Signature:', { x: 60, y: 120, size: 11, font });
    page.drawLine({ start: { x: 130, y: 118 }, end: { x: 300, y: 118 }, thickness: 0.8 });
  }
  if (rotateFirst) doc.getPage(0).setRotation(degrees(rotateFirst));
  doc.setTitle(name);
  fs.writeFileSync(path.join(out, name), await doc.save());
  console.log('made', name, pages, 'pages');
}

await makeDoc(3, 'sample-3p.pdf');
await makeDoc(2, 'sample-a.pdf');
await makeDoc(2, 'sample-b.pdf');
await makeDoc(1, 'sample-rot90.pdf', { rotateFirst: 90 });
console.log('done');
