"""Browser regression tests using only synthetic data and mocked FX.
Run: python -m pip install playwright; playwright install chromium
Then: python tests/preview_regression.py
"""
import base64, json, os, time, threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory=str(ROOT / "public")))
threading.Thread(target=server.serve_forever, daemon=True).start()
URL = f"http://127.0.0.1:{server.server_port}/mobile.html"
FX = "https://api.frankfurter.dev/**"
LEGACY = {"id":"old-sold","name":"Legacy sold","supplier":"Test","purchase_date":"2026-11-01","cost":1500,"extra":200,"target":3150,"margin":20,"sold_price":3150,"target_currency":"INR","sold_currency":"INR"}
NEW = {"id":"new-sold","name":"New sold","supplier":"Test","purchase_date":"2026-12-12","cost":1500,"extra":200,"target":35,"margin":20,"sold_price":35,"target_currency":"USD","sold_currency":"USD","purchase_rate_to_usd":90,"sale_rate_to_inr":90,"landed_cost_usd":18.8889}
def context(browser, device, initial, cache=None):
    ctx=browser.new_context(viewport=device, is_mobile=device["width"]<500, has_touch=device["width"]<500, service_workers="block")
    # Seed only an isolated browser context. Never touch a production database.
    ctx.add_init_script(script=f"""if (!sessionStorage.getItem('seeded')) {{
      localStorage.setItem('vastra-items', {json.dumps(json.dumps(initial))});
      {'localStorage.setItem("vastra-fx", '+json.dumps(json.dumps(cache))+');' if cache else ''}
      sessionStorage.setItem('seeded','yes');
    }}""")
    return ctx
def quote(route, rate=90):
    route.fulfill(status=200,content_type="application/json",headers={"Access-Control-Allow-Origin":"*"},body=json.dumps({"date":"2026-12-21","rates":{"INR":rate}}))
def fail(route):
    route.fulfill(status=503,content_type="application/json",headers={"Access-Control-Allow-Origin":"*"},body="{}")
def dashboard(page):
    page.locator('[data-tab=dashboard]').click()
    return page.locator("#dashboard")
def gallery_image(page):
    # A deterministic synthetic fabric pattern and its v0.3 64-bin descriptor.
    return page.evaluate("""() => {
      const c=document.createElement('canvas');c.width=320;c.height=240;const x=c.getContext('2d');
      x.fillStyle='#bc183a';x.fillRect(0,0,320,240);x.fillStyle='#ffd700';
      for(let k=0;k<320;k+=40)x.fillRect(k,0,9,240);
      x.fillStyle='#43113f';x.fillRect(0,200,320,40);
      const data=x.getImageData(0,0,320,240).data,v=Array(64).fill(0);
      for(let k=0;k<data.length;k+=16)v[(data[k]>>6)*16+(data[k+1]>>6)*4+(data[k+2]>>6)]++;
      const norm=Math.hypot(...v)||1;
      return {png:c.toDataURL('image/png'),jpeg:c.toDataURL('image/jpeg',.65),vector:v.map(a=>a/norm)};
    }""")
