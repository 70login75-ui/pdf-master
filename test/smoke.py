import subprocess, sys, time, os, json
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8899
BASE = f'http://127.0.0.1:{PORT}/'

srv = subprocess.Popen([sys.executable, os.path.join(ROOT, 'test/serve.py'), str(PORT)])
time.sleep(1.2)

logs = []
try:
    with sync_playwright() as p:
        browser = p.chromium.launch()
        ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
        page = ctx.new_page()
        page.on('console', lambda m: logs.append((m.type, m.text)))
        page.on('pageerror', lambda e: logs.append(('pageerror', str(e))))
        page.goto(BASE, wait_until='networkidle')
        page.wait_for_timeout(2500)
        page.screenshot(path=os.path.join(ROOT, 'test/out-smoke-mobile.png'), full_page=True)
        # 수평 스크롤 여부
        info = page.evaluate('''() => ({
            scrollW: document.documentElement.scrollWidth,
            innerW: window.innerWidth,
            title: document.title,
            brand: document.querySelector('.brand-name')?.textContent,
            cards: document.querySelectorAll('.feature-card').length,
            install: document.querySelector('#btn-install')?.hidden,
            fontLoaded: document.fonts.check('700 16px PretendardUI'),
        })''')
        print(json.dumps(info, ensure_ascii=False, indent=1))

        ctx2 = browser.new_context(viewport={'width': 1280, 'height': 800}, device_scale_factor=1)
        page2 = ctx2.new_page()
        page2.on('console', lambda m: logs.append((m.type, m.text)))
        page2.on('pageerror', lambda e: logs.append(('pageerror', str(e))))
        page2.goto(BASE, wait_until='networkidle')
        page2.wait_for_timeout(2000)
        page2.screenshot(path=os.path.join(ROOT, 'test/out-smoke-pc.png'), full_page=True)
        print('pc scrollW/innerW', page2.evaluate('[document.documentElement.scrollWidth, window.innerWidth]'))
        browser.close()
finally:
    srv.terminate()

print('--- console ---')
for t, msg in logs:
    print(t, ':', msg[:300])
