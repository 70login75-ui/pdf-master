/* ===== 합치기 · 나누기 · 이미지→PDF · PDF→이미지 · 압축 · 워터마크 ===== */
import {
  PdfSource, PDFLIB, loadPdfLibDoc, thumbnail, canvasToBlob, embedImageFile,
} from './pdfio.js';
import { ensureFonts, ensureFonts as _ef, visualToPdf, visualSize, CANVAS_FONT } from './annot.js';
import {
  $, $$, toast, busy, unbusy, downloadBlob, baseName, stamp, fmtBytes, friendlyError,
  loadImage, readFileAsDataURL, assertFiles, tick,
} from './ui.js';

/* ---------------- 공통 ---------------- */
function fileRow({ index, name, meta, thumb, total, onUp, onDown, onRemove }) {
  const row = document.createElement('div');
  row.className = 'file-row';
  row.innerHTML = `
    <div class="file-thumb">${thumb ? `<img src="${thumb}" alt="">` : `<span class="idx">${index + 1}</span>`}</div>
    <div class="file-meta">
      <div class="file-name">${escapeHtml(name)}</div>
      <div class="file-info">${meta}</div>
    </div>
    <div class="file-btns">
      <button class="mini-btn" data-a="up" ${index === 0 ? 'disabled' : ''} aria-label="위로">
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V6"/><path d="M6 12l6-6 6 6"/></svg>
      </button>
      <button class="mini-btn" data-a="down" ${index === total - 1 ? 'disabled' : ''} aria-label="아래로">
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v13"/><path d="M6 12l6 6 6-6"/></svg>
      </button>
      <button class="mini-btn danger" data-a="remove" aria-label="빼기">
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>
      </button>
    </div>`;
  row.querySelector('[data-a=up]').onclick = onUp;
  row.querySelector('[data-a=down]').onclick = onDown;
  row.querySelector('[data-a=remove]').onclick = onRemove;
  return row;
}