def run(browser, device):
    name="mobile" if device["width"]<500 else "desktop"
    ctx=context(browser,device,[LEGACY,NEW]);ctx.route(FX,fail)
    p=ctx.new_page();p.goto(URL);expect(p.locator("#status")).to_contain_text("unavailable")
    d=dashboard(p);expect(d).to_contain_text("Sales revenue: $35.00 — partial total (1 unconverted)")
    expect(d).to_contain_text("Realized gross profit: $16.11 — partial total (1 unconverted)")
    expect(d).to_contain_text("Original INR sales: ₹3,150.00")
    p.locator('[data-tab=inventory]').click()
    old=p.locator("#inventory article").filter(has_text="Legacy sold")
    expect(old).to_contain_text("Sold: ₹3,150.00 / USD conversion unavailable")
    expect(old).not_to_contain_text("$3,150")
    expect(old).to_contain_text("Original INR gross profit: ₹1,450.00")
    ctx.close()
    # FX is delayed past initial render; changing data must appear without a reload.
    ctx=context(browser,device,[LEGACY])
    def delayed(route):
        time.sleep(.6);quote(route)
    ctx.route(FX,delayed);p=ctx.new_page();p.goto(URL,wait_until="domcontentloaded")
    d=dashboard(p);expect(d).to_contain_text("Sales revenue: $35.00 (includes estimates)")
    expect(d).to_contain_text("Realized gross profit: $16.11 (includes estimates)")
    p.locator('[data-tab=inventory]').click()
    expect(p.locator("#inventory")).to_contain_text("Sold: ₹3,150.00 / $35.00 (estimate)")
    expect(p.locator("#inventory")).not_to_contain_text("$3,150")
    ctx.close()
    # Old cached quote is labelled and cannot authorize a fresh write.
    cached={"rate":90,"date":"2026-12-18","fetchedOn":"2026-12-18","source":"Frankfurter"}
    active={**LEGACY,"id":"old-unsold","name":"Old unsold","sold_price":None}
    ctx=context(browser,device,[active],cached);ctx.route(FX,fail)
    p=ctx.new_page();p.goto(URL);expect(p.locator("#status")).to_contain_text("cached FX")
    p.locator('[data-tab=inventory]').click()
    form=p.locator("#inventory article form");form.locator('input[type=number]').fill("35");form.locator('input').nth(1).fill("Test buyer");form.locator('button').click()
    expect(p.locator("#status")).to_contain_text("older exchange rate")
    assert p.evaluate("JSON.parse(localStorage.getItem('vastra-items'))[0].sold_price") is None
    ctx.close()
    # Exercise actual capture/upload, match, purchase and sale entry points with a legacy photo.
    ctx=context(browser,device,[]);ctx.route(FX,lambda route:quote(route))
    p=ctx.new_page();p.goto(URL);expect(p.locator("#status")).to_contain_text("Exchange rate loaded")
    image=gallery_image(p)
    old={**active,"photo":image["jpeg"],"vector":image["vector"]}
    fallback={**old,"id":"old-fallback","name":"Old fallback","photo":""}
    unknown={**old,"id":"unknown","name":"Unknown format","photo":"","features":{"descriptor":"unrelated-v9"}}
    p.evaluate("(rows)=>localStorage.setItem('vastra-items',JSON.stringify(rows))",[old,fallback,unknown]);p.reload()
    p.locator('[data-tab=scan]').click()
    png=base64.b64decode(image["png"].split(",")[1])
    p.locator('#file').set_input_files({"name":"fabric.png","mimeType":"image/png","buffer":png})
    expect(p.locator('#status')).to_contain_text("Photo ready")
    p.locator("#match").click()
    expect(p.locator("#matches article").filter(has_text="Old unsold")).to_contain_text("Visual similarity")
    expect(p.locator("#matches article").filter(has_text="Old fallback")).to_contain_text("Legacy colour similarity")
    expect(p.locator("#matches")).not_to_contain_text("Unknown format")
    assert p.evaluate("JSON.parse(localStorage.getItem('vastra-items')).every(x=>x.vector.length===64)")
    # Register a new item with gallery photo, then sell it.
    p.locator('[data-tab=purchase]').click()
    p.locator("#buy [name=name]").fill("New fabric")
    p.locator("#buy [name=supplier]").fill("Synthetic supplier")
    p.locator("#buy [name=cost]").fill("1500")
    p.locator("#buy [name=extra]").fill("200")
    p.locator("#buy [name=target]").fill("35")
    p.locator("#buy button").click()
    expect(p.locator("#status")).to_contain_text("Purchase saved")
    p.locator('[data-tab=scan]').click()
    p.locator('#file').set_input_files({"name":"fabric2.png","mimeType":"image/png","buffer":png})
    expect(p.locator("#status")).to_contain_text("Photo ready")
    p.locator('#match').click()
    expect(p.locator("#matches article").filter(has_text="New fabric")).to_contain_text("Visual similarity")
    p.locator('[data-tab=inventory]').click()
    form=p.locator("#inventory article").filter(has_text="New fabric").locator("form")
    form.locator('input[type=number]').fill("35");form.locator('input').nth(1).fill("Synthetic buyer");form.locator('button').click()
    expect(p.locator("#status")).to_contain_text("Sale recorded in USD")
    d=dashboard(p);expect(d).to_contain_text("Sales revenue: $35.00");expect(d).to_contain_text("Realized gross profit: $16.11")
    saved=p.evaluate("JSON.parse(localStorage.getItem('vastra-items')).find(x=>x.name==='New fabric')")
    assert saved["purchase_rate_to_usd"]==90 and saved["sale_rate_to_inr"]==90 and saved["sold_currency"]=="USD" and len(saved["vector"])==80
    # A different rate on reload must not change actual snapshot-based results.
    p.evaluate("localStorage.removeItem('vastra-fx')")
    ctx.unroute(FX);ctx.route(FX,lambda route:quote(route,100))
    p.reload();expect(p.locator("#status")).to_contain_text("Exchange rate loaded")
    d=dashboard(p);expect(d).to_contain_text("Sales revenue: $35.00");expect(d).to_contain_text("Realized gross profit: $16.11")
    ctx.close()
    print(f"PASS {name}: cold/failed FX, delayed FX rerender, stale-cache write protection, legacy and new photo matching, purchase/sale, fixed historical profit")
with sync_playwright() as pw:
    launch={"headless":True,"args":["--no-sandbox"]}
    if os.path.exists("/usr/lib/chromium/chromium"):launch["executable_path"]="/usr/lib/chromium/chromium"
    b=pw.chromium.launch(**launch)
    for device in [{"width":1280,"height":800},{"width":390,"height":844}]:run(b,device)
    b.close()
server.shutdown()
