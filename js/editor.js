/* ===== PDF 편집 화면 ===== */
import {
  PdfSource, loadPdfLibDoc, PDFLIB, thumbnail,
} from './pdfio.js';
import {
  ensureFonts, textLayout, paintOverlay, drawItemsOnPage, sprite, bumpRev,
  visualSize, rotateItemCW, CANVAS_FONT, PALETTE,
} from './annot.js';
import {
  $, $$, toast, busy, unbusy, downloadBlob, baseName, stamp, uid, openSheet, closeSheet,
  readFileAsDataURL, loadImage, friendlyError, tick,
} from './ui.js';

const state = {
  src: null,
  fileName: '문서.pdf',
  pages: [],       // {srcIndex:1-based, rotation:0, blank:{w,h}|null}
  items: [],       // 페이지별 주석 배열 (pages와 같은 인덱스)
  current: 0,
  tool: 'select',
  selectedId: null,
  history: [],
  scale: 1,
  pendingText: null,
  thumbCache: new Map(),
};

let els = {};
const DPR = () => Math.min(window.devicePixelRatio || 1, 2);

export function initEditor() {
  els = {
    view: $('#view-editor'),
    stage: $('#ed-stage'),
    pagebox: $('#ed-pagebox'),
    canvas: $('#ed-canvas'),
    overlay: $('#ed-overlay'),
    pages: $('#ed-pages'),
    empty: $('#ed-empty'),
    filename: $('#ed-filename'),
    pageinfo: $('#ed-pageinfo'),
    props: $('#ed-props'),
    loading: $('#ed-loading'),
  };
  els.fileInput = $('#file-editor');
  window.__pdfmState = state;   // 자동 점검용 (읽기 전용)

  els.fileInput.addEventListener('change', e => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) openFile(f);
  });

  els.pages.addEventListener('click', onPagesClick);
  els.overlay.addEventListener('pointerdown', onPointerDown);
  els.overlay.addEventListener('pointermove', onPointerMove);
  els.overlay.addEventListener('pointerup', onPointerUp);
  els.overlay.addEventListener('pointercancel', onPointerUp);
  $('#ed-save').addEventListener('click', exportPdf);
  $$('.tool-btn', els.view).forEach(btn => {
    btn.addEventListener('click', () => onToolButton(btn.dataset.tool));
  });

  // 텍스트 시트
  $('#txt-apply').addEventListener('click', applyText);
  $('#txt-cancel').addEventListener('click', () => { state.pendingText = null; closeSheet('sheet-text'); });
  $('#txt-size').addEventListener('input', e => { $('#txt-size-val').textContent = e.target.value; });
  $('#txt-bold').addEventListener('click', e => {
    const on = e.currentTarget.getAttribute('aria-pressed') === 'true';
    e.currentTarget.setAttribute('aria-pressed', String(!on));
  });
  $$('.quick-insert button').forEach(b => b.addEventListener('click', () => {
    const ta = $('#txt-input');
    const kind = b.dataset.quick;
    let s = '';
    if (kind === 'date') {
      const d = new Date();
      s = `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일`;
    } else if (kind === 'sign') s = '(서명)';
    else if (kind === 'confirm') s = '확인필';
    ta.value = ta.value ? `${ta.value} ${s}` : s;
    ta.focus();
  }));

  // 서명 시트
  initSignPad();
  window.addEventListener('resize', () => {
    if (!state.src) return;
    clearTimeout(initEditor._rz);
    initEditor._rz = setTimeout(() => renderCurrent(), 180);
  });
}

/* ---------------- 파일 열기 ---------------- */
export async function openEditorFile(file) {
  if (!file) return;
  await openFile(file);
}

async function openFile(file) {
  if (!/pdf$/i.test(file.type) && !/\.pdf$/i.test(file.name)) {
    toast('PDF 파일만 편집할 수 있어요', 'err');
    return;
  }
  busy('PDF를 불러오는 중…');
  try {
    if (state.src) await state.src.close();
    await ensureFonts();
    const src = await PdfSource.open(file);
    state.src = src;
    state.fileName = file.name;
    state.pages = Array.from({ length: src.pageCount }, (_, i) => ({
      srcIndex: i + 1, rotation: 0, blank: null,
    }));
    state.items = state.pages.map(() => []);
    state.current = 0;
    state.selectedId = null;
    state.history = [];
    state.thumbCache.clear();
    els.empty.hidden = true;
    els.pagebox.hidden = false;
    els.filename.textContent = file.name;
    setTool('select');
    await renderCurrent();
    renderPageStrip();
  } catch (e) {
    console.error(e);
    toast(friendlyError(e, 'PDF를 열지 못했어요'), 'err', 4200);
  } finally {
    unbusy();
  }
}