function escapeHtml(s = '') {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function move(list, i, dir) {
  const j = i + dir;
  if (j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
}

/* ================= 합치기 ================= */
const mergeState = { items: [] };

function initMerge() {
  const input = $('#file-merge');
  input.addEventListener('change', async e => {
    const files = assertFiles([...e.target.files], { pdf: true });
    e.target.value = '';
    if (!files.length) { toast('PDF 파일을 골라 주세요', 'err'); return; }
    await addMergeFiles(files);
  });

  $('#btn-merge-run').addEventListener('click', runMerge);
}

/** 다른 화면(홈)에서 파일을 넘겨받을 때도 사용 */
export async function addMergeFiles(files) {
  if (!files.length) return;
  busy('PDF를 읽는 중…');
  try {
    for (const f of files) {
      const src = await PdfSource.open(f);
      let thumb = null;
      try { thumb = await thumbnail(src, 1, 120); } catch (_) {}
      mergeState.items.push({ file: f, src, pages: src.pageCount, thumb });
    }
    renderMergeList();
  } catch (err) {
    console.error(err);
    toast(friendlyError(err, 'PDF를 읽지 못했어요'), 'err', 4000);
  } finally {
    unbusy();
  }
}

function renderMergeList() {
  const wrap = $('#merge-list');
  wrap.innerHTML = '';
  mergeState.items.forEach((it, i) => {
    wrap.appendChild(fileRow({
      index: i, name: it.file.name, thumb: it.thumb,
      meta: `${it.pages}쪽 · ${fmtBytes(it.file.size)}`,
      total: mergeState.items.length,
      onUp: () => { move(mergeState.items, i, -1); renderMergeList(); },
      onDown: () => { move(mergeState.items, i, 1); renderMergeList(); },
      onRemove: () => { mergeState.items.splice(i, 1); renderMergeList(); },
    }));
  });
  const total = mergeState.items.reduce((s, i) => s + i.pages, 0);
  $('#merge-actions').hidden = mergeState.items.length === 0;
  if (mergeState.items.length) {
    $('#btn-merge-run').textContent = `${mergeState.items.length}개 PDF · ${total}쪽을 1개로 합치기`;
  }
}

async function runMerge() {
  if (mergeState.items.length < 1) { toast('PDF를 먼저 추가해 주세요'); return; }
  busy('PDF를 합치는 중…');
  try {
    const { PDFDocument } = PDFLIB();
    const out = await PDFDocument.create();
    for (const it of mergeState.items) {
      const doc = await loadPdfLibDoc(it.src);
      const idx = doc.getPageIndices();
      const pages = await out.copyPages(doc, idx);
      pages.forEach(p => out.addPage(p));
    }
    out.setProducer('새로고침PDF');
    const bytes = await out.save();
    const name = mergeState.items.length === 1
      ? `${baseName(mergeState.items[0].file.name)}_복사본.pdf`
      : `합친문서_${stamp()}.pdf`;
    downloadBlob(new Blob([bytes], { type: 'application/pdf' }), name);
    toast(`PDF ${mergeState.items.length}개를 합쳤어요`, 'ok', 3200);
  } catch (e) {
    console.error(e);
    toast(friendlyError(e, '합치기에 실패했어요'), 'err', 4200);
  } finally {
    unbusy();
  }
}

/* ================= 나누기 ================= */
const splitState = { src: null, pages: 0, selected: new Set(), thumbs: [] };

function initSplit() {
  $('#file-split').addEventListener('change', async e => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    busy('PDF를 읽는 중…');
    try {
      if (splitState.src) await splitState.src.close();
      const src = await PdfSource.open(f);
      splitState.src = src;
      splitState.pages = src.pageCount;
      splitState.selected = new Set(Array.from({ length: src.pageCount }, (_, i) => i + 1));
      splitState.thumbs = [];
      $('#split-body').hidden = false;
      $('#split-range').value = '';
      renderSplitGrid();
      updateSplitCount();
    } catch (err) {
      console.error(err);
      toast(friendlyError(err, 'PDF를 읽지 못했어요'), 'err', 4000);
    } finally {
      unbusy();
    }
  });

  $('#split-range').addEventListener('input', () => {
    const text = $('#split-range').value.trim();
    if (!text) return;
    const set = parseRanges(text, splitState.pages);
    if (set.size) {
      splitState.selected = set;
      renderSplitGrid();
      updateSplitCount();
    }
  });
  $('#split-all').addEventListener('click', () => {
    splitState.selected = new Set(Array.from({ length: splitState.pages }, (_, i) => i + 1));
    $('#split-range').value = '';
    renderSplitGrid(); updateSplitCount();
  });
  $('#split-none').addEventListener('click', () => {
    splitState.selected = new Set();
    $('#split-range').value = '';
    renderSplitGrid(); updateSplitCount();
  });
  $('#btn-split-extract').addEventListener('click', extractSelected);
  $('#btn-split-separate').addEventListener('click', separateEach);
}

function parseRanges(text, max) {
  const set = new Set();
  text.split(/[,\s]+/).forEach(part => {
    if (!part) return;
    const m = part.match(/^(\d+)\s*[-~]\s*(\d+)$/);
    if (m) {
      let a = Number(m[1]), b = Number(m[2]);
      if (a > b) [a, b] = [b, a];
      for (let i = Math.max(1, a); i <= Math.min(max, b); i++) set.add(i);
    } else if (/^\d+$/.test(part)) {
      const n = Number(part);
      if (n >= 1 && n <= max) set.add(n);
    }
  });
  return set;
}

function renderSplitGrid() {
  const grid = $('#split-grid');
  grid.innerHTML = '';
  for (let p = 1; p <= splitState.pages; p++) {
    const tile = document.createElement('button');
    tile.type = 'button';
    tile.className = 'page-tile is-selectable' + (splitState.selected.has(p) ? ' is-selected' : '');
    tile.dataset.page = String(p);
    tile.innerHTML = `<span class="tile-check">✓</span><span class="tile-no">${p}</span>
      <div style="aspect-ratio:0.72;background:#fff"></div>`;
    tile.addEventListener('click', () => {
      if (splitState.selected.has(p)) splitState.selected.delete(p);
      else splitState.selected.add(p);
      tile.classList.toggle('is-selected');
      updateSplitCount();
    });
    grid.appendChild(tile);
    loadSplitThumb(tile.querySelector('[style]'), p);
  }
}

async function loadSplitThumb(holder, p) {
  try {
    if (!splitState.thumbs[p]) splitState.thumbs[p] = await thumbnail(splitState.src, p, 140);
    const img = document.createElement('img');
    img.src = splitState.thumbs[p];
    img.alt = '';
    holder.replaceWith(img);
  } catch (_) {}
}

function updateSplitCount() {
  const n = splitState.selected.size;
  $('#split-count').textContent = `선택된 페이지 ${n}개 / 전체 ${splitState.pages}개`;
  $('#btn-split-extract').disabled = n === 0;
  $('#btn-split-separate').disabled = n === 0;
}

async function extractSelected() {
  if (!splitState.src) return;
  const pages = [...splitState.selected].sort((a, b) => a - b);
  if (!pages.length) { toast('페이지를 먼저 선택해 주세요'); return; }
  busy(`${pages.length}쪽을 뽑는 중…`);
  try {
    const { PDFDocument } = PDFLIB();
    const srcDoc = await loadPdfLibDoc(splitState.src);
    const out = await PDFDocument.create();
    const copied = await out.copyPages(srcDoc, pages.map(p => p - 1));
    copied.forEach(p => out.addPage(p));
    const bytes = await out.save();
    downloadBlob(new Blob([bytes], { type: 'application/pdf' }), `추출_${pages.length}쪽_${stamp()}.pdf`);
    toast(`${pages.length}쪽을 새 PDF로 저장했어요`, 'ok');
  } catch (e) {
    console.error(e);
    toast(friendlyError(e, '추출에 실패했어요'), 'err', 4200);
  } finally { unbusy(); }
}

async function separateEach() {
  if (!splitState.src) return;
  const pages = [...splitState.selected].sort((a, b) => a - b);
  busy(`${pages.length}개 PDF를 만드는 중…`);
  try {
    const { PDFDocument } = PDFLIB();
    const srcDoc = await loadPdfLibDoc(splitState.src);
    const zip = new JSZip();
    for (const p of pages) {
      const out = await PDFDocument.create();
      const [copied] = await out.copyPages(srcDoc, [p - 1]);
      out.addPage(copied);
      const bytes = await out.save();
      zip.file(`page-${String(p).padStart(2, '0')}.pdf`, bytes);
    }
    const blob = await zip.generateAsync({ type: 'blob' });
    downloadBlob(blob, `나눈PDF_${stamp()}.zip`);
    toast('페이지별 PDF를 ZIP으로 저장했어요', 'ok');
  } catch (e) {
    console.error(e);
    toast(friendlyError(e, '나누기에 실패했어요'), 'err', 4200);
  } finally { unbusy(); }
}

/* ================= 이미지 → PDF ================= */
const imgState = { items: [] };

function initImg2Pdf() {
  $('#file-img2pdf').addEventListener('change', async e => {
    const files = assertFiles([...e.target.files]);
    e.target.value = '';
    if (!files.length) { toast('사진 파일을 골라 주세요', 'err'); return; }
    await addImageFiles(files);
  });

  $('#btn-img2pdf-run').addEventListener('click', runImg2Pdf);
}

export async function addImageFiles(files) {
  if (!files.length) return;
  for (const f of files) {
    const dataURL = await readFileAsDataURL(f);
    imgState.items.push({ file: f, dataURL });
  }
  renderImgList();
}

function renderImgList() {
  const wrap = $('#img-list');
  wrap.innerHTML = '';
  imgState.items.forEach((it, i) => {
    wrap.appendChild(fileRow({
      index: i, name: it.file.name, thumb: it.dataURL,
      meta: fmtBytes(it.file.size), total: imgState.items.length,
      onUp: () => { move(imgState.items, i, -1); renderImgList(); },
      onDown: () => { move(imgState.items, i, 1); renderImgList(); },
      onRemove: () => { imgState.items.splice(i, 1); renderImgList(); },
    }));
  });
  const has = imgState.items.length > 0;
  $('#img2pdf-options').hidden = !has;
  $('#img2pdf-actions').hidden = !has;
  if (has) $('#btn-img2pdf-run').textContent = `사진 ${imgState.items.length}장으로 PDF 만들기`;
}

async function runImg2Pdf() {
  if (!imgState.items.length) { toast('사진을 먼저 추가해 주세요'); return; }
  busy('PDF를 만드는 중…');
  try {
    const { PDFDocument } = PDFLIB();
    const out = await PDFDocument.create();
    const sizeMode = $('#img2pdf-size').value;
    const margin = Number($('#img2pdf-margin').value) || 0;

    for (const it of imgState.items) {
      const { img, embed } = await embedAnyImage(out, it);
      let iw = embed.width, ih = embed.height;

      if (sizeMode === 'auto') {
        const wPt = iw * 0.75, hPt = ih * 0.75;   // 96dpi 기준
        const page = out.addPage([wPt, hPt]);
        page.drawImage(embed, { x: 0, y: 0, width: wPt, height: hPt });
      } else {
        const [pw, ph] = sizeMode === 'a4' ? [595.28, 841.89] : [841.89, 595.28];
        const page = out.addPage([pw, ph]);
        const availW = pw - margin * 2, availH = ph - margin * 2;
        const s = Math.min(availW / iw, availH / ih);
        const w = iw * s, h = ih * s;
        page.drawImage(embed, {
          x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h,
        });
      }
    }
    out.setProducer('새로고침PDF');
    const bytes = await out.save();
    downloadBlob(new Blob([bytes], { type: 'application/pdf' }), `사진PDF_${stamp()}.pdf`);
    toast(`사진 ${imgState.items.length}장을 PDF로 만들었어요`, 'ok');
  } catch (e) {
    console.error(e);
    toast(friendlyError(e, 'PDF 변환에 실패했어요'), 'err', 4200);
  } finally { unbusy(); }
}

async function embedAnyImage(pdfDoc, item) {
  const f = item.file;
  const type = f.type || '';
  if (/png/i.test(type) || /\.png$/i.test(f.name)) {
    return { embed: await pdfDoc.embedPng(await f.arrayBuffer()), img: null };
  }
  if (/jpe?g/i.test(type) || /\.jpe?g$/i.test(f.name)) {
    return { embed: await pdfDoc.embedJpg(await f.arrayBuffer()), img: null };
  }
  // webp·bmp·heic 등은 캔버스로 JPEG 변환
  const img = await loadImage(item.dataURL);
  const c = document.createElement('canvas');
  c.width = img.naturalWidth; c.height = img.naturalHeight;
  c.getContext('2d').drawImage(img, 0, 0);
  const blob = await canvasToBlob(c, 'image/jpeg', 0.92);
  return { embed: await pdfDoc.embedJpg(await blob.arrayBuffer()), img };
}

/* ================= PDF → 이미지 ================= */
const p2iState = { src: null, pages: 0, results: [] };

function initPdf2Img() {
  $('#file-pdf2img').addEventListener('change', async e => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    busy('PDF를 읽는 중…');
    try {
      if (p2iState.src) await p2iState.src.close();
      p2iState.src = await PdfSource.open(f);
      p2iState.pages = p2iState.src.pageCount;
      p2iState.results = [];
      p2iState.baseName = baseName(f.name);
      $('#pdf2img-body').hidden = false;
      renderP2IGrid();
    } catch (err) {
      console.error(err);
      toast(friendlyError(err, 'PDF를 읽지 못했어요'), 'err', 4000);
    } finally { unbusy(); }
  });

  $('#btn-p2i-zip').addEventListener('click', downloadAllImages);
}

