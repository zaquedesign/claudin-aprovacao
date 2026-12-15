"""Exporta as pranchas (artboards) de um canvas do Claude Design como PNG no tamanho real.

Roda numa sessão do Claude na nuvem, depois dos passos 1 e 2 do skill artifact-emulator
(emulador instalado, arquivos do tipo, pasta project/ e uploads prontos). Uso:

  /usr/bin/python3 -I exportar_canvas.py --boot '<linha JSON do bootstrap.py>' --type-files DIR --project DIR --uploads DIR \
      --contract 0.2.47 --out DIR

Imprime uma linha JSON: {"pngs": [{"nome": "01.png", "w": 1080, "h": 1440, "path": ...}, ...]}
Nomes: pranchas verticais altas (altura/largura >= 1.7) viram NN-stories.png; as demais NN.png,
na ordem do canvas.json.
"""
import argparse, base64, json, os, re, subprocess, sys

ap = argparse.ArgumentParser()
for a in ("--boot", "--type-files", "--project", "--uploads", "--contract", "--out"):
    ap.add_argument(a, required=True)
args = ap.parse_args()

boot = json.loads(args.boot)  # a linha JSON que o bootstrap.py do artifact-emulator imprimiu
os.environ.setdefault("NO_PROXY", "127.0.0.1,localhost")
for n in ("NODE_OPTIONS", "NODE_PATH", "NODE_COMPILE_CACHE", "PLAYWRIGHT_NODEJS_PATH"):
    os.environ.pop(n, None)
os.environ["WS_NO_BUFFER_UTIL"] = os.environ["WS_NO_UTF_8_VALIDATE"] = "1"
from playwright.sync_api import sync_playwright

canvas = json.load(open(os.path.join(args.project, "canvas.json")))
ordem = canvas.get("order") or list(canvas.get("boards", {}).keys())
boards = [dict(arquivo=k, **canvas["boards"][k]) for k in ordem]
nf = ns = 0
for b in boards:
    if b["h"] / b["w"] >= 1.7:
        ns += 1; b["nome"] = "%02d-stories.png" % ns
    else:
        nf += 1; b["nome"] = "%02d.png" % nf

os.makedirs(args.out, exist_ok=True)
from PIL import Image
import io


def projeto_so_com(b):
    """Cópia do project/ cujo canvas.json só tem esta prancha (a primeira é a que abre em tela cheia)."""
    import shutil, tempfile
    d = tempfile.mkdtemp(prefix="prancha-", dir=os.path.dirname(os.path.abspath(args.project)))
    for n in os.listdir(args.project):
        o = os.path.join(args.project, n)
        if os.path.isfile(o) and not n.startswith("."):
            shutil.copyfile(o, os.path.join(d, n))
            os.chmod(os.path.join(d, n), 0o644)
        elif os.path.isdir(o) and not n.startswith("."):
            shutil.copytree(o, os.path.join(d, n))
    c = dict(canvas)
    c["order"] = [b["arquivo"]]
    c["boards"] = {b["arquivo"]: dict(canvas["boards"][b["arquivo"]], x=0, y=0)}
    json.dump(c, open(os.path.join(d, "canvas.json"), "w"), ensure_ascii=False)
    os.chmod(d, 0o755)
    return d


def exportar(b):
    """Abre um emulador novo (navegador limpo) e fotografa uma prancha aberta sozinha, no tamanho real."""
    serve = subprocess.Popen([boot["command"], "serve", args.type_files, "--shell-dir", boot["shellDir"],
                              "--runtime-dir", boot["runtimeDir"], "--contract", args.contract, "--caps-from-meta",
                              "--project", projeto_so_com(b), "--uploads", args.uploads], stdout=subprocess.PIPE, text=True)
    try:
        ready = json.loads(serve.stdout.readline())
        with sync_playwright() as pw:
            page = pw.chromium.connect_over_cdp(ready["cdp"]).contexts[0].new_page()
            page.set_viewport_size({"width": b["w"] + 320, "height": b["h"] + 380})
            page.goto(ready["shellUrl"])
            page.wait_for_function("() => (window.__frameEmulator?.diag()?.marks ?? []).some(m => m.ev === 'ready')",
                                   timeout=30000)
            page.wait_for_timeout(5000)
            art = next(f for f in page.frames if "/_f/" in f.url)
            art.get_by_role("button", name="Open artboard " + b.get("title", "")).first.click(timeout=15000)
            bb = None
            for _ in range(30):
                page.wait_for_timeout(500)
                cx = [f.frame_element().bounding_box() for f in page.frames if f.url == "about:srcdoc"]
                cx = [c for c in cx if c]
                if len(cx) == 1 and abs(cx[0]["height"] / cx[0]["width"] - b["h"] / b["w"]) < 0.01:
                    bb = cx[0]
                    break
            if not bb:
                page.screenshot(path=os.path.join(args.out, "erro-" + b["nome"]))
                raise SystemExit("prancha %s não abriu sozinha: %s" % (b["arquivo"], cx))
            page.wait_for_timeout(4000)  # fontes e imagens
            png = page.screenshot(clip={"x": bb["x"], "y": bb["y"], "width": bb["width"], "height": bb["height"]},
                                  animations="disabled")
            im = Image.open(io.BytesIO(png)).convert("RGB")
            if im.size != (b["w"], b["h"]):
                im = im.resize((b["w"], b["h"]), Image.LANCZOS)
            path = os.path.join(args.out, b["nome"])
            im.save(path)
            return {"nome": b["nome"], "prancha": b.get("title", b["arquivo"]), "w": b["w"], "h": b["h"],
                    "tamanho_na_tela": [round(bb["width"]), round(bb["height"])], "path": path}
    finally:
        serve.terminate()
        try:
            serve.wait(timeout=10)
        except subprocess.TimeoutExpired:
            serve.kill()


saida = sorted((exportar(b) for b in boards), key=lambda x: x["nome"])
print(json.dumps({"pngs": saida}, ensure_ascii=False))