/** 다른 모듈에서 편집기로 파일을 넘길 때 */
export async function openInEditor(files) {
  const file = files[0];
  if (!file) return;
  await openFile(file);
}

/* ---------------- 표시 ---------------- */
function visualDims(page) {
  if (page.blank) return { VW: page.blank.w, VH: page.blank.h, W: page.blank.w, H: page.blank.h, rot: 0 };
  const info = page._info;
  const { VW, VH } = visualSize(info.rotation + page.rotation, info.baseWidth, info.baseHeight);
  return { VW, VH, W: info.baseWidth, H: info.baseHeight, rot: ((info.rotation + page.rotation) % 360 + 360) % 360 };
}

async function pageInfoFor(idx) {
  const p = state.pages[idx];
  if (!p) return null;
  if (p.blank) return { rotation: 0, baseWidth: p.blank.w, baseHeight: p.blank.h };
  if (!p._info) p._info = await state.src.pageInfo(p.srcIndex);
  return p._info;
}

let renderSeq = 0;
let renderTask = null;

async function renderCurrent() {
  if (!state.src || !state.pages.length) return;
  const mySeq = ++renderSeq;
  if (renderTask) {
    try { renderTask.cancel(); } catch (_) {}
    renderTask = null;
  }
  const idx = state.current;
  const page = state.pages[idx];
  const info = await pageInfoFor(idx);
  const dims = visualDims(page);

  const stageW = Math.max(180, els.stage.clientWidth - 24);
  const stageH = Math.max(200, els.stage.clientHeight - 32);
  const isNarrow = window.matchMedia('(max-width: 719px)').matches;
  let scale = stageW / dims.VW;
  if (!isNarrow) scale = Math.min(scale, stageH / dims.VH);
  scale = Math.max(0.12, Math.min(scale, 3));
  state.scale = scale;
  state.dims = dims;

  const cssW = Math.max(120, Math.round(dims.VW * scale));
  const cssH = Math.max(120, Math.round(dims.VH * scale));

  const canvas = els.canvas;
  canvas.style.width = `${cssW}px`;
  canvas.style.height = `${cssH}px`;
  canvas.width = Math.round(cssW * DPR());
  canvas.height = Math.round(cssH * DPR());

  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  els.loading.hidden = false;
  try {
    if (!page.blank) {
      const pdfjsPage = await state.src.page(page.srcIndex);
      const viewport = pdfjsPage.getViewport({ scale: scale * DPR(), rotation: dims.rot });
      const task = pdfjsPage.render({ canvasContext: ctx, viewport });
      renderTask = task;
      try {
        await task.promise;
      } catch (e) {
        if (e && e.name !== 'RenderingCancelledException') throw e;
      } finally {
        if (renderTask === task) renderTask = null;
      }
    }
  } catch (e) {
    console.error(e);
    toast(friendlyError(e, '페이지를 그리지 못했어요'), 'err');
  } finally {
    els.loading.hidden = true;
  }
  if (mySeq !== renderSeq) return;

  els.pagebox.style.width = `${cssW}px`;
  els.pagebox.style.height = `${cssH}px`;

  const ov = els.overlay;
  ov.style.width = `${cssW}px`;
  ov.style.height = `${cssH}px`;
  ov.width = Math.round(cssW * DPR());
  ov.height = Math.round(cssH * DPR());

  els.pageinfo.textContent = `${idx + 1} / ${state.pages.length} 페이지`;
  paint();
  highlightStrip();
}

function paint() {
  const dims = state.dims;
  if (!dims) return;
  const ov = els.overlay;
  const k = ov.width / dims.VW;
  const items = state.items[state.current] || [];
  paintOverlay(ov.getContext('2d'), items, dims.VW, dims.VH, k, {
    selectedId: state.selectedId,
    liveStroke: state.live,
  });
}

/* ---------------- 페이지 스트립 ---------------- */
async function renderPageStrip() {
  const wrap = els.pages;
  wrap.innerHTML = '';
  for (let i = 0; i < state.pages.length; i++) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'page-chip' + (i === state.current ? ' is-current' : '');
    chip.dataset.idx = String(i);
    chip.innerHTML = `
      <span class="pc-no">${i + 1}</span>
      <span class="pc-ops">
        <span class="pc-op" data-op="up" title="위로 이동">↑</span>
        <span class="pc-op" data-op="down" title="아래로 이동">↓</span>
        <span class="pc-op" data-op="rotate" title="90° 회전">⟳</span>
        <span class="pc-op" data-op="delete" title="페이지 삭제">✕</span>
      </span>`;
    wrap.appendChild(chip);
    queueThumb(chip, i);
  }
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'page-add';
  add.innerHTML = '<span>＋<br>빈 페이지</span>';
  add.dataset.addPage = '1';
  wrap.appendChild(add);
  highlightStrip();
}

