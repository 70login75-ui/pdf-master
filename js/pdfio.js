/* ===== PDF 읽기(pdf.js) · 쓰기(pdf-lib) 공통 계층 ===== */

const BASE = new URL('../vendor/', import.meta.url);

let pdfjsPromise = null;
export function getPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import(new URL('pdf.min.mjs', BASE).href).then(mod => {
      const pdfjs = mod.default && mod.default.getDocument ? mod.default : mod;
      pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs', BASE).href;
      return pdfjs;
    });
  }
  return pdfjsPromise;
}

export const PDFLIB = () => {
  if (!window.PDFLib) throw new Error('PDF 엔진을 불러오지 못했어요');
  return window.PDFLib;
};

/** 원본 바이트를 보존한 PDF 문서 래퍼 */
export class PdfSource {
  constructor(buffer, name = 'document.pdf') {
    this.buffer = buffer;          // ArrayBuffer (원본 그대로 보관)
    this.bytes = new Uint8Array(buffer);
    this.name = name;
    this._doc = null;
  }

  static async open(file) {
    const buf = await file.arrayBuffer();
    const src = new PdfSource(buf, file.name);
    await src.parse();
    return src;
  }

  async parse() {
    const pdfjs = await getPdfjs();
    this._doc = await pdfjs.getDocument({
      data: this.bytes.slice(0),      // pdf.js가 버퍼를 가져가므로 복사본 전달
      cMapUrl: new URL('cmaps/', BASE).href,
      cMapPacked: true,
      standardFontDataUrl: new URL('standard_fonts/', BASE).href,
      isEvalSupported: false,
      useSystemFonts: true,
    }).promise;
    return this;
  }

  get doc() { return this._doc; }
  get pageCount() { return this._doc.numPages; }

  async page(n) { return this._doc.getPage(n); }

  /** 페이지를 캔버스에 렌더 (visual size = rotation 반영) */
  async render(n, scale = 1, canvas = null, { rotation = null } = {}) {
    const page = await this._doc.getPage(n);
    let viewport = page.getViewport({ scale });
    if (rotation !== null && rotation !== viewport.rotation) {
      viewport = page.getViewport({ scale, rotation });
    }
    const out = canvas || document.createElement('canvas');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    out.width = Math.floor(viewport.width * dpr);
    out.height = Math.floor(viewport.height * dpr);
    out.style.width = `${Math.floor(viewport.width)}px`;
    const ctx = out.getContext('2d');
    ctx.save();
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.restore();
    await page.render({
      canvasContext: ctx,
      viewport: page.getViewport({ scale: scale * dpr, rotation: rotation ?? viewport.rotation }),
      intent: 'display',
    }).promise;
    out._viewport = viewport;
    out._pdfPage = page;
    return out;
  }

  /** 페이지 원본 크기(pt)와 회전 */
  async pageInfo(n) {
    const page = await this._doc.getPage(n);
    const vp = page.getViewport({ scale: 1 });
    const rot = ((page.rotate || 0) % 360 + 360) % 360;
    return {
      width: vp.width,          // 회전 반영된 표시 크기
      height: vp.height,
      rotation: rot,
      baseWidth: rot % 180 === 0 ? vp.width : vp.height,   // 회전 전 MediaBox
      baseHeight: rot % 180 === 0 ? vp.height : vp.width,
    };
  }

  async close() {
    try { await this._doc?.destroy(); } catch (_) {}
    this._doc = null;
  }
}

/** 썸네일 이미지(데이터URL) 만들기 */
export async function thumbnail(src, pageNo, maxWidth = 150) {
  const page = await src.page(pageNo);
  const vp = page.getViewport({ scale: 1 });
  const scale = Math.min(maxWidth / vp.width, maxWidth / vp.height, 2);
  const canvas = document.createElement('canvas');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const view = page.getViewport({ scale: scale * dpr });
  canvas.width = Math.floor(view.width);
  canvas.height = Math.floor(view.height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: view }).promise;
  return canvas.toDataURL('image/jpeg', 0.82);
}

/** pdf-lib 문서 로드 (원본 보존) */
export async function loadPdfLibDoc(src) {
  const { PDFDocument } = PDFLIB();
  try {
    return await PDFDocument.load(src.bytes, { ignoreEncryption: false, updateMetadata: false });
  } catch (e) {
    if (/encrypted/i.test(e.message || '')) {
      throw new Error('암호가 걸린 PDF예요. 암호를 푼 뒤 다시 시도해 주세요.');
    }
    throw e;
  }
}

export async function savePdfDoc(doc) {
  const bytes = await doc.save({ useObjectStreams: true });
  return new Blob([bytes], { type: 'application/pdf' });
}

/** 이미지 파일 → pdf-lib에 넣을 수 있는 형태로 */
export async function embedImageFile(pdfDoc, file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  const isPng = /png$/i.test(file.type) || /\.png$/i.test(file.name);
  return isPng ? await pdfDoc.embedPng(buf) : await pdfDoc.embedJpg(buf);
}

/** 캔버스 → Uint8Array(PNG) */
export function canvasToPngBytes(canvas) {
  const dataUrl = canvas.toDataURL('image/png');
  const bin = atob(dataUrl.split(',')[1]);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function canvasToBlob(canvas, type = 'image/png', quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error('이미지 변환에 실패했어요'))), type, quality);
  });
}