function renderP2IGrid() {
  const grid = $('#p2i-grid');
  grid.innerHTML = '';
  for (let p = 1; p <= Math.min(p2iState.pages, 200); p++) {
    const tile = document.createElement('button');
    tile.type = 'button';
    tile.className = 'page-tile';
    tile.innerHTML = `<span class="tile-check">↓</span><span class="tile-no">${p}쪽</span>
      <div style="aspect-ratio:0.72;background:#fff"></div>`;
    tile.addEventListener('click', () => saveOneImage(p, tile));
    grid.appendChild(tile);
    (async () => {
      try {
        const url = await thumbnail(p2iState.src, p, 160);
        const img = document.createElement('img');
        img.src = url; img.alt = '';
        tile.querySelector('[style]').replaceWith(img);
      } catch (_) {}
    })();
  }
  $('#btn-p2i-zip').textContent = `${p2iState.pages}쪽을 모두 이미지로 저장 (ZIP)`;
}

function dpiScale() {
  return Number($('#p2i-dpi').value) || 2.5;
}
function imgFormat() {
  return $('#p2i-format').value === 'jpg'
    ? { type: 'image/jpeg', ext: 'jpg', quality: 0.92 }
    : { type: 'image/png', ext: 'png' };
}

async function renderPageBlob(p) {
  const page = await p2iState.src.page(p);
  const vp = page.getViewport({ scale: dpiScale() });
  const c = document.createElement('canvas');
  c.width = Math.floor(vp.width);
  c.height = Math.floor(vp.height);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  const fmt = imgFormat();
  const blob = await canvasToBlob(c, fmt.type, fmt.quality);
  return { blob, ext: fmt.ext };
}

