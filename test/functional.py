"""새로고침PDF 기능 전체 점검 (로컬 서버, 모바일 뷰포트)"""
import subprocess, sys, time, os, json, zipfile
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8899
BASE = f'http://127.0.0.1:{PORT}/'
OUT = os.path.join(ROOT, 'test', 'out')
os.makedirs(OUT, exist_ok=True)

errors = []
def log_err(t, m):
    errors.append((t, m))

srv = subprocess.Popen([sys.executable, os.path.join(ROOT, 'test/serve.py'), str(PORT)])
time.sleep(1.2)

def note(msg):
    print('•', msg, flush=True)

try:
    with sync_playwright() as p:
        browser = p.chromium.launch()
        ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                                  is_mobile=True, has_touch=True, accept_downloads=True)
        page = ctx.new_page()
        page.on('console', lambda m: log_err(m.type, m.text) if m.type in ('error', 'warning') else None)
        page.on('pageerror', lambda e: log_err('pageerror', str(e)))
        page.goto(BASE, wait_until='networkidle')
        page.wait_for_timeout(1500)

        # ---------- 1. 편집 ----------
        page.click('.feature-card[data-go=editor]')
        page.wait_for_timeout(400)
        page.set_input_files('#file-editor', os.path.join(ROOT, 'testdata/sample-3p.pdf'))
        page.wait_for_selector('#ed-pagebox canvas', state='visible', timeout=20000)
        page.wait_for_timeout(2500)
        note('편집기 로드 완료')
        page.screenshot(path=f'{OUT}/01-editor-loaded.png')

        ov = page.locator('#ed-overlay')
        box = ov.bounding_box()
        note(f'overlay box={box}')

        # 글자 넣기 (한글)
        page.click('.tool-btn[data-tool=text]')
        page.mouse.click(box['x'] + box['width'] * 0.30, box['y'] + box['height'] * 0.20)
        page.wait_for_selector('#sheet-text', state='visible')
        page.fill('#txt-input', '2026년 12월 3일\n새로고침PDF 서명란')
        page.click('#txt-apply')
        page.wait_for_timeout(700)
        note('한글 텍스트 추가')

        # 가리기 (흰 사각형)
        page.click('.tool-btn[data-tool=whiteout]')
        page.mouse.move(box['x'] + box['width'] * 0.10, box['y'] + box['height'] * 0.145)
        page.mouse.down()
        page.mouse.move(box['x'] + box['width'] * 0.62, box['y'] + box['height'] * 0.175, steps=8)
        page.mouse.up()
        page.wait_for_timeout(600)
        note('가리기 사각형')

        # 서명
        page.click('.tool-btn[data-tool=sign]')
        page.wait_for_selector('#sheet-sign', state='visible')
        pad = page.locator('#sign-pad').bounding_box()
        page.mouse.move(pad['x'] + 60, pad['y'] + pad['height'] * 0.6)
        page.mouse.down()
        for i, (dx, dy) in enumerate([(40, -40), (40, 30), (50, -50), (40, 40), (60, -20)]):
            page.mouse.move(pad['x'] + 60 + (i + 1) * 55, pad['y'] + pad['height'] * 0.5 + dy, steps=6)
        page.mouse.up()
        page.click('#sign-apply')
        page.wait_for_timeout(800)
        note('손글씨 서명 배치')

        # 펜
        page.click('.tool-btn[data-tool=pen]')
        page.mouse.move(box['x'] + box['width'] * 0.18, box['y'] + box['height'] * 0.30)
        page.mouse.down()
        for i in range(10):
            page.mouse.move(box['x'] + box['width'] * (0.18 + i * 0.03), box['y'] + box['height'] * (0.30 + 0.01 * (i % 3)), steps=3)
        page.mouse.up()
        page.wait_for_timeout(500)
        note('펜 스트로크')

        # 형광펜
        page.click('.tool-btn[data-tool=highlight]')
        page.mouse.move(box['x'] + box['width'] * 0.12, box['y'] + box['height'] * 0.44)
        page.mouse.down()
        page.mouse.move(box['x'] + box['width'] * 0.55, box['y'] + box['height'] * 0.44, steps=12)
        page.mouse.up()
        page.wait_for_timeout(400)
        page.screenshot(path=f'{OUT}/02-editor-annotated.png')
        note('형광펜')

        # 페이지 조작: 2페이지 삭제 → 3페이지 회전 → 빈 페이지 추가
        page.click('.page-chip[data-idx="1"] .pc-op[data-op=delete]')
        page.wait_for_timeout(600)
        page.click('.page-chip[data-idx="1"] .pc-op[data-op=rotate]')
        page.wait_for_timeout(900)
        page.click('[data-add-page]')
        page.wait_for_timeout(900)
        page.screenshot(path=f'{OUT}/03-editor-pageops.png')
        note(f'페이지 수 조작 후: {page.inner_text("#ed-pageinfo")}')

        # 저장
        with page.expect_download(timeout=30000) as d:
            page.click('#ed-save')
        dl = d.value
        edited = os.path.join(OUT, 'edited.pdf')
        dl.save_as(edited)
        note(f'편집 PDF 저장: {dl.suggested_filename}')

        # 저장한 PDF를 다시 열어 확인
        page.click('[data-nav=home]')
        page.wait_for_timeout(300)
        page.click('.feature-card[data-go=editor]')
        page.set_input_files('#file-editor', edited)
        page.wait_for_timeout(3000)
        page.screenshot(path=f'{OUT}/04-editor-reopened.png')
        note('저장 결과 다시 열기 완료')

        # ---------- 2. 합치기 ----------
        page.click('[data-nav=home]')
        page.wait_for_timeout(300)
        page.click('.feature-card[data-go=merge]')
        page.set_input_files('#file-merge', [os.path.join(ROOT, 'testdata/sample-a.pdf'),
                                             os.path.join(ROOT, 'testdata/sample-b.pdf')])
        page.wait_for_timeout(2500)
        page.screenshot(path=f'{OUT}/05-merge.png')
        with page.expect_download(timeout=30000) as d:
            page.click('#btn-merge-run')
        dl = d.value
        merged = os.path.join(OUT, 'merged.pdf')
        dl.save_as(merged)
        note(f'합치기 저장: {dl.suggested_filename}')

        # ---------- 3. 이미지 → PDF ----------
        page.click('[data-nav=home]')
        page.wait_for_timeout(300)
        page.click('.feature-card[data-go=img2pdf]')
        page.set_input_files('#file-img2pdf', [os.path.join(ROOT, 'testdata/photo1.png'),
                                               os.path.join(ROOT, 'testdata/photo2.jpg')])
        page.wait_for_timeout(1500)
        page.select_option('#img2pdf-size', 'a4')
        page.wait_for_timeout(200)
        page.screenshot(path=f'{OUT}/06-img2pdf.png')
        with page.expect_download(timeout=30000) as d:
            page.click('#btn-img2pdf-run')
        dl = d.value
        imgpdf = os.path.join(OUT, 'images.pdf')
        dl.save_as(imgpdf)
        note(f'이미지→PDF 저장: {dl.suggested_filename}')

        # ---------- 4. 나누기 ----------
        page.click('[data-nav=home]')
        page.wait_for_timeout(300)
        page.click('.feature-card[data-go=split]')
        page.set_input_files('#file-split', os.path.join(ROOT, 'testdata/sample-3p.pdf'))
        page.wait_for_timeout(2500)
        page.fill('#split-range', '1, 3')
        page.wait_for_timeout(300)
        page.screenshot(path=f'{OUT}/07-split.png')
        with page.expect_download(timeout=30000) as d:
            page.click('#btn-split-extract')
        dl = d.value
        extracted = os.path.join(OUT, 'extracted.pdf')
        dl.save_as(extracted)
        note(f'추출 저장: {dl.suggested_filename}')

        # ---------- 5. PDF → 이미지 ----------
        page.click('[data-nav=home]')
        page.wait_for_timeout(300)
        page.click('.feature-card[data-go=pdf2img]')
        page.set_input_files('#file-pdf2img', os.path.join(ROOT, 'testdata/sample-3p.pdf'))
        page.wait_for_timeout(3000)
        page.screenshot(path=f'{OUT}/08-pdf2img.png')
        with page.expect_download(timeout=60000) as d:
            page.click('#btn-p2i-zip')
        dl = d.value
        zip_path = os.path.join(OUT, 'images.zip')
        dl.save_as(zip_path)
        with zipfile.ZipFile(zip_path) as z:
            note(f'PDF→이미지 ZIP: {z.namelist()}')

        # ---------- 6. 압축 ----------
        page.click('[data-nav=home]')
        page.wait_for_timeout(300)
        page.click('.feature-card[data-go=compress]')
        page.set_input_files('#file-compress', os.path.join(ROOT, 'testdata/sample-3p.pdf'))
        page.wait_for_timeout(2500)
        page.screenshot(path=f'{OUT}/09-compress.png')
        with page.expect_download(timeout=60000) as d:
            page.click('#btn-cmp-run')
        dl = d.value
        compressed = os.path.join(OUT, 'compressed.pdf')
        dl.save_as(compressed)
        note(f'압축 저장: {dl.suggested_filename}')

        # ---------- 7. 워터마크 ----------
        page.click('.tab[data-tab=watermark]')
        page.wait_for_timeout(800)
        page.fill('#wm-text', '대외비 새로고침')
        page.wait_for_timeout(900)
        page.screenshot(path=f'{OUT}/10-watermark.png')
        with page.expect_download(timeout=60000) as d:
            page.click('#btn-wm-run')
        dl = d.value
        wm_pdf = os.path.join(OUT, 'watermark.pdf')
        dl.save_as(wm_pdf)
        note(f'워터마크 저장: {dl.suggested_filename}')

        # 결과 확인: 워터마크 PDF를 편집기에서 열어 화면 캡처
        page.click('[data-nav=home]')
        page.wait_for_timeout(300)
        page.click('.feature-card[data-go=editor]')
        page.set_input_files('#file-editor', wm_pdf)
        page.wait_for_timeout(3000)
        page.screenshot(path=f'{OUT}/11-watermark-result.png')
        note('워터마크 결과 화면')

        browser.close()
except Exception as e:
    print('!! FAILED:', type(e).__name__, str(e)[:600])
    try:
        page.screenshot(path=f'{OUT}/zz-failure.png')
    except Exception:
        pass
    print('--- console error/warn (during failure) ---')
    for t, m in errors:
        print(t, ':', m[:400])
    raise SystemExit(1)
finally:
    srv.terminate()

print('\n--- console error/warn ---')
for t, m in errors:
    print(t, ':', m[:400])
print('errors:', len(errors))
