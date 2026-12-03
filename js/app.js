/* ===== 앱 진입점: 라우팅 · 설치 · 홈 ===== */
import { $, $$, toast, initSheets, openSheet, closeSheet, assertFiles, busy, unbusy } from './ui.js';
import { initEditor, openInEditor } from './editor.js';
import { initTools, addMergeFiles, addImageFiles } from './tools.js';

const routes = {
  home: 'view-home',
  editor: 'view-editor',
  merge: 'view-merge',
  split: 'view-split',
  img2pdf: 'view-img2pdf',
  pdf2img: 'view-pdf2img',
  compress: 'view-compress',
};

let currentRoute = 'home';

function go(name, { push = true } = {}) {
  if (!routes[name]) name = 'home';
  currentRoute = name;
  Object.entries(routes).forEach(([k, id]) => {
    const el = document.getElementById(id);
    if (el) el.hidden = k !== name;
  });
  document.body.classList.toggle('editor-mode', name === 'editor');
  if (push) {
    const hash = name === 'home' ? '#/' : `#/${name}`;
    if (location.hash !== hash) history.replaceState(null, '', hash);
  }
  window.scrollTo({ top: 0 });
  if (name === 'editor') {
    // 화면 크기가 잡힌 뒤 페이지 다시 그리기
    setTimeout(() => window.dispatchEvent(new Event('resize')), 60);
  }
}

function routeFromHash() {
  const h = location.hash.replace(/^#\/?/, '');
  return routes[h] ? h : 'home';
}

/* ---------- 홈에서 파일 열기 ---------- */
async function handleHomeFiles(files) {
  if (!files.length) return;
  const pdfs = assertFiles(files, { pdf: true });
  const imgs = assertFiles(files);
  if (pdfs.length && pdfs.length === files.length) {
    if (pdfs.length === 1) {
      go('editor');
      await openInEditor(pdfs);
    } else {
      go('merge');
      await addMergeFiles(pdfs);
    }
    return;
  }
  if (imgs.length === files.length) {
    go('img2pdf');
    await addImageFiles(imgs);
    return;
  }
  toast('PDF와 사진을 한 번에 섞을 수는 없어요', 'err');
}

/* ---------- PWA 설치 ---------- */
let installPrompt = null;
const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

function initInstall() {
  const btn = $('#btn-install');
  const update = () => {
    if (isStandalone()) { btn.hidden = true; return; }
    btn.hidden = false;
  };
  update();

  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    installPrompt = e;
    update();
  });

  btn.addEventListener('click', async () => {
    if (installPrompt) {
      installPrompt.prompt();
      try {
        const { outcome } = await installPrompt.userChoice;
        if (outcome === 'accepted') toast('앱을 설치했어요', 'ok');
      } catch (_) {}
      installPrompt = null;
      return;
    }
    openSheet('sheet-install');
  });
  $('#install-close').addEventListener('click', () => closeSheet('sheet-install'));
  window.addEventListener('appinstalled', () => {
    installPrompt = null;
    toast('앱 설치가 완료됐어요', 'ok');
    $('#btn-install').hidden = true;
  });
}

/* ---------- 서비스 워커 ---------- */
function initSW() {
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol !== 'https:' && location.hostname !== 'localhost') return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(err => console.warn('SW 등록 실패', err));
  });
}

/* ---------- 글꼴 지연 로드 ---------- */
function loadCanvasFont() {
  if (!document.fonts) return;
  const kick = () => {
    document.fonts.load('700 20px PretendardCanvas').catch(() => {});
  };
  if ('requestIdleCallback' in window) requestIdleCallback(kick, { timeout: 4000 });
  else setTimeout(kick, 2500);
}

/* ---------- 시작 ---------- */
function boot() {
  initSheets();
  initInstall();
  initEditor();
  initTools();
  initSW();

  $$('[data-go]').forEach(btn => btn.addEventListener('click', () => go(btn.dataset.go)));
  $$('[data-nav="home"]').forEach(el => el.addEventListener('click', e => {
    e.preventDefault();
    go('home');
  }));

  $('#file-home').addEventListener('change', async e => {
    const files = [...e.target.files];
    e.target.value = '';
    await handleHomeFiles(files);
  });

  window.addEventListener('hashchange', () => go(routeFromHash(), { push: false }));
  go(routeFromHash(), { push: false });
  loadCanvasFont();
}

document.addEventListener('DOMContentLoaded', boot);
