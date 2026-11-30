# Renders the social images (public/og/*.png) and icons with headless Chrome. Run: python3 -I scripts/social-images.py public
# Not part of the build: the images are committed, so the Worker only serves files.
import json, os, subprocess, sys
OUT = sys.argv[1]
import tempfile
S = tempfile.mkdtemp()
os.makedirs(os.path.join(S, "og"), exist_ok=True)
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
MARK = '''<svg viewBox="0 0 24 24" fill="none"><rect x="3" y="3" width="18" height="5" rx="1.5" fill="#ff5a1f"/><rect x="3" y="10" width="18" height="5" rx="1.5" fill="#ff5a1f" opacity="0.6"/><rect x="3" y="17" width="18" height="4" rx="1.5" fill="#ff5a1f" opacity="0.35"/></svg>'''
PAGES = {
  "default": ("Architecture guardrails", "for teams that ship with coding agents.", "Define your architecture once. Give it to every agent. Enforce it on every pull request."),
  "home": ("Agents write the code.", "Voxium keeps it in shape.", "Architecture rules for every coding agent and every pull request, on GitHub and GitLab."),
  "how-it-works": ("Define once.", "Enforce on every change.", "Infer your architecture, review it, and check every pull request against the rules on its base branch."),
  "agents": ("Give agents the rules", "before they write.", "CLAUDE.md, AGENTS.md and an MCP server, so Claude Code, Cursor and Codex stay inside your architecture."),
  "pricing": ("Simple pricing", "for teams that ship with agents.", "Free for solo developers. Team and Organization plans for many repositories."),
  "security": ("Your code stays yours.", "We keep results, not code.", "Code is read in memory for each check. Approvals are per exact commit, and agents can never give them."),
  "docs": ("Voxium docs", "Set up, write rules, ship.", "Guides to setup, rules, pull requests, coding agents, GitLab, Python, Go, the CLI and CI."),
}
CSS = '''
*{margin:0;box-sizing:border-box}
body{width:1200px;height:630px;background:#0a0a0a;color:#f3f2ef;font-family:"Inter","SF Pro Display",-apple-system,"Helvetica Neue",Arial,sans-serif;overflow:hidden;position:relative}
.grid{position:absolute;inset:0;background-image:linear-gradient(rgba(255,255,255,.045) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.045) 1px,transparent 1px);background-size:60px 60px;mask-image:radial-gradient(ellipse at 70% 40%,#000 20%,transparent 75%)}
.glow{position:absolute;width:760px;height:760px;right:-220px;top:-300px;background:radial-gradient(circle,rgba(255,90,31,.38),rgba(255,90,31,0) 62%)}
.wrap{position:absolute;inset:0;padding:72px 80px;display:flex;flex-direction:column;justify-content:space-between}
.brand{display:flex;align-items:center;gap:16px;font-size:34px;font-weight:600;letter-spacing:-.02em}
.brand svg{width:44px;height:44px}
h1{font-size:76px;line-height:1.02;letter-spacing:-.045em;font-weight:500;max-width:980px}
h1 span{color:#a7a6a2}
p{font-size:28px;line-height:1.4;color:#a7a6a2;max-width:880px;margin-top:28px}
.foot{display:flex;justify-content:space-between;align-items:center;font-size:22px;color:#6f6e6a;font-family:ui-monospace,"SF Mono",Menlo,monospace;letter-spacing:.08em;text-transform:uppercase}
.pill{color:#ff8a3d}
.layers{position:absolute;right:80px;top:64px;display:grid;gap:10px;width:200px;opacity:.9}
.layers div{height:30px;border-radius:10px;border:1px solid rgba(255,255,255,.12);background:linear-gradient(180deg,#1b1b1b,#111)}
.layers div:first-child{background:linear-gradient(145deg,#ff9a5a,#c2300a);border-color:rgba(255,200,160,.5)}
'''
def page(key, a, b, p):
    return f'''<!doctype html><html><head><meta charset="utf-8"><style>{CSS}</style></head><body><div class="grid"></div><div class="glow"></div>
<div class="layers"><div></div><div></div><div></div></div>
<div class="wrap"><div class="brand">{MARK}<span>Voxium</span></div>
<div><h1>{a}<br><span>{b}</span></h1><p>{p}</p></div>
<div class="foot"><span>voxium</span><span class="pill">Architecture, kept on purpose</span></div></div></body></html>'''
def icon(size, pad, bg=True, radius=0.22):
    inner = size - 2*pad
    return f'''<!doctype html><html><head><meta charset="utf-8"><style>*{{margin:0}}html,body{{width:{size}px;height:{size}px;background:transparent;overflow:hidden}}
.b{{width:{size}px;height:{size}px;border-radius:{int(size*radius)}px;background:{"#0a0a0a" if bg else "transparent"};display:grid;place-items:center}}
.b svg{{width:{inner}px;height:{inner}px}}</style></head><body><div class="b">{MARK}</div></body></html>'''
def shoot(html, name, w, h):
    f = os.path.join(S, name + ".html")
    open(f, "w").write(html)
    out = os.path.join(OUT, name + ".png")
    import tempfile, time
    for attempt in range(4):
      prof = tempfile.mkdtemp(dir=S)
      r = subprocess.run([CHROME, "--headless=new", f"--user-data-dir={prof}", "--no-first-run", "--no-default-browser-check", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1",
                    "--default-background-color=00000000", f"--window-size={w},{h}", f"--screenshot={out}", "file://" + f],
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
      if r.returncode == 0 and os.path.exists(out): return out
      time.sleep(1.5)
    raise SystemExit(f"could not render {name}")
os.makedirs(os.path.join(OUT, "og"), exist_ok=True)
for k, (a, b, p) in PAGES.items():
    shoot(page(k, a, b, p), "og/" + k, 1200, 630)
shoot(icon(180, 30), "apple-icon", 180, 180)
shoot(icon(512, 80), "icon-512", 512, 512)
shoot(icon(192, 30), "icon-192", 192, 192)
shoot(icon(32, 3, radius=0.2), "favicon-32", 32, 32)
print("done")
