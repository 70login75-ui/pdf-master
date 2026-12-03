import subprocess, sys, time, os, json
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8904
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
        box = page.locator('#ed-overlay').bounding_box()
        page.click('.tool-btn[data-tool=pen]')
        page.mouse.move(box['x'] + 60, box['y'] + 300)
        page.mouse.down()
        for i in range(10):
            page.mouse.move(box['x'] + 60 + i * 12, box['y'] + 300 + (i % 3) * 9, steps=2)
        page.mouse.up()
        page.wait_for_timeout(600)
        print(json.dumps(page.evaluate("() => { const s = window.__pdfmState; return s.items[0].map(i => ({t:i.type, nx:i.nx, ny:i.ny, nw:i.nw, nh:i.nh, pts:i.points && i.points.length, w:i.width})); }"), ensure_ascii=False))
        # count painted pixels on overlay
        print(page.evaluate("""() => { const ov=document.querySelector('#ed-overlay'); const d=ov.getContext('2d').getImageData(0,0,ov.width,ov.height).data; let n=0; for(let i=3;i<d.length;i+=4) if(d[i]>10) n++; return {painted:n, size:[ov.width,ov.height]}; }"""))
        # whiteout
        page.click('.tool-btn[data-tool=whiteout]')
        page.mouse.move(box['x'] + 50, box['y'] + 200)
        page.mouse.down()
        page.mouse.move(box['x'] + 300, box['y'] + 230, steps=6)
        page.mouse.up()
        page.wait_for_timeout(400)
        print(json.dumps(page.evaluate("() => { const s = window.__pdfmState; return s.items[0].map(i => ({t:i.type, ny:i.ny, nh:i.nh, fill:i.fill})); }"), ensure_ascii=False))
        page.screenshot(path=os.path.join(ROOT, 'test/out/debug-ink.png'))
        b.close()
finally:
    srv.terminate()
