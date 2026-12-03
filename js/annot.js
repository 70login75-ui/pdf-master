/* ===== 주석(글자·가리기·펜·서명·도장) 렌더링과 좌표 변환 ===== */

export const CANVAS_FONT = "'PretendardCanvas','Apple SD Gothic Neo','Malgun Gothic','Noto Sans KR','Noto Sans CJK KR',system-ui,sans-serif";

export async function ensureFonts() {
  if (!document.fonts) return;
  try {
    await Promise.all([
      document.fonts.load('400 20px PretendardCanvas'),
      document.fonts.load('700 20px PretendardCanvas'),
    ]);
    await document.fonts.ready;
  } catch (_) { /* 글꼴이 없으면 시스템 글꼴로 */ }
}

const PALETTE = ['#111827', '#EA580C', '#0D9488', '#2563EB', '#DC2626', '#CA8A04'];
export { PALETTE };

/* ---------- 좌표 ---------- */
export function visualSize(rot, W, H) {
  const r = ((rot % 360) + 360) % 360;
  return (r === 90 || r === 270) ? { VW: H, VH: W } : { VW: W, VH: H };
}

/** 표시 좌표(0~1, 좌상단 기준) → PDF 좌표(pt, 좌하단 기준) */
export function visualToPdf(rot, W, H, ux, uy) {
  const r = ((rot % 360) + 360) % 360;
  const { VW, VH } = visualSize(r, W, H);
  const vx = ux * VW, vy = uy * VH;
  switch (r) {
    case 90: return { x: vy, y: vx };
    case 180: return { x: W - vx, y: vy };
    case 270: return { x: W - vy, y: H - vx };
    default: return { x: vx, y: H - vy };
  }
}

/** 90° 시계방향 회전 시 주석 사각형을 새 표시 좌표로 이동 */
export function rotateItemCW(item) {
  const { nx, ny, nw, nh } = item;
  return { ...item, nx: 1 - (ny + nh), ny: nx, nw: nh, nh: nw, angle: ((item.angle || 0) - 90) % 360 };
}

/* ---------- 글자 배치 ---------- */
let scratchCtx = null;
function measureCtx() {
  if (!scratchCtx) scratchCtx = document.createElement('canvas').getContext('2d');
  return scratchCtx;
}

export function textLayout(item) {
  const size = item.size || 18;
  const weight = item.bold ? 700 : 400;
  const ctx = measureCtx();
  ctx.font = `${weight} ${size}px ${CANVAS_FONT}`;
  const lines = String(item.text ?? '').split('\n');
  const widths = lines.map(t => ctx.measureText(t || ' ').width);
  const pad = Math.max(1.5, size * 0.16);
  const lineH = size * 1.3;
  const wPt = Math.max(size * 0.6, Math.max(...widths, 0)) + pad * 2;
  const hPt = Math.max(lineH, lines.length * lineH) + pad * 2;
  return { lines, widths, pad, lineH, wPt, hPt, size, weight };
}

/* ---------- 내용 캔버스 ---------- */
function contentCanvas(item, wPt, hPt, k) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(wPt * k));
  canvas.height = Math.max(1, Math.round(hPt * k));
  const ctx = canvas.getContext('2d');
  ctx.setTransform(k, 0, 0, k, 0, 0);   // pt 단위로 그린다
  ctx.globalAlpha = item.opacity ?? 1;

  if (item.type === 'text') {
    const L = textLayout(item);
    ctx.fillStyle = item.color || '#111827';
    ctx.textBaseline = 'alphabetic';
    ctx.font = `${L.weight} ${L.size}px ${CANVAS_FONT}`;
    L.lines.forEach((line, i) => {
      ctx.fillText(line, L.pad, L.pad + L.size * 1.02 + i * L.lineH);
    });
  } else if (item.type === 'rect') {
    ctx.fillStyle = item.fill || '#FFFFFF';
    ctx.fillRect(0, 0, wPt, hPt);
  } else if (item.type === 'ink') {
    const pts = item.points || [];
    if (pts.length) {
      ctx.strokeStyle = item.color || '#111827';
      ctx.lineWidth = item.width || 2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (item.mode === 'highlight') {
        ctx.globalCompositeOperation = 'multiply';
        ctx.globalAlpha = item.opacity ?? 0.38;
      }
      ctx.beginPath();
      pts.forEach(([x, y], i) => {
        const px = x * wPt, py = y * hPt;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      });
      if (pts.length === 1) {
        ctx.lineTo(pts[0][0] * wPt + 0.1, pts[0][1] * hPt + 0.1);
      }
      ctx.stroke();
    }
  } else if (item.type === 'image') {
    if (item._img && item._img.complete) {
      ctx.drawImage(item._img, 0, 0, wPt, hPt);
    }
  }
  return canvas;
}

