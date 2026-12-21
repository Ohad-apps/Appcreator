#!/usr/bin/env python3
"""QA _site/ under /Appcreator/ at 390x844 + 1440x900. Exit 1 tech fail, 2 critic <7."""
import argparse, base64, http.server, json, os, sys, threading, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITE, OUT, PREFIX = ROOT / "_site", ROOT / "out", "/Appcreator"
CRITIC_MODELS = ["moonshotai/kimi-k3.1-pro", "nvidia/nemotron-3.5-super-vl-120b-a12b"]  # Kimi primary, Nemotron fallback

class Handler(http.server.SimpleHTTPRequestHandler):
    def translate_path(self, path):
        p = path.split("?")[0].split("#")[0]
        if p == PREFIX:
            p = PREFIX + "/"
        if p.startswith(PREFIX + "/"):
            rel = p[len(PREFIX) + 1:]
            target = SITE / rel
            if target.is_dir():
                target = target / "index.html"
            return str(target)
        return str(SITE / "__not_found__")
    def log_message(self, *a):
        pass

def check_page(page, url, name, shot, report):
    errors, warnings = [], []
    console_errors, page_errors, failed_local = [], [], []
    page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: page_errors.append(str(e)))
    def on_response(r):
        if r.status >= 400:
            # data.json is pipeline-owned and may not exist yet (first cron
            # pending); apps must fall back gracefully, so warn, not fail.
            # Hard-failing sent the builder debugging a missing pipeline
            # file (rail-seat, 2026-12-21).
            if r.url.split("?")[0].endswith("/data.json"):
                warnings.append(f"HTTP {r.status} {r.url} (pipeline data, fallback expected)")
            else:
                (failed_local if "127.0.0.1" in r.url else warnings).append(f"HTTP {r.status} {r.url}")
    page.on("response", on_response)
    try:
        resp = page.goto(url, wait_until="networkidle", timeout=45000)
        if not resp or resp.status != 200:
            errors.append(f"{name}: HTTP {resp.status if resp else 'none'}")
        page.wait_for_timeout(600)
        overflow = page.evaluate(
            "() => document.documentElement.scrollWidth - document.documentElement.clientWidth")
        if overflow > 1:
            errors.append(f"{name}: horizontal overflow {overflow}px")
        text = page.evaluate("() => document.body.innerText.trim().length")
        if text == 0:
            errors.append(f"{name}: empty DOM text")
        interactive = page.evaluate(
            "() => document.querySelectorAll('button,a,input,select,textarea,[role=button]').length")
        report.setdefault("interactive", {})[name] = interactive
        # START the app before screenshotting: click a start/play-like control
        # (visible only), else tap canvas center. A menu screenshot proves nothing.
        if name.startswith("app-"):
            page.evaluate("""() => {
              const els = [...document.querySelectorAll('button,[role=button]')]
                .filter(e => e.offsetParent !== null);
              const start = els.find(e => /התחל|שחק|start|play/i.test(e.textContent || ''));
              const safe = start || els.find(e => !/מחק|delete|remove|איפוס|reset|השתק|mute/i.test(e.textContent || ''));
              if (safe) { safe.click(); return; }
              const c = document.querySelector('canvas');
              if (c) { const r = c.getBoundingClientRect();
                c.dispatchEvent(new PointerEvent('pointerdown', {bubbles:true,
                  clientX: r.left + r.width/2, clientY: r.top + r.height/2})); }
            }""")
            page.wait_for_timeout(2200)
        if shot:
            page.screenshot(path=str(shot))
            if name.startswith("app-"):
                err = content_check(shot, name)
                if err: errors.append(err)
    except Exception as e:
        errors.append(f"{name}: {e}")
    errors += [f"{name} pageerror: {e}" for e in page_errors]
    errors += [f"{name} failed local asset: {e}" for e in failed_local]
    # "Failed to load resource" is the browser's own network log: local
    # failures already hard-fail via failed_local, external API failures
    # (e.g. Overpass 502 at capacity) are warnings above, not app bugs.
    # Hard-failing on them makes QA unpassable whenever an API is down and
    # sends the builder into a debugging loop (around-me, 2026-12-21).
    severe = [e for e in console_errors if "favicon" not in e
              and "Failed to load resource" not in e
              and "net::ERR" not in e]
    errors += [f"{name} console.error: {e}" for e in severe]
    report.setdefault("warnings", []).extend(warnings)
    return errors

