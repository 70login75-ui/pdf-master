import subprocess, sys, time, os, json
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8905
OUT = os.path.join(ROOT, 'test', 'out')
srv = subprocess.Popen([sys.executable, os.path.join(ROOT, 'test/serve.py'), str(PORT)])
time.sleep(1)
BASE = f'http://127.0.0.1:{PORT}/'
errs = []
try:
    with sync_playwright() as p:
        b = p.chromium.launch()

        # ---- PC ----
        ctx = b.new_context(viewport={'width': 1280, 'height': 800}, accept_downloads=True)
        page = ctx.new_page()
        page.on('console', lambda m: errs.append((m.type, m.text[:200])) if m.type == 'error' else None)
        page.on('pageerror', lambda e: errs.append(('pageerror', str(e)[:200])))
        page.goto(BASE, wait_until='networkidle')
        page.wait_for_timeout(1200)
        page.screenshot(path=f'{OUT}/pc-home.png', full_page=True)
        page.click('.feature-card[data-go=editor]')
        page.wait_for_timeout(300)
        page.set_input_files('#file-editor', os.path.join(ROOT, 'testdata/sample-3p.pdf'))
        page.wait_for_timeout(2600)
        page.screenshot(path=f'{OUT}/pc-editor.png')
        print('pc editor scroll', page.evaluate('[document.documentElement.scrollWidth, window.innerWidth]'))

        # ---- 회전된 페이지 주석 위치 검증 ----
        page.goto(BASE + '#/editor', wait_until='networkidle')
        page.set_input_files('#file-editor', os.path.join(ROOT, 'testdata/sample-rot90.pdf'))
        page.wait_for_timeout(2500)
        ov = page.locator('#ed-overlay').bounding_box()
        print('rot overlay box', ov)
        page.click('.tool-btn[data-tool=text]')
        page.mouse.click(ov['x'] + ov['width'] * 0.12, ov['y'] + ov['height'] * 0.14)
        page.wait_for_selector('#sheet-text', state='visible')
        page.fill('#txt-input', '회전문서 위쪽')
        page.click('#txt-apply')
        page.wait_for_timeout(600)
        # 왼쪽 아래에도 하나
        page.click('.tool-btn[data-tool=text]')
        page.mouse.click(ov['x'] + ov['width'] * 0.18, ov['y'] + ov['height'] * 0.82)
        page.wait_for_selector('#sheet-text', state='visible')
        page.fill('#txt-input', '아래쪽')
        page.click('#txt-apply')
        page.wait_for_timeout(500)
        page.screenshot(path=f'{OUT}/rot-editor.png')
        with page.expect_download(timeout=30000) as d:
            page.click('#ed-save')
        d.value.save_as(f'{OUT}/rot-edited.pdf')
        print('rot saved')
        b.close()
finally:
    srv.terminate()
print('console errors', errs)
