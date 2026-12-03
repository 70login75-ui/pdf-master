import fs from 'node:fs';
import { PDFDocument, degrees } from 'pdf-lib';

const src = await PDFDocument.load(fs.readFileSync('testdata/sample-3p.pdf'));

const out = await PDFDocument.create();
const [p] = await out.copyPages(src, [2]);
out.addPage(p);
p.setRotation(degrees(90));
fs.writeFileSync('/tmp/rot.pdf', await out.save());

const out2 = await PDFDocument.create();
const [p2] = await out2.copyPages(src, [2]);
out2.addPage(p2);
fs.writeFileSync('/tmp/norot.pdf', await out2.save());

// 회전 전 페이지 정보
const sp = src.getPage(2);
console.log('src page3 size', sp.getSize(), 'rot', sp.getRotation().angle);
console.log('ok');