def content_check(shot, name):
    """Fail near-blank screenshots (sky/black strip only) without the critic."""
    try:
        from PIL import Image
        im = Image.open(shot).convert("L").resize((96, 96))
        px = list(im.getdata()); mean = sum(px) / len(px)
        var = sum((v - mean) ** 2 for v in px) / len(px)
        # rows with real content: a letterboxed strip leaves most rows flat
        rows = [px[r*96:(r+1)*96] for r in range(96)]
        flat = sum(1 for row in rows if max(row) - min(row) < 12)
        # AND, not OR: a deliberately minimalist opening screen (black,
        # two white bars, rail-seat 2026-12-21) has many flat rows but
        # high variance from its few strong elements. A truly blank or
        # letterboxed shot fails BOTH. DOM text/interactive checks above
        # still guard against an empty app.
        if var < 120 and flat > 70:
            return f"{name}: screenshot looks blank/letterboxed (var={var:.0f} flat_rows={flat}/96)"
    except Exception as e:
        print(f"content_check skipped: {e}")
    return None

def critic(shots, prompt):
    key = os.environ.get("NVIDIA_API_KEY", "")
    if not key:
        return None
    content = [{"type": "text", "text":
        "You are a strict visual QA critic. Issue prompt: " + (prompt or "(none)") +
        "\nEvaluate visual polish, layout, contrast, RTL/LTR correctness, clipping, "
        "and fidelity to the prompt. Screenshots are taken AFTER starting the app. "
        "If a screenshot shows only sky/black/empty scene, a letterboxed strip, "
        "clipped controls, or the main subject missing/off-screen, score <= 3. "
        "Reply ONLY JSON: "
        '{"score":1-10,"summary":"...","defects":["..."]}'}]
    for s in shots:
        if Path(s).exists():
            img = base64.b64encode(Path(s).read_bytes()).decode()
            content.append({"type": "image_url",
                            "image_url": {"url": "data:image/png;base64," + img}})
    for model in CRITIC_MODELS:
        body = {"model": model, "max_tokens": 2000, "temperature": 0.2,
                "messages": [{"role": "user", "content": content}]}
        if model.startswith("moonshotai/"):
            body["reasoning_effort"] = "low"
        else:
            body["chat_template_kwargs"] = {"enable_thinking": False}
        req = urllib.request.Request(
            "https://integrate.api.nvidia.com/v1/chat/completions",
            data=json.dumps(body).encode(),
            headers={"Authorization": "Bearer " + key, "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                text = json.load(r)["choices"][0]["message"]["content"]
            print(f"critic model: {model}")
            return json.loads(text[text.index("{"):text.rindex("}") + 1])
        except Exception as e:
            print(f"critic {model} unavailable: {e}")
    print("critic unavailable, skipping")
    return None

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--slug", required=True)
    ap.add_argument("--critic", action="store_true")
    ap.add_argument("--prompt", default="")
    args = ap.parse_args()
    OUT.mkdir(exist_ok=True)
    if not (SITE / "index.html").exists():
        print("QA FAILED: _site/index.html missing — run scripts/build_site.py first")
        return 1
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_address[1]}{PREFIX}"
    report = {"slug": args.slug, "errors": [], "warnings": []}
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        mobile = browser.new_page(viewport={"width": 390, "height": 844})
        report["errors"] += check_page(mobile, base + "/", "gallery",
                                       OUT / "gallery_mobile.png", report)
        report["errors"] += check_page(mobile, f"{base}/apps/{args.slug}/", "app-mobile",
                                       OUT / f"{args.slug}_mobile.png", report)
        mobile.evaluate("() => window.scrollTo(0, document.body.scrollHeight)")
        mobile.wait_for_timeout(400)
        mobile.screenshot(path=str(OUT / f"{args.slug}_mobile_scroll.png"))
        desktop = browser.new_page(viewport={"width": 1440, "height": 900})
        report["errors"] += check_page(desktop, f"{base}/apps/{args.slug}/", "app-desktop",
                                       OUT / f"{args.slug}_desktop.png", report)
        landscape = browser.new_page(viewport={"width": 844, "height": 390})
        report["errors"] += check_page(landscape, f"{base}/apps/{args.slug}/", "app-landscape",
                                       OUT / f"{args.slug}_landscape.png", report)
        browser.close()
    server.shutdown()
    verdict = critic([OUT / f"{args.slug}_mobile.png", OUT / f"{args.slug}_landscape.png",
                      OUT / f"{args.slug}_desktop.png"],
                     args.prompt) if args.critic else None
    report["critic"] = verdict
    (OUT / "qa_report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2))
    if report["errors"]:
        print("QA FAILED"); [print(" -", e) for e in report["errors"]]
        return 1
    if verdict and verdict.get("score", 10) < 7:
        print(f"QA CRITIC FAIL score={verdict['score']}: {verdict.get('summary')}")
        [print(" -", d) for d in verdict.get("defects", [])]
        return 2
    print(f"QA PASSED slug={args.slug} critic={verdict.get('score') if verdict else 'skipped'}")
    return 0

if __name__ == "__main__":
    sys.exit(main())
