/* ===== 공통 UI 유틸 ===== */

export const isMobile = () => window.matchMedia('(max-width: 719px)').matches;

export function $(sel, root = document) { return root.querySelector(sel); }
export function $$(sel, root = document) { return [...root.querySelectorAll(sel)]; }

export function fmtBytes(n) {
  if (!n || n < 0) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0, v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${u[i]}`;
}

let toastTimer = 0;
export function toast(msg, kind = '', ms = 2600) {
  const wrap = $('#toast-wrap');
  if (!wrap) return;
  [...wrap.children].forEach(c => c.remove());   // 한 번에 하나만
  const el = document.createElement('div');
  el.className = `toast ${kind}`.trim();
  el.textContent = msg;
  wrap.appendChild(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.style.transition = 'opacity .25s, transform .25s';
    el.style.opacity = '0';
    el.style.transform = 'translateY(6px)';
    setTimeout(() => el.remove(), 260);
  }, ms);
}

export function busy(text = '처리 중…') {
  const el = $('#busy');
  $('#busy-text').textContent = text;
  el.hidden = false;
}
export function unbusy() { $('#busy').hidden = true; }

export async function withBusy(text, fn) {
  busy(text);
  try { return await fn(); }
  finally { unbusy(); }
}

/** 다음 프레임까지 대기 (UI 갱신) */
export const tick = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // iOS는 조금 늦게 해제해야 저장이 된다
  setTimeout(() => URL.revokeObjectURL(url), 20000);
}

export function baseName(name = 'document') {
  return String(name).replace(/\.(pdf|jpe?g|png|webp)$/i, '').trim() || 'document';
}

export function stamp() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

export function uid() {
  return 'i' + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
}

/* ---- 바텀시트 열기/닫기 ---- */
const sheetStack = [];
export function openSheet(id) {
  const sheet = document.getElementById(id);
  if (!sheet) return;
  $('#sheet-backdrop').hidden = false;
  sheet.hidden = false;
  sheetStack.push(id);
  document.body.classList.add('no-scroll');
}
export function closeSheet(id) {
  const sid = id || sheetStack[sheetStack.length - 1];
  const sheet = sid && document.getElementById(sid);
  if (sheet) sheet.hidden = true;
  const i = sheetStack.indexOf(sid);
  if (i >= 0) sheetStack.splice(i, 1);
  if (!sheetStack.length) {
    $('#sheet-backdrop').hidden = true;
    document.body.classList.remove('no-scroll');
  }
}
export function initSheets() {
  const bd = $('#sheet-backdrop');
  if (bd) bd.addEventListener('click', () => closeSheet());
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && sheetStack.length) closeSheet();
  });
}

/* ---- 파일 선택 헬퍼 ---- */
export function pickFiles(accept, multiple) {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    if (multiple) input.multiple = true;
    input.style.position = 'fixed';
    input.style.left = '-9999px';
    document.body.appendChild(input);
    input.addEventListener('change', () => {
      const files = [...input.files];
      input.remove();
      resolve(files);
    });
    input.click();
  });
}

export function readFileAsArrayBuffer(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = () => reject(fr.error);
    fr.readAsArrayBuffer(file);
  });
}

export function readFileAsDataURL(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(file);
  });
}

export function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('이미지를 읽을 수 없어요'));
    img.src = src;
  });
}

/**
 * 오류 메시지를 사용자 언어로 정리
 */
export function friendlyError(err, fallback = '작업을 마치지 못했어요') {
  const raw = (err && (err.message || err.toString())) || '';
  if (/password|encrypt/i.test(raw)) return '암호가 걸린 PDF예요. 암호를 풀고 다시 시도해 주세요.';
  if (/Invalid PDF|No PDF header|Failed to parse/i.test(raw)) return 'PDF 파일을 읽을 수 없어요. 다른 파일로 시도해 주세요.';
  if (/memory|allocation/i.test(raw)) return '파일이 너무 커서 기기 메모리가 부족해요. 페이지를 나눠서 시도해 주세요.';
  return `${fallback}${raw ? ` (${raw.slice(0, 90)})` : ''}`;
}

/** 파일 크기 0 체크 등 공통 검증 */
export function assertFiles(files, { pdf = false } = {}) {
  const valid = files.filter(f => {
    if (pdf) return f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
    return f.type.startsWith('image/') || /\.(jpe?g|png|webp|bmp)$/i.test(f.name);
  });
  return valid;
}