async function saveOneImage(p, tile) {
  busy(`${p}쪽을 이미지로 바꾸는 중…`);
  try {
    const { blob, ext } = await renderPageBlob(p);
    downloadBlob(blob, `${p2iState.baseName}_${String(p).padStart(2, '0')}.${ext}`);
    if (tile) {
      const url = URL.createObjectURL(blob);
      const img = document.createElement('img');
      img.src = url;
      const old = tile.querySelector('img') || tile.querySelector('[style]');
      img.alt = '';
      if (old) old.replaceWith(img);
    }
    toast(`${p}쪽 이미지를 저장했어요`, 'ok');
  } catch (e) {
    console.error(e);
    toast(friendlyError(e, '이미지 변환에 실패했어요'), 'err');
  } finally { unbusy(); }
}

async function downloadAllImages() {
  if (!p2iState.src) return;
  busy('이미지를 만드는 중…');
  const bar = $('#p2i-progress'), barInner = $('#p2i-bar'), barText = $('#p2i-progress-text');
  bar.hidden = false;
  try {
    const zip = new JSZip();
    const fmt = imgFormat();
    for (let p = 1; p <= p2iState.pages; p++) {
      barText.textContent = `${p} / ${p2iState.pages} 쪽`;
      barInner.style.width = `${(p / p2iState.pages) * 100}%`;
      await tick();
      const { blob } = await renderPageBlob(p);
      zip.file(`${p2iState.baseName}_${String(p).padStart(2, '0')}.${fmt.ext}`, blob);
    }
    const blob = await zip.generateAsync({ type: 'blob' });
    downloadBlob(blob, `${p2iState.baseName}_이미지_${stamp()}.zip`);
    toast(`${p2iState.pages}쪽을 ZIP으로 저장했어요`, 'ok', 3200);
  } catch (e) {
    console.error(e);
    toast(friendlyError(e, '변환에 실패했어요'), 'err', 4200);
  } finally {
    unbusy();
    setTimeout(() => { bar.hidden = true; barInner.style.width = '0'; }, 1200);
  }
}