function queueThumb(chip, idx) {
  const key = thumbKey(idx);
  const cached = state.thumbCache.get(key);
  if (cached) {
    chip.style.backgroundImage = `url(${cached})`;
    chip.style.backgroundSize = 'contain';
    chip.style.backgroundPosition = 'top center';
    return;
  }
  const run = async () => {
    try {
      const page = state.pages[idx];
      let url;
      if (page.blank) {
        url = blankThumb();
      } else {
        const info = await pageInfoFor(idx);
        const rot = ((info.rotation + page.rotation) % 360 + 360) % 360;
        url = await thumbWithRotation(state.src, page.srcIndex, rot, 96);
      }
      state.thumbCache.set(key, url);
      chip.style.backgroundImage = `url(${url})`;
      chip.style.backgroundSize = 'contain';
      chip.style.backgroundPosition = 'top center';
      const no = chip.querySelector('.pc-no');
      if (no) chip.appendChild(no);
    } catch (e) { /* 썸네일 실패는 무시 */ }
  };
  setTimeout(run, 30 + idx * 60);
}

function thumbKey(idx) {
  const p = state.pages[idx];
  return p.blank ? `blank${idx}` : `${p.srcIndex}:${p.rotation}`;
}

function blankThumb() {
  const c = document.createElement('canvas');
  c.width = 96; c.height = 136;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  ctx.strokeStyle = '#E2E8F0'; ctx.strokeRect(1, 1, c.width - 2, c.height - 2);
  return c.toDataURL('image/png');
}

async function thumbWithRotation(src, pageNo, rot, maxWidth) {
  const page = await src.page(pageNo);
  const vp1 = page.getViewport({ scale: 1, rotation: rot });
  const scale = Math.min(maxWidth / vp1.width, maxWidth / vp1.height, 2);
  const view = page.getViewport({ scale, rotation: rot });
  const c = document.createElement('canvas');
  c.width = Math.floor(view.width);
  c.height = Math.floor(view.height);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: ctx, viewport: view }).promise;
  return c.toDataURL('image/jpeg', 0.8);
}

function highlightStrip() {
  $$('.page-chip', els.pages).forEach(ch => {
    ch.classList.toggle('is-current', Number(ch.dataset.idx) === state.current);
  });
}

function onPagesClick(e) {
  const add = e.target.closest('[data-add-page]');
  if (add) { addBlankPage(); return; }
  const chip = e.target.closest('.page-chip');
  if (!chip) return;
  const idx = Number(chip.dataset.idx);
  const op = e.target.closest('[data-op]')?.dataset.op;
  if (op) {
    e.stopPropagation();
    pageOp(idx, op);
    return;
  }
  if (idx !== state.current) {
    state.current = idx;
    state.selectedId = null;
    renderCurrent();
  }
}

/* ---------------- 페이지 조작 ---------------- */
function pushHistory() {
  try {
    state.history.push(JSON.stringify({
      items: state.items, pages: state.pages.map(p => ({ ...p, _info: null })),
      current: state.current,
    }));
    if (state.history.length > 30) state.history.shift();
  } catch (_) {}
}

async function undo() {
  const snap = state.history.pop();
  if (!snap) { toast('되돌릴 작업이 없어요'); return; }
  const data = JSON.parse(snap);
  state.items = data.items;
  state.pages = data.pages;
  state.current = Math.min(data.current, state.pages.length - 1);
  state.selectedId = null;
  await hydrateImages();
  await renderCurrent();
  renderPageStrip();
  toast('되돌렸어요');
}

async function hydrateImages() {
  for (const arr of state.items) {
    for (const it of arr) {
      if (it.type === 'image' && !it._img && it.image?.dataURL) {
        try { it._img = await loadImage(it.image.dataURL); } catch (_) {}
      }
    }
  }
}

