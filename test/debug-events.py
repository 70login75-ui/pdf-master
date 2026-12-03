import subprocess, sys, time, os, json
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8903
srv = subprocess.Popen([sys.executable, os.path.join(ROOT, 'test/serve.py'), str(PORT)])
time.sleep(1)
try:
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
        page = ctx.new_page()
        page.on('console', lambda m: print('console', m.type, m.text[:200]))
        page.on('pageerror', lambda e: print('pageerror', str(e)[:300]))
        page.goto(f'http://127.0.0.1:{PORT}/#/editor', wait_until='networkidle')
        page.set_input_files('#file-editor', os.path.join(ROOT, 'testdata/sample-3p.pdf'))
        page.wait_for_timeout(2500)
        page.evaluate("""() => {
          const ov = document.querySelector('#ed-overlay');
          ['pointerdown','pointermove','pointerup','pointercancel','lostpointercapture'].forEach(t => {
            ov.addEventListener(t, e => console.log('EV', t, e.pointerId, Math.round(e.clientX), Math.round(e.clientY)), true);
          });
        }""")
        box = page.locator('#ed-overlay').bounding_box()
        page.click('.tool-btn[data-tool=pen]')
        page.mouse.move(box['x'] + 60, box['y'] + 300)
        page.mouse.down()
        for i in range(4):
            page.mouse.move(box['x'] + 60 + i * 15, box['y'] + 300 + i * 5)
        page.mouse.up()
        page.wait_for_timeout(400)
        print(page.evaluate("() => { const s = window.__pdfmState; return {live: s.live && s.live.points.length, items: s.items[0].length, tool: s.tool}; }"))
        b.close()
finally:
    srv.terminate()