/* ================= 압축 · 워터마크 ================= */
const cmpState = { src: null, file: null };

function initCompress() {
  $('#file-compress').addEventListener('change', async e => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    busy('PDF를 읽는 중…');
    try {
      if (cmpState.src) await cmpState.src.close();
      cmpState.src = await PdfSource.open(f);
      cmpState.file = f;
      $('#compress-body').hidden = false;
      drawWmPreview();
    } catch (err) {
      console.error(err);
      toast(friendlyError(err, 'PDF를 읽지 못했어요'), 'err', 4000);
    } finally { unbusy(); }
  });

  $$('.tab').forEach(t => t.addEventListener('click', () => {
    $$('.tab').forEach(x => x.classList.toggle('is-active', x === t));
    $$('.tab-panel').forEach(p => { p.hidden = p.dataset.panel !== t.dataset.tab; });
    if (t.dataset.tab === 'watermark') drawWmPreview();
  }));

  $('#btn-cmp-run').addEventListener('click', runCompress);
  $('#btn-wm-run').addEventListener('click', runWatermark);

  let wmTimer = 0;
  ['wm-text', 'wm-color', 'wm-opacity', 'wm-size', 'wm-angle', 'wm-layout'].forEach(id => {
    const el = document.getElementById(id);
    el?.addEventListener('input', () => {
      clearTimeout(wmTimer);
      wmTimer = setTimeout(drawWmPreview, 120);
    });
  });
  window.addEventListener('resize', () => { clearTimeout(wmTimer); wmTimer = setTimeout(drawWmPreview, 200); });
}