async function pageOp(idx, op) {
  if (!state.pages.length) return;
  if (op === 'delete') {
    if (state.pages.length <= 1) { toast('페이지가 하나뿐이라 삭제할 수 없어요', 'err'); return; }
    pushHistory();
    state.pages.splice(idx, 1);
    state.items.splice(idx, 1);
    state.current = Math.min(state.current, state.pages.length - 1);
    state.selectedId = null;
    state.thumbCache.clear();
    await renderCurrent();
    renderPageStrip();
    toast('페이지를 삭제했어요');
    return;
  }
  if (op === 'up' && idx > 0) {
    pushHistory();
    [state.pages[idx - 1], state.pages[idx]] = [state.pages[idx], state.pages[idx - 1]];
    [state.items[idx - 1], state.items[idx]] = [state.items[idx], state.items[idx - 1]];
    state.current = idx - 1;
    state.selectedId = null;
    state.thumbCache.clear();
    await renderCurrent();
    renderPageStrip();
    return;
  }
  if (op === 'down' && idx < state.pages.length - 1) {
    pushHistory();
    [state.pages[idx + 1], state.pages[idx]] = [state.pages[idx], state.pages[idx + 1]];
    [state.items[idx + 1], state.items[idx]] = [state.items[idx], state.items[idx + 1]];
    state.current = idx + 1;
    state.selectedId = null;
    state.thumbCache.clear();
    await renderCurrent();
    renderPageStrip();
    return;
  }
  if (op === 'rotate') {
    pushHistory();
    const p = state.pages[idx];
    p.rotation = (p.rotation + 90) % 360;
    if (p.blank) {
      const t = p.blank.w; p.blank.w = p.blank.h; p.blank.h = t;
    }
    state.items[idx] = state.items[idx].map(rotateItemCW);
    state.selectedId = null;
    state.thumbCache.delete(`blank${idx}`);
    await renderCurrent();
    renderPageStrip();
    return;
  }
}

async function addBlankPage() {
  pushHistory();
  const p = state.pages[state.current];
  let w = 595.28, h = 841.89;
  if (p) {
    const info = await pageInfoFor(state.current);
    const dims = visualDims(p);
    w = Math.round(dims.VW * 100) / 100;
    h = Math.round(dims.VH * 100) / 100;
  }
  state.pages.splice(state.current + 1, 0, { srcIndex: null, rotation: 0, blank: { w, h } });
  state.items.splice(state.current + 1, 0, []);
  state.current += 1;
  state.selectedId = null;
  state.thumbCache.clear();
  await renderCurrent();
  renderPageStrip();
  toast('빈 페이지를 추가했어요');
}

/* ---------------- 도구 ---------------- */
function setTool(tool) {
  state.tool = tool;
  $$('.tool-btn', els.view).forEach(b => b.classList.toggle('is-active', b.dataset.tool === tool));
  renderProps();
}

function onToolButton(tool) {
  if (!state.src) { toast('먼저 PDF를 불러와 주세요'); return; }
  if (tool === 'undo') { undo(); return; }
  if (tool === 'delete') {
    if (!state.selectedId) { toast('삭제할 항목을 먼저 선택하세요'); return; }
    pushHistory();
    const arr = state.items[state.current];
    state.items[state.current] = arr.filter(i => i.id !== state.selectedId);
    state.selectedId = null;
    paint(); renderProps();
    toast('삭제했어요');
    return;
  }
  if (tool === 'sign') { openSignSheet(); return; }
  if (tool === 'stamp') { pickStamp(); return; }
  setTool(tool);
  if (tool === 'pen' || tool === 'highlight') toast(tool === 'pen' ? '손가락으로 그려 보세요' : '형광펜으로 칠할 곳을 문질러 보세요');
  if (tool === 'text') toast('글자를 넣을 위치를 눌러 주세요');
  if (tool === 'whiteout') toast('가릴 부분을 드래그하세요');
  if (tool === 'select') { /* nothing */ }
}

function currentColor() {
  return state.tool === 'highlight' ? '#FDE047' : (state.penColor || '#111827');
}

