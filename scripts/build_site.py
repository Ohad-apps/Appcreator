#!/usr/bin/env python3
"""Build _site/: gallery at root, each app under apps/<slug>/, registry + thumbs."""
import argparse, json, shutil, subprocess, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
APPS, GALLERY, SITE = ROOT / "apps", ROOT / "gallery", ROOT / "_site"
JUNK = {"node_modules", "dist", "__pycache__", ".DS_Store"}

def fail(msg):
    print(f"BUILD FAILED: {msg}", file=sys.stderr); sys.exit(1)

def copy_tree(src, dst):
    dst.mkdir(parents=True, exist_ok=True)
    for p in src.iterdir():
        if p.name in JUNK or p.name.startswith("."):
            continue
        if p.is_dir():
            copy_tree(p, dst / p.name)
        else:
            shutil.copy2(p, dst / p.name)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--write-registry", action="store_true")
    args = ap.parse_args()
    if SITE.exists():
        shutil.rmtree(SITE)
    copy_tree(GALLERY, SITE)
    registry = []
    for app_dir in sorted(p for p in APPS.iterdir() if p.is_dir()) if APPS.exists() else []:
        slug = app_dir.name
        meta_file = app_dir / "app.json"
        if not meta_file.exists():
            print(f"skip {slug}: no app.json"); continue
        try:
            meta = json.loads(meta_file.read_text())
        except Exception as e:
            fail(f"{slug}: invalid app.json: {e}")
        meta.setdefault("slug", slug)
        dest = SITE / "apps" / slug
        if (app_dir / "package.json").exists():
            cmd = ["npm", "ci"] if (app_dir / "package-lock.json").exists() else \
                  ["npm", "install", "--no-audit", "--no-fund"]
            for c in (cmd, ["npm", "run", "build"]):
                print(f"[{slug}] {' '.join(c)}")
                if subprocess.run(c, cwd=app_dir).returncode != 0:
                    fail(f"{slug}: {' '.join(c)} failed")
            if not (app_dir / "dist/index.html").exists():
                fail(f"{slug}: dist/index.html missing after build")
            copy_tree(app_dir / "dist", dest)
        else:
            if not (app_dir / "index.html").exists():
                fail(f"{slug}: no package.json and no index.html")
            copy_tree(app_dir, dest)
        thumb = ROOT / "thumbs" / f"{slug}.png"
        if thumb.exists():
            (SITE / "thumbs").mkdir(exist_ok=True)
            shutil.copy2(thumb, SITE / "thumbs" / f"{slug}.png")
            meta["thumbnail"] = f"./thumbs/{slug}.png"
        registry.append(meta)
        print(f"built {slug} ({meta.get('stack', '?')})")
    (SITE / "apps").mkdir(parents=True, exist_ok=True)
    (SITE / "apps/registry.json").write_text(json.dumps(registry, ensure_ascii=False, indent=2))
    if args.write_registry:
        (APPS / "registry.json").write_text(json.dumps(registry, ensure_ascii=False, indent=2))
    print(f"BUILD OK: {len(registry)} app(s) -> _site/")

if __name__ == "__main__":
    main()