async function runCompress() {
  if (!cmpState.src) { toast('PDF를 먼저 선택해 주세요'); return; }
  const q = Number($('#cmp-quality').value);
  const scale = Number($('#cmp-scale').value);
  busy('용량을 줄이는 중…');
  try {
    const { PDFDocument } = PDFLIB();
    const out = await PDFDocument.create();
    const total = cmpState.src.pageCount;
    for (let p = 1; p <= total; p++) {
      $('#busy-text').textContent = `압축 중… ${p} / ${total}쪽`;
      await tick();
      const page = await cmpState.src.page(p);
      const vp = page.getViewport({ scale });
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.floor(vp.width));
      c.height = Math.max(1, Math.floor(vp.height));
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      const blob = await canvasToBlob(c, 'image/jpeg', q);
      const embed = await out.embedJpg(await blob.arrayBuffer());
      const vp1 = page.getViewport({ scale: 1 });
      const newPage = out.addPage([vp1.width, vp1.height]);
      newPage.drawImage(embed, { x: 0, y: 0, width: vp1.width, height: vp1.height });
    }
    out.setProducer('새로고침PDF');
    const bytes = await out.save();
    const before = cmpState.file.size, after = bytes.length;
    downloadBlob(new Blob([bytes], { type: 'application/pdf' }), `${baseName(cmpState.file.name)}_압축_${stamp()}.pdf`);
    if (after < before * 0.97) {
      const pct = Math.round((1 - after / before) * 100);
      toast(`압축 완료 ${fmtBytes(before)} → ${fmtBytes(after)} (${pct}% 감소)`, 'ok', 4200);
    } else {
      toast(`이 PDF는 이미 가벼워서 줄지 않았어요 (${fmtBytes(before)} → ${fmtBytes(after)}). 스캔본에 효과가 커요.`, '', 4600);
    }
  } catch (e) {
    console.error(e);
    toast(friendlyError(e, '압축에 실패했어요'), 'err', 4200);
  } finally { unbusy(); }
}

/* ---- 워터마크 ---- */
const wm = () => ({
  text: $('#wm-text').value || '대외비',
  color: $('#wm-color').value,
  opacity: Number($('#wm-opacity').value) / 100,
  size: Number($('#wm-size').value),
  angle: Number($('#wm-angle').value),
  layout: $('#wm-layout').value,
});

/** 워터마크 문구를 회전시킨 투명 PNG 캔버스 */
async function watermarkCanvas(opts, k = 4) {
  await ensureFonts();
  const { text, color, opacity, size, angle } = opts;
  const measure = document.createElement('canvas').getContext('2d');
  measure.font = `700 ${size}px ${CANVAS_FONT}`;
  const w = Math.max(10, measure.measureText(text).width);
  const h = size * 1.35;
  const pad = size * 0.15;
  const cw = w + pad * 2, ch = h + pad * 2;

  const base = document.createElement('canvas');
  base.width = Math.ceil(cw * k);
  base.height = Math.ceil(ch * k);
  const bctx = base.getContext('2d');
  bctx.setTransform(k, 0, 0, k, 0, 0);
  bctx.font = `700 ${size}px ${CANVAS_FONT}`;
  bctx.fillStyle = color;
  bctx.globalAlpha = opacity;
  bctx.textBaseline = 'middle';
  bctx.fillText(text, pad, ch / 2);

  const rad = angle * Math.PI / 180;
  const cos = Math.abs(Math.cos(rad)), sin = Math.abs(Math.sin(rad));
  const rw = cw * cos + ch * sin, rh = cw * sin + ch * cos;
  const out = document.createElement('canvas');
  out.width = Math.ceil(rw * k);
  out.height = Math.ceil(rh * k);
  const octx = out.getContext('2d');
  octx.translate(out.width / 2, out.height / 2);
  octx.rotate(-rad);
  octx.drawImage(base, -base.width / 2, -base.height / 2);
  return { canvas: out, wPt: rw, hPt: rh };
}