function renderProps() {
  const p = els.props;
  if (!state.src || !['select', 'pen', 'highlight', 'whiteout', 'text'].includes(state.tool)) {
    p.hidden = true; p.innerHTML = ''; return;
  }
  const sel = state.items[state.current]?.find(i => i.id === state.selectedId);
  p.hidden = false;

  if (state.tool === 'select' && sel) {
    if (sel.type === 'text') {
      p.innerHTML = `
        <div class="prop-group">크기 <input type="range" id="pp-size" min="6" max="96" value="${Math.round(sel.size)}"></div>
        <div class="prop-group">색 ${PALETTE.map(c => `<button class="swatch ${c === sel.color ? 'is-active' : ''}" data-color="${c}" style="background:${c}"></button>`).join('')}</div>
        <div class="prop-group"><button class="prop-chip ${sel.bold ? 'is-active' : ''}" id="pp-bold">굵게</button></div>
        <div class="prop-group"><button class="prop-chip" id="pp-dup">복제</button></div>`;
      $('#pp-size')?.addEventListener('input', e => {
        sel.size = Number(e.target.value);
        const L = textLayout(sel);
        sel.nw = L.wPt / state.dims.VW;
        sel.nh = L.hPt / state.dims.VH;
        bumpRev(sel); paint();
      });
      $('#pp-bold')?.addEventListener('click', e => {
        sel.bold = !sel.bold;
        const L = textLayout(sel);
        sel.nw = L.wPt / state.dims.VW; sel.nh = L.hPt / state.dims.VH;
        bumpRev(sel); paint(); renderProps();
      });
      $('#pp-dup')?.addEventListener('click', () => duplicate(sel));
      $$('[data-color]', p).forEach(b => b.addEventListener('click', () => {
        sel.color = b.dataset.color; bumpRev(sel); paint(); renderProps();
      }));
    } else if (sel.type === 'rect') {
      p.innerHTML = `
        <div class="prop-group">색 <button class="swatch ${sel.fill === '#FFFFFF' ? 'is-active' : ''}" data-fill="#FFFFFF" style="background:#fff"></button>
        <button class="swatch ${sel.fill === '#000000' ? 'is-active' : ''}" data-fill="#000000" style="background:#000"></button></div>
        <div class="prop-group"><button class="prop-chip" id="pp-dup">복제</button></div>`;
      $$('[data-fill]', p).forEach(b => b.addEventListener('click', () => {
        sel.fill = b.dataset.fill; bumpRev(sel); paint(); renderProps();
      }));
      $('#pp-dup')?.addEventListener('click', () => duplicate(sel));
    } else {
      p.innerHTML = `<div class="prop-group"><span>${sel.type === 'image' ? '이미지' : '그림'} 선택됨 — 끌어서 옮기고, 오른쪽 아래로 크기 조절</span></div>
        <div class="prop-group"><button class="prop-chip" id="pp-dup">복제</button></div>`;
      $('#pp-dup')?.addEventListener('click', () => duplicate(sel));
    }
    return;
  }

  if (state.tool === 'pen' || state.tool === 'highlight') {
    const colors = state.tool === 'highlight' ? ['#FDE047', '#A7F3D0', '#BFDBFE', '#FBCFE8'] : PALETTE;
    p.innerHTML = `
      <div class="prop-group">색 ${colors.map(c => `<button class="swatch ${c === currentColor() ? 'is-active' : ''}" data-pen="${c}" style="background:${c}"></button>`).join('')}</div>
      <div class="prop-group">굵기 <input type="range" id="pp-width" min="1" max="16" value="${state.penWidth || (state.tool === 'highlight' ? 10 : 2)}"></div>`;
    $$('[data-pen]', p).forEach(b => b.addEventListener('click', () => {
      state.penColor = b.dataset.pen; renderProps();
    }));
    $('#pp-width')?.addEventListener('input', e => { state.penWidth = Number(e.target.value); });
    return;
  }

  if (state.tool === 'whiteout') {
    p.innerHTML = `<div class="prop-group">덮는 색 <button class="swatch ${(state.rectFill || '#FFFFFF') === '#FFFFFF' ? 'is-active' : ''}" data-fill="#FFFFFF" style="background:#fff"></button>
      <button class="swatch ${state.rectFill === '#000000' ? 'is-active' : ''}" data-fill="#000000" style="background:#000"></button></div>
      <div class="prop-group">가릴 부분을 드래그하세요</div>`;
    $$('[data-fill]', p).forEach(b => b.addEventListener('click', () => {
      state.rectFill = b.dataset.fill; renderProps();
    }));
    return;
  }

  if (state.tool === 'text') {
    p.innerHTML = `<div class="prop-group">원하는 위치를 눌러 글자·날짜를 넣으세요</div>`;
    return;
  }

  p.innerHTML = `<div class="prop-group">항목을 눌러 선택하면 옮기고 크기를 조절할 수 있어요</div>`;
}

function duplicate(sel) {
  pushHistory();
  const copy = JSON.parse(JSON.stringify({ ...sel, _img: undefined }));
  copy.id = uid();
  copy.nx = Math.min(0.95 - copy.nw, copy.nx + 0.02);
  copy.ny = Math.min(0.95 - copy.nh, copy.ny + 0.03);
  copy.__rev = 0;
  if (sel._img) copy._img = sel._img;
  state.items[state.current].push(copy);
  state.selectedId = copy.id;
  paint(); renderProps();
}

/* ---------------- 포인터 처리 ---------------- */
let drag = null;

function pointToFrac(e) {
  const r = els.overlay.getBoundingClientRect();
  return {
    x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
    y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)),
  };
}

function hitTest(ux, uy) {
  const arr = state.items[state.current] || [];
  for (let i = arr.length - 1; i >= 0; i--) {
    const it = arr[i];
    if (ux >= it.nx && ux <= it.nx + it.nw && uy >= it.ny && uy <= it.ny + it.nh) return it;
  }
  return null;
}

