"""라이브(GitHub Pages) 최종 검증 — 모바일/PC 레이아웃 + 실제 파일 기능 + 새로고침PDF 표기"""
import subprocess, sys, time, os, json, urllib.request
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WS = os.path.dirname(os.path.dirname(ROOT))          # /workspace
DL = os.path.join(WS, 'downloads')
OUT = os.path.join(ROOT, 'test', 'out-live')
os.makedirs(OUT, exist_ok=True)
BASE = 'https://70login75-ui.github.io/pdf-master/'

errs = []
def on_console(m):
    if m.type == 'error':
        errs.append((m.type, m.text[:300]))
def on_pageerror(e):
    errs.append(('pageerror', str(e)[:300]))

with sync_playwright() as p:
    browser = p.chromium.launch()

    # ---------------- 모바일 ----------------
    ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                              is_mobile=True, has_touch=True, accept_downloads=True,
                              locale='ko-KR')
    page = ctx.new_page()
    page.on('console', on_console)
    page.on('pageerror', on_pageerror)
    page.goto(BASE, wait_until='networkidle')
    page.wait_for_timeout(2200)

    info = page.evaluate("""() => ({
      title: document.title,
      brand: document.querySelector('.brand-name').textContent,
      sub: document.querySelector('.brand-sub').textContent,
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
      cards: [...document.querySelectorAll('.feature-title')].map(e => e.textContent),
      footer: document.querySelector('.app-footer').innerText.replace(/\\n/g, ' | '),
      installVisible: !document.querySelector('#btn-install').hidden,
      fontOk: document.fonts.check('700 16px PretendardUI'),
      sw: !!navigator.serviceWorker,
    })""")
    print('MOBILE', json.dumps(info, ensure_ascii=False, indent=1))
    page.screenshot(path=os.path.join(DL, 'pdf-master-live-mobile.png'), full_page=True)
    page.screenshot(path=os.path.join(OUT, 'live-mobile-top.png'))

    # manifest 확인
    man = page.evaluate("""async () => {
      const r = await fetch('./manifest.json'); const j = await r.json();
      return {name: j.name, short: j.short_name, icons: j.icons.length, display: j.display, theme: j.theme_color};
    }""")
    print('MANIFEST', json.dumps(man, ensure_ascii=False))

    # ---- 편집 ----
    page.click('.feature-card[data-go=editor]')
    page.wait_for_timeout(400)
    page.set_input_files('#file-editor', os.path.join(ROOT, 'testdata/sample-3p.pdf'))
    page.wait_for_selector('#ed-pagebox canvas', state='visible', timeout=30000)
    page.wait_for_timeout(2600)
    ov = page.locator('#ed-overlay').bounding_box()

    # 한글 글자
    page.click('.tool-btn[data-tool=text]')
    page.mouse.click(ov['x'] + ov['width'] * 0.30, ov['y'] + ov['height'] * 0.62)
    page.wait_for_selector('#sheet-text', state='visible')
    page.fill('#txt-input', '2026년 12월 3일\n새로고침PDF 확인')
    page.click('#txt-apply')
    page.wait_for_timeout(700)

    # 가리기 (검정 사각형으로 확실히 보이게)
    page.click('.tool-btn[data-tool=whiteout]')
    page.wait_for_timeout(200)
    page.click('.swatch[data-fill="#000000"]')
    page.mouse.move(ov['x'] + ov['width'] * 0.08, ov['y'] + ov['height'] * 0.19)
    page.mouse.down()
    page.mouse.move(ov['x'] + ov['width'] * 0.46, ov['y'] + ov['height'] * 0.20, steps=8)
    page.mouse.up()
    page.wait_for_timeout(500)

    # 손글씨 서명
    page.click('.tool-btn[data-tool=sign]')
    page.wait_for_selector('#sheet-sign', state='visible')
    pad = page.locator('#sign-pad').bounding_box()
    page.mouse.move(pad['x'] + 70, pad['y'] + pad['height'] * 0.62)
    page.mouse.down()
    pts = [(30, -30), (30, 25), (40, -40), (35, 30), (45, -10), (40, 15)]
    for i, (dx, dy) in enumerate(pts):
        page.mouse.move(pad['x'] + 70 + (i + 1) * 48, pad['y'] + pad['height'] * 0.55 + dy, steps=5)
    page.mouse.up()
    page.click('#sign-apply')
    page.wait_for_timeout(900)

    page.screenshot(path=os.path.join(OUT, 'live-editor-mobile.png'))
    with page.expect_download(timeout=40000) as d:
        page.click('#ed-save')
    dl = d.value
    edited = os.path.join(OUT, 'live-edited.pdf')
    dl.save_as(edited)
    print('EDIT SAVED', dl.suggested_filename, os.path.getsize(edited), 'bytes')

    # ---- 합치기 ----
    page.click('[data-nav=home]')
    page.wait_for_timeout(400)
    page.click('.feature-card[data-go=merge]')
    page.set_input_files('#file-merge', [os.path.join(ROOT, 'testdata/sample-a.pdf'),
                                         os.path.join(ROOT, 'testdata/sample-b.pdf')])
    page.wait_for_timeout(2600)
    with page.expect_download(timeout=40000) as d:
        page.click('#btn-merge-run')
    dl = d.value
    merged = os.path.join(OUT, 'live-merged.pdf')
    dl.save_as(merged)
    print('MERGE SAVED', dl.suggested_filename, os.path.getsize(merged), 'bytes')

    # ---- 이미지 → PDF ----
    page.click('[data-nav=home]')
    page.wait_for_timeout(400)
    page.click('.feature-card[data-go=img2pdf]')
    page.set_input_files('#file-img2pdf', [os.path.join(ROOT, 'testdata/photo1.png'),
                                           os.path.join(ROOT, 'testdata/photo2.jpg')])
    page.wait_for_timeout(1600)
    page.select_option('#img2pdf-size', 'a4')
    with page.expect_download(timeout=40000) as d:
        page.click('#btn-img2pdf-run')
    dl = d.value
    imgpdf = os.path.join(OUT, 'live-images.pdf')
    dl.save_as(imgpdf)
    print('IMG2PDF SAVED', dl.suggested_filename, os.path.getsize(imgpdf), 'bytes')

    # ---- 결과 PDF를 앱에서 다시 열어 화면 확인 ----
    page.click('[data-nav=home]')
    page.wait_for_timeout(300)
    page.click('.feature-card[data-go=editor]')
    page.set_input_files('#file-editor', edited)
    page.wait_for_timeout(3200)
    page.screenshot(path=os.path.join(OUT, 'live-edited-reopened.png'))

    # PWA 설치 안내 시트
    page.click('[data-nav=home]')
    page.wait_for_timeout(300)
    page.click('#btn-install')
    page.wait_for_timeout(600)
    page.screenshot(path=os.path.join(OUT, 'live-install-sheet.png'))
    page.click('#install-close')

    print('SW registered:', page.evaluate("async () => { const r = await navigator.serviceWorker.getRegistration(); return r ? r.scope : null; }"))

    # ---- 오프라인 동작 ----
    page.wait_for_timeout(1200)
    ctx.set_offline(True)
    try:
        page.reload(wait_until='load', timeout=20000)
        page.wait_for_timeout(1200)
        offline = page.evaluate("() => ({title: document.title, brand: document.querySelector('.brand-name')?.textContent, cards: document.querySelectorAll('.feature-card').length})")
        print('OFFLINE', json.dumps(offline, ensure_ascii=False))
        page.screenshot(path=os.path.join(OUT, 'live-offline.png'))
    except Exception as e:
        print('OFFLINE FAILED', str(e)[:200])
    ctx.set_offline(False)
    ctx.close()

    # ---------------- PC ----------------
    ctx2 = browser.new_context(viewport={'width': 1280, 'height': 800}, accept_downloads=True, locale='ko-KR')
    page2 = ctx2.new_page()
    page2.on('console', on_console)
    page2.on('pageerror', on_pageerror)
    page2.goto(BASE, wait_until='networkidle')
    page2.wait_for_timeout(1800)
    print('PC', page2.evaluate('[document.documentElement.scrollWidth, window.innerWidth, document.title]'))
    page2.screenshot(path=os.path.join(DL, 'pdf-master-live-pc.png'), full_page=True)
    page2.click('.feature-card[data-go=editor]')
    page2.wait_for_timeout(300)
    page2.set_input_files('#file-editor', os.path.join(ROOT, 'testdata/sample-3p.pdf'))
    page2.wait_for_timeout(2800)
    page2.screenshot(path=os.path.join(OUT, 'live-editor-pc.png'))
    print('PC editor scroll', page2.evaluate('[document.documentElement.scrollWidth, window.innerWidth]'))
    ctx2.close()
    browser.close()

print('\n--- console errors ---')
for t, m in errs:
    print(t, ':', m)
print('total errors:', len(errs))
