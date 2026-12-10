# Drive real browsers through the launcher sign-in (see run.sh): open a fresh
# login page FILE per browser, expect to land on the terminal with an HttpOnly
# session cookie and a live WebSocket, and a context without it to get 401.
# Exits non-zero unless every browser passes.
import sys, json, subprocess, re
from playwright.sync_api import sync_playwright
launcher, base = sys.argv[1], sys.argv[2]
def fresh_login():
    out = subprocess.run([launcher, "--login", "--no-browser"], capture_output=True, text=True).stdout
    return re.search(r"file://(\S+\.html)", out).group(1)
results = {}
with sync_playwright() as p:
    for name in ("chromium", "firefox", "webkit"):
        r = {}
        try:
            b = getattr(p, name).launch()
            ctx = b.new_context()
            pg = ctx.new_page()
            ws = []
            pg.on("websocket", lambda w: ws.append(w.url))
            pg.goto("file://" + fresh_login())
            pg.wait_for_url(base, timeout=15000)
            pg.wait_for_timeout(2500)
            r["landed"] = pg.url
            r["status_ok"] = "Not signed in" not in pg.content()
            ck = [c for c in ctx.cookies() if c["name"].startswith("tmuxtogo_")]
            r["cookie"] = {k: ck[0][k] for k in ("httpOnly", "sameSite", "path")} if ck else None
            r["websockets"] = ws
            r["history_has_token"] = "token" in pg.url
            # A browser without the cookie gets the signed-out page.
            ctx2 = b.new_context(); pg2 = ctx2.new_page()
            resp = pg2.goto(base)
            r["fresh_context_status"] = resp.status
            b.close()
        except Exception as e:
            r["error"] = str(e)[:300]
        results[name] = r
print(json.dumps(results, indent=1))
good = all(r.get("status_ok") and r.get("cookie") and r["cookie"]["httpOnly"] and r.get("websockets")
           and not r.get("history_has_token") and r.get("fresh_context_status") == 401 for r in results.values())
print("PASS" if good else "FAIL")
sys.exit(0 if good else 1)