/** 주석 하나를 캔버스로 (angle 반영, bbox 크기) */
export function itemCanvas(item, VW, VH, k) {
  const bw = Math.max(0.5, item.nw * VW);
  const bh = Math.max(0.5, item.nh * VH);
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(bw * k));
  out.height = Math.max(1, Math.round(bh * k));
  const ctx = out.getContext('2d');
  const angle = ((item.angle || 0) % 360 + 360) % 360;
  if (angle !== 0) {
    const swap = Math.round(angle / 90) % 2 === 1;
    const cw = swap ? bh : bw, ch = swap ? bw : bh;
    const inner = contentCanvas(item, cw, ch, k);
    ctx.translate(out.width / 2, out.height / 2);
    ctx.rotate(-angle * Math.PI / 180);   // 캔버스는 y축이 아래 → 부호 반전
    ctx.drawImage(inner, -inner.width / 2, -inner.height / 2);
  } else {
    const inner = contentCanvas(item, bw, bh, k);
    ctx.drawImage(inner, 0, 0);
  }
  return out;
}

/* 스프라이트 캐시 (드래그 중 재렌더 방지) */
const spriteCache = new Map();
export function sprite(item, VW, VH, k) {
  const key = `${item.id}|${item.__rev || 0}|${k.toFixed(3)}|${VW.toFixed(1)}|${VH.toFixed(1)}`;
  let s = spriteCache.get(key);
  if (!s) {
    s = itemCanvas(item, VW, VH, k);
    if (spriteCache.size > 40) spriteCache.clear();
    spriteCache.set(key, s);
  }
  return s;
}
export function bumpRev(item) { item.__rev = (item.__rev || 0) + 1; }

/* ---------- 화면 오버레이 그리기 ---------- */
export function paintOverlay(ctx, items, VW, VH, k, opts = {}) {
  const { selectedId, liveStroke, showSelection = true, color = '#0D9488' } = opts;
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);

  for (const it of items) {
    const s = sprite(it, VW, VH, k);
    ctx.drawImage(s, it.nx * VW * k, it.ny * VH * k, it.nw * VW * k, it.nh * VH * k);
  }

  if (liveStroke && liveStroke.points && liveStroke.points.length) {
    ctx.strokeStyle = liveStroke.color;
    ctx.lineWidth = Math.max(1, liveStroke.width * k);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.globalAlpha = liveStroke.mode === 'highlight' ? 0.4 : 1;
    ctx.beginPath();
    liveStroke.points.forEach(([x, y], i) => {
      const px = x * VW * k, py = y * VH * k;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    });
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  if (liveStroke && liveStroke.box) {
    const { x, y, w, h } = liveStroke.box;
    ctx.fillStyle = liveStroke.color;
    ctx.globalAlpha = 0.9;
    ctx.fillRect(x * VW * k, y * VH * k, w * VW * k, h * VH * k);
    ctx.globalAlpha = 1;
  }

  const sel = showSelection && selectedId ? items.find(i => i.id === selectedId) : null;
  if (sel) {
    const x = sel.nx * VW * k, y = sel.ny * VH * k;
    const w = sel.nw * VW * k, h = sel.nh * VH * k;
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1.5, k * 1.2);
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(x, y, w, h);
    ctx.setLineDash([]);
    const hs = Math.max(9, k * 7);
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1.5, k * 1.1);
    ctx.beginPath();
    ctx.arc(x + w, y + h, hs / 2, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();
  }
  ctx.restore();
}

/* ---------- PDF에 얹기 ---------- */
/**
 * pdf-lib 페이지에 주석 얹기
 * @param {PDFDocument} pdfDoc
 * @param {PDFPage} page
 * @param {Array} items
 * @param {number} W 회전 전 페이지 폭, H 높이
 * @param {number} rot 표시 회전
 */
export async function drawItemsOnPage(pdfDoc, page, items, W, H, rot) {
  const { degrees } = window.PDFLib;
  const { VW, VH } = visualSize(rot, W, H);
  for (const item of items) {
    const k = item.type === 'image' ? 3 : 4.2;      // pt당 픽셀 (약 300dpi)
    const canvas = itemCanvas(item, VW, VH, k);
    const png = await pdfDoc.embedPng(canvasPngBytes(canvas));
    const width = item.nw * VW;
    const height = item.nh * VH;
    const anchor = visualToPdf(rot, W, H, item.nx, item.ny + item.nh);
    page.drawImage(png, {
      x: anchor.x, y: anchor.y, width, height,
      rotate: degrees(rot),
    });
  }
}

export function canvasPngBytes(canvas) {
  const dataUrl = canvas.toDataURL('image/png');
  const bin = atob(dataUrl.split(',')[1]);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** 스캔본 같은 표시용 페이지 배경에 주석 얹어 미리보기 */
export function paintItemsOnCanvas(ctx, items, VW, VH, k) {
  for (const it of items) {
    const s = sprite(it, VW, VH, k);
    ctx.drawImage(s, it.nx * VW * k, it.ny * VH * k, it.nw * VW * k, it.nh * VH * k);
  }
}
