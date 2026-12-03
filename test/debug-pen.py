import subprocess, sys, time, os, json
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
srv = subprocess.Popen([sys.executable, os.path.join(ROOT, 'test/serve.py'), '8902'])
time.sleep(1.0)
try:
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
        page = ctx.new_page()
        page.on('console', lambda m: print('console', m.type, m.text[:300]))
        page.on('pageerror', lambda e: print('pageerror', str(e)[:300]))
        page.goto('http://127.0.0.1:8902/#/editor', wait_until='networkidle')
        page.set_input_files('#file-editor', os.path.join(ROOT, 'testdata/sample-3p.pdf'))
        page.wait_for_timeout(2500)
        box = page.locator('#ed-overlay').bounding_box()
        print('box', box)
        # pen stroke
        page.click('.tool-btn[data-tool=pen]')
        page.mouse.move(box['x'] + 60, box['y'] + 300)
        page.mouse.down()
        for i in range(12):
            page.mouse.move(box['x'] + 60 + i * 12, box['y'] + 300 + (i % 4) * 8, steps=2)
        page.mouse.up()
        page.wait_for_timeout(500)
        info = page.evaluate("""() => {
          const s = window.__pdfmState;
          const ov = document.querySelector('#ed-overlay');
          const ctx = ov.getContext('2d');
          const d = ctx.getImageData(0,0,ov.width,ov.height).data;
          let n=0; for (let i=3;i<d.length;i+=4) if (d[i]>10) n++;
          return {items: s.items.map(a=>a.length), types: s.items.map(a=>a.map(i=>i.type)), live: !!s.live, paintedPx: n, ov: [ov.width, ov.height]};
        }""")
        print(json.dumps(info, ensure_ascii=False))
        page.screenshot(path=f'{ROOT}/test/out/debug-pen.png')
        b.close()
finally:
    srv.terminate()