async function drawWmPreview() {
  const c = $('#wm-preview');
  if (!c || !cmpState.src) return;
  const parentW = c.parentElement.clientWidth - 28;
  const vpW = 595, vpH = 842;
  const scale = Math.max(0.15, Math.min(1.2, parentW / vpW));
  c.width = Math.floor(vpW * scale);
  c.height = Math.floor(vpH * scale);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);

  const page = await cmpState.src.render(1, scale);
  ctx.drawImage(page, 0, 0, c.width, c.height);

  const opts = wm();
  const { canvas } = await watermarkCanvas(opts, 2);
  const wPt = (canvas.width / 2), hPt = (canvas.height / 2);
  const positions = wmPositions(opts.layout, vpW, vpH, wPt, hPt);
  ctx.globalAlpha = 1;
  positions.forEach(({ x, y }) => ctx.drawImage(canvas, x * scale, y * scale, wPt * scale, hPt * scale));
}

function wmPositions(layout, VW, VH, wPt, hPt) {
  const out = [];
  if (layout === 'tile') {
    const cols = 2, rows = 3;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        out.push({
          x: (c + 0.5) * (VW / cols) - wPt / 2,
          y: (r + 0.5) * (VH / rows) - hPt / 2,
        });
      }
    }
  } else {
    out.push({ x: (VW - wPt) / 2, y: (VH - hPt) / 2 });
  }
  return out;
}

async function runWatermark() {
  if (!cmpState.src) { toast('PDF를 먼저 선택해 주세요'); return; }
  busy('워터마크를 넣는 중…');
  try {
    const { PDFDocument, degrees } = PDFLIB();
    const opts = wm();
    const { canvas, wPt, hPt } = await watermarkCanvas(opts, 4);
    const pngBytes = await new Promise(res => canvas.toBlob(async b => res(new Uint8Array(await b.arrayBuffer())), 'image/png'));
    const doc = await loadPdfLibDoc(cmpState.src);
    const pages = doc.getPages();

    for (const page of pages) {
      const size = page.getSize();
      const rot = ((page.getRotation().angle % 360) + 360) % 360;
      const { VW, VH } = visualSize(rot, size.width, size.height);
      const img = await doc.embedPng(pngBytes);
      const positions = wmPositions(opts.layout, VW, VH, wPt, hPt);
      for (const pos of positions) {
        // 표시 좌표(좌상단) → PDF 좌표(회전 반영)
        const nx = pos.x / VW, ny = pos.y / VH;
        const nw = wPt / VW, nh = hPt / VH;
        const anchor = visualToPdf(rot, size.width, size.height, nx, ny + nh);
        page.drawImage(img, {
          x: anchor.x, y: anchor.y, width: wPt, height: hPt, rotate: degrees(rot),
        });
      }
    }
    doc.setProducer('새로고침PDF');
    const bytes = await doc.save();
    downloadBlob(new Blob([bytes], { type: 'application/pdf' }), `${baseName(cmpState.file.name)}_워터마크_${stamp()}.pdf`);
    toast('워터마크를 넣었어요', 'ok');
  } catch (e) {
    console.error(e);
    toast(friendlyError(e, '워터마크에 실패했어요'), 'err', 4200);
  } finally { unbusy(); }
}

/* ================= 등록 ================= */
export function initTools() {
  initMerge();
  initSplit();
  initImg2Pdf();
  initPdf2Img();
  initCompress();
}
