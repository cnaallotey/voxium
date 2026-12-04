# Renders the social images (public/og/*.png) and icons with headless Chrome. Run, with the dev server up:
#   python3 -I scripts/social-images.py public [http://localhost:3000]
# The social images are photographs of /og-card/<key> (app/(marketing)/og-card), which draws each page's headline and
# jungle scene with the site's own components; that route exists in development only. Not part of the build: the
# images are committed, so the Worker only serves files.
import json, os, subprocess, sys
OUT = sys.argv[1]
import tempfile
S = tempfile.mkdtemp()
os.makedirs(os.path.join(S, "og"), exist_ok=True)
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
MARK = '''<svg viewBox="0 0 24 24" fill="none"><rect x="3" y="3" width="18" height="5" rx="1.5" fill="#ff5a1f"/><rect x="3" y="10" width="18" height="5" rx="1.5" fill="#ff5a1f" opacity="0.6"/><rect x="3" y="17" width="18" height="4" rx="1.5" fill="#ff5a1f" opacity="0.35"/></svg>'''
BASE = (sys.argv[2] if len(sys.argv) > 2 else "http://localhost:3000").rstrip("/")
KEYS = ["default", "home", "how-it-works", "agents", "pricing", "security", "docs"]
def icon(size, pad, bg=True, radius=0.22):
    inner = size - 2*pad
    return f'''<!doctype html><html><head><meta charset="utf-8"><style>*{{margin:0}}html,body{{width:{size}px;height:{size}px;background:transparent;overflow:hidden}}
.b{{width:{size}px;height:{size}px;border-radius:{int(size*radius)}px;background:{"#0a0a0a" if bg else "transparent"};display:grid;place-items:center}}
.b svg{{width:{inner}px;height:{inner}px}}</style></head><body><div class="b">{MARK}</div></body></html>'''
def shoot(html, name, w, h, url=None):
    if url is None:
        f = os.path.join(S, name + ".html")
        open(f, "w").write(html)
        url = "file://" + f
    out = os.path.join(OUT, name + ".png")
    import tempfile, time
    for attempt in range(4):
      prof = tempfile.mkdtemp(dir=S)
      r = subprocess.run([CHROME, "--headless=new", f"--user-data-dir={prof}", "--no-first-run", "--no-default-browser-check", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1",
                    "--default-background-color=00000000", "--virtual-time-budget=6000", f"--window-size={w},{h}", f"--screenshot={out}", url],
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
      if r.returncode == 0 and os.path.exists(out): return out
      time.sleep(1.5)
    raise SystemExit(f"could not render {name}")
os.makedirs(os.path.join(OUT, "og"), exist_ok=True)
for k in KEYS:
    shoot(None, "og/" + k, 1200, 630, url=f"{BASE}/og-card/{k}")
shoot(icon(180, 30), "apple-icon", 180, 180)
shoot(icon(512, 80), "icon-512", 512, 512)
shoot(icon(192, 30), "icon-192", 192, 192)
shoot(icon(32, 3, radius=0.2), "favicon-32", 32, 32)
print("done")