function onPointerDown(e) {
  if (!state.src) return;
  e.preventDefault();
  const pt = pointToFrac(e);
  const tool = state.tool;

  if (tool === 'select') {
    const sel = state.items[state.current].find(i => i.id === state.selectedId);
    if (sel) {
      const r = els.overlay.getBoundingClientRect();
      const hx = (sel.nx + sel.nw) * r.width, hy = (sel.ny + sel.nh) * r.height;
      const dist = Math.hypot(e.clientX - r.left - hx, e.clientY - r.top - hy);
      if (dist < 20) {
        drag = { mode: 'resize', id: sel.id, start: pt, orig: { ...sel } };
        els.overlay.setPointerCapture(e.pointerId);
        return;
      }
    }
    const hit = hitTest(pt.x, pt.y);
    state.selectedId = hit ? hit.id : null;
    renderProps();
    if (hit) {
      drag = { mode: 'move', id: hit.id, start: pt, orig: { nx: hit.nx, ny: hit.ny } };
      els.overlay.setPointerCapture(e.pointerId);
    }
    paint();
    return;
  }

  if (tool === 'text') {
    state.pendingText = { page: state.current, x: pt.x, y: pt.y };
    $('#txt-input').value = '';
    $('#txt-size').value = 18;
    $('#txt-size-val').textContent = '18';
    $('#txt-bold').setAttribute('aria-pressed', 'false');
    openSheet('sheet-text');
    setTimeout(() => $('#txt-input').focus(), 120);
    return;
  }

  if (tool === 'whiteout') {
    drag = { mode: 'rect', start: pt };
    els.overlay.setPointerCapture(e.pointerId);
    return;
  }

  if (tool === 'pen' || tool === 'highlight') {
    const width = state.penWidth || (tool === 'highlight' ? 10 : 2);
    state.live = {
      points: [[pt.x, pt.y]],
      color: currentColor(),
      width,
      mode: tool === 'highlight' ? 'highlight' : 'pen',
    };
    drag = { mode: 'draw', start: pt };
    els.overlay.setPointerCapture(e.pointerId);
    paint();
  }
}

function onPointerMove(e) {
  if (!drag) return;
  const pt = pointToFrac(e);
  const dims = state.dims;

  if (drag.mode === 'move') {
    const it = state.items[state.current].find(i => i.id === drag.id);
    if (!it) return;
    let nx = drag.orig.nx + (pt.x - drag.start.x);
    let ny = drag.orig.ny + (pt.y - drag.start.y);
    nx = Math.min(1 - it.nw, Math.max(0, nx));
    ny = Math.min(1 - it.nh, Math.max(0, ny));
    it.nx = nx; it.ny = ny;
    paint();
    return;
  }

  if (drag.mode === 'resize') {
    const it = state.items[state.current].find(i => i.id === drag.id);
    if (!it) return;
    const orig = drag.orig;
    let nw = Math.max(0.02, pt.x - orig.nx);
    let nh = Math.max(0.01, pt.y - orig.ny);
    if (it.type === 'image') {
      const ratio = orig.nh / orig.nw;
      nh = nw * ratio;
    }
    if (it.type === 'text') {
      const ratio = nh / Math.max(0.0001, orig.nh);
      const newSize = Math.max(6, Math.min(140, orig.size * ratio));
      if (Math.abs(newSize - it.size) > 0.4) {
        it.size = newSize;
        const L = textLayout(it);
        it.nw = L.wPt / dims.VW;
        it.nh = L.hPt / dims.VH;
        bumpRev(it);
      }
    } else {
      it.nw = Math.min(1 - it.nx, nw);
      it.nh = Math.min(1 - it.ny, nh);
      bumpRev(it);
    }
    paint();
    return;
  }

  if (drag.mode === 'rect') {
    const x = Math.min(drag.start.x, pt.x), y = Math.min(drag.start.y, pt.y);
    state.live = {
      box: { x, y, w: Math.abs(pt.x - drag.start.x), h: Math.abs(pt.y - drag.start.y) },
      color: state.rectFill || '#FFFFFF',
    };
    paint();
    return;
  }

  if (drag.mode === 'draw') {
    if (!state.live || !state.live.points) return;
    state.live.points.push([pt.x, pt.y]);
    paint();
  }
}

