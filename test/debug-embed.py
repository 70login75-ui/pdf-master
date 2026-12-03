import subprocess, sys, time, os, json
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
srv = subprocess.Popen([sys.executable, os.path.join(ROOT, 'test/serve.py'), '8901'])
time.sleep(1.0)
try:
    with sync_playwright() as p:
        b = p.chromium.launch()
        page = b.new_page()
        page.on('console', lambda m: print('console', m.type, m.text[:300]))
        page.on('pageerror', lambda e: print('pageerror', str(e)[:300]))
        page.goto('http://127.0.0.1:8901/', wait_until='networkidle')
        res = page.evaluate("""async () => {
          const { PDFDocument, degrees } = window.PDFLib;
          const c = document.createElement('canvas');
          c.width = 200; c.height = 80;
          const ctx = c.getContext('2d');
          ctx.fillStyle = 'rgba(255,0,0,0.5)';
          ctx.fillRect(0,0,200,80);
          const dataUrl = c.toDataURL('image/png');
          const bin = atob(dataUrl.split(',')[1]);
          const bytes = new Uint8Array(bin.length);
          for (let i=0;i<bin.length;i++) bytes[i]=bin.charCodeAt(i);
          const doc = await PDFDocument.create();
          const img = doc.embedPng(bytes);
          const info = {
            type: typeof img, ctor: img && img.constructor && img.constructor.name,
            isNaN: Number.isNaN(img), width: img && img.width, height: img && img.height,
          };
          try {
            const page = doc.addPage([300,200]);
            page.drawImage(img, {x:10,y:10,width:100,height:40});
            const out = await doc.save();
            info.saved = out.length;
          } catch(e) { info.drawError = String(e); }
          return info;
        }""")
        print(json.dumps(res, ensure_ascii=False, indent=1))
        b.close()
finally:
    srv.terminate()