function onPointerUp(e) {
  if (!drag) return;
  const dims = state.dims;
  const mode = drag.mode;
  const start = drag.start;
  let pt = pointToFrac(e);

  try { els.overlay.releasePointerCapture(e.pointerId); } catch (_) {}

  if (mode === 'draw') {
    const live = state.live;
    state.live = null;
    if (live && live.points && live.points.length > 1) {
      pushHistory();
      const xs = live.points.map(p => p[0]), ys = live.points.map(p => p[1]);
      const pad = (live.width / 72) * 0.6 / Math.min(dims.VW, dims.VH) + 0.004;
      const x0 = Math.min(...xs) - pad, y0 = Math.min(...ys) - pad;
      const x1 = Math.max(...xs) + pad, y1 = Math.max(...ys) + pad;
      const w = Math.max(0.004, x1 - x0), h = Math.max(0.004, y1 - y0);
      const item = {
        id: uid(), type: 'ink', nx: x0, ny: y0, nw: w, nh: h, angle: 0,
        points: live.points.map(([x, y]) => [(x - x0) / w, (y - y0) / h]),
        color: live.color, width: live.width, mode: live.mode,
        opacity: live.mode === 'highlight' ? 0.38 : 1,
      };
      state.items[state.current].push(item);
    }
    paint();
    return;
  }

  if (mode === 'rect') {
    const live = state.live;
    state.live = null;
    let box = live?.box;
    if (!box) {
      const w = 0.3, h = 0.035;
      box = { x: Math.min(1 - w, Math.max(0, start.x)), y: Math.min(1 - h, Math.max(0, start.y)), w, h };
    }
    if (box.w < 0.01 || box.h < 0.006) {
      box = { x: Math.min(1 - 0.25, Math.max(0, start.x)), y: Math.min(1 - 0.03, Math.max(0, start.y)), w: 0.25, h: 0.03 };
    }
    pushHistory();
    const item = {
      id: uid(), type: 'rect', nx: box.x, ny: box.y, nw: box.w, nh: box.h, angle: 0,
      fill: state.rectFill || '#FFFFFF',
    };
    state.items[state.current].push(item);
    state.selectedId = item.id;
    drag = null;
    setTool('select');
    paint(); renderProps();
    return;
  }

  if (mode === 'move' || mode === 'resize') {
    pushHistory();
  }
  drag = null;
  drag = null;
  paint();
  renderProps();
}

/* ---------------- 글자 넣기 ---------------- */
async function applyText() {
  const text = $('#txt-input').value.trim();
  if (!text) { toast('문구를 입력해 주세요'); return; }
  if (!state.pendingText) { closeSheet('sheet-text'); return; }
  await ensureFonts();
  const { page, x, y } = state.pendingText;
  const size = Number($('#txt-size').value) || 18;
  const color = $('#txt-color').value;
  const bold = $('#txt-bold').getAttribute('aria-pressed') === 'true';
  const item = { id: uid(), type: 'text', text, size, color, bold, angle: 0, nx: 0, ny: 0, nw: 0, nh: 0, opacity: 1 };
  const L = textLayout(item);

  if (page !== state.current) state.current = page;
  const dims = state.dims;
  item.nw = L.wPt / dims.VW;
  item.nh = L.hPt / dims.VH;
  item.nx = Math.min(1 - item.nw, Math.max(0, x - item.nw / 2));
  item.ny = Math.min(1 - item.nh, Math.max(0, y - item.nh / 2));

  pushHistory();
  state.items[state.current].push(item);
  state.selectedId = item.id;
  state.pendingText = null;
  closeSheet('sheet-text');
  setTool('select');
  paint(); renderProps();
  toast('글자를 넣었어요');
}

/* ---------------- 서명 ---------------- */
let signCtx = null, signDrawing = false, signHasInk = false;
let signPos = null;

function initSignPad() {
  const c = $('#sign-pad');
  const dpr = DPR();
  c.width = 700 * dpr / 1.6;
  c.height = 280 * dpr / 1.6;
  signCtx = c.getContext('2d');
  signCtx.lineCap = 'round';
  signCtx.lineJoin = 'round';
  clearSign();

  const pos = e => {
    const r = c.getBoundingClientRect();
    return { x: (e.clientX - r.left) * (c.width / r.width), y: (e.clientY - r.top) * (c.height / r.height) };
  };
  c.addEventListener('pointerdown', e => {
    e.preventDefault();
    c.setPointerCapture(e.pointerId);
    signDrawing = true;
    signPos = pos(e);
    signCtx.strokeStyle = $('#sign-color').value;
    signCtx.lineWidth = Number($('#sign-width').value) * (c.width / 700) * 1.6;
    signCtx.beginPath();
    signCtx.moveTo(signPos.x, signPos.y);
    signCtx.lineTo(signPos.x + 0.1, signPos.y + 0.1);
    signCtx.stroke();
    signHasInk = true;
    $('#sign-guide').hidden = true;
  });
  c.addEventListener('pointermove', e => {
    if (!signDrawing) return;
    e.preventDefault();
    const p = pos(e);
    signCtx.lineTo(p.x, p.y);
    signCtx.stroke();
  });
  const end = e => {
    if (!signDrawing) return;
    signDrawing = false;
    try { c.releasePointerCapture(e.pointerId); } catch (_) {}
  };
  c.addEventListener('pointerup', end);
  c.addEventListener('pointercancel', end);

  $('#sign-clear').addEventListener('click', clearSign);
  $('#sign-cancel').addEventListener('click', () => closeSheet('sheet-sign'));
  $('#sign-apply').addEventListener('click', applySign);
  $('#sign-width').addEventListener('input', () => {
    if (signCtx) signCtx.lineWidth = Number($('#sign-width').value) * (signCtx.canvas.width / 700) * 1.6;
  });
}

function clearSign() {
  const c = $('#sign-pad');
  signCtx.setTransform(1, 0, 0, 1, 0, 0);
  signCtx.clearRect(0, 0, c.width, c.height);
  signHasInk = false;
  $('#sign-guide').hidden = false;
}

function openSignSheet() {
  clearSign();
  openSheet('sheet-sign');
}

async function applySign() {
  if (!signHasInk) { toast('먼저 서명을 그려 주세요'); return; }
  const c = $('#sign-pad');
  const dataURL = cropCanvas(c);
  closeSheet('sheet-sign');
  await placeImageItem(dataURL, 0.34);
}

/** 투명 여백 잘라내기 */
function cropCanvas(src) {
  const ctx = src.getContext('2d');
  const { width, height } = src;
  const data = ctx.getImageData(0, 0, width, height).data;
  let minX = width, minY = height, maxX = 0, maxY = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = data[(y * width + x) * 4 + 3];
      if (a > 12) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (minX > maxX) return src.toDataURL('image/png');
  const pad = Math.round(Math.min(width, height) * 0.03);
  minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
  maxX = Math.min(width - 1, maxX + pad); maxY = Math.min(height - 1, maxY + pad);
  const out = document.createElement('canvas');
  out.width = maxX - minX + 1;
  out.height = maxY - minY + 1;
  out.getContext('2d').drawImage(src, minX, minY, out.width, out.height, 0, 0, out.width, out.height);
  return out.toDataURL('image/png');
}

/* ---------------- 도장/이미지 ---------------- */
async function pickStamp() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/png,image/jpeg,image/webp';
  input.style.position = 'fixed'; input.style.left = '-9999px';
  document.body.appendChild(input);
  input.addEventListener('change', async () => {
    const f = input.files?.[0];
    input.remove();
    if (!f) return;
    const dataURL = await readFileAsDataURL(f);
    await placeImageItem(dataURL, 0.3);
  });
  input.click();
}

async function placeImageItem(dataURL, widthFrac = 0.32) {
  await ensureFonts();
  const img = await loadImage(dataURL);
  const dims = state.dims;
  pushHistory();
  let nw = widthFrac;
  let nh = nw * (img.height / img.width) * (dims.VW / dims.VH);
  if (nh > 0.5) { const f = 0.5 / nh; nh *= f; nw *= f; }
  const item = {
    id: uid(), type: 'image', nx: (1 - nw) / 2, ny: Math.max(0.06, 0.72 - nh / 2),
    nw, nh, angle: 0, opacity: 1,
    image: { dataURL, w: img.width, h: img.height }, _img: img,
  };
  state.items[state.current].push(item);
  state.selectedId = item.id;
  setTool('select');
  paint(); renderProps();
  toast('끌어서 위치를 옮기고, 오른쪽 아래 모서리로 크기를 조절하세요', '', 3400);
}

/* ---------------- 내보내기 ---------------- */
export async function exportPdf() {
  if (!state.src) { toast('먼저 PDF를 불러와 주세요'); return; }
  busy('PDF를 만드는 중…');
  try {
    const { PDFDocument, degrees, rgb } = PDFLIB();
    const srcDoc = await loadPdfLibDoc(state.src);
    const out = await PDFDocument.create();

    for (let i = 0; i < state.pages.length; i++) {
      const p = state.pages[i];
      let page, W, H, rot;
      if (p.blank) {
        page = out.addPage([p.blank.w, p.blank.h]);
        W = p.blank.w; H = p.blank.h; rot = 0;
        page.drawRectangle({ x: 0, y: 0, width: W, height: H, color: rgb(1, 1, 1) });
      } else {
        const [copied] = await out.copyPages(srcDoc, [p.srcIndex - 1]);
        page = copied;
        out.addPage(page);
        const size = page.getSize();
        W = size.width; H = size.height;
        const baseRot = srcDoc.getPage(p.srcIndex - 1).getRotation().angle || 0;
        rot = ((baseRot + p.rotation) % 360 + 360) % 360;
        page.setRotation(degrees(rot));
      }
      const items = state.items[i] || [];
      if (items.length) await drawItemsOnPage(out, page, items, W, H, rot);
    }

    out.setTitle(baseName(state.fileName));
    out.setProducer('새로고침PDF');
    const bytes = await out.save();
    downloadBlob(new Blob([bytes], { type: 'application/pdf' }), `${baseName(state.fileName)}_편집_${stamp()}.pdf`);
    toast('PDF를 저장했어요', 'ok');
  } catch (e) {
    console.error(e);
    toast(friendlyError(e, 'PDF 저장에 실패했어요'), 'err', 4200);
  } finally {
    unbusy();
  }
}
