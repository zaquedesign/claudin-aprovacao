"""Diz se a arte exportada do canvas é diferente da que está no Drive.

  /usr/bin/python3 -I comparar.py NOVA.png ATUAL.png
Imprime {"diferenca": <média 0-255>, "trocar": true|false}. Troca a partir de 1.0
(abaixo disso é só ruído de renderização).
"""
import json, sys
from PIL import Image, ImageChops, ImageStat

nova, atual = (Image.open(p).convert("RGB") for p in sys.argv[1:3])
if nova.size != atual.size:
    print(json.dumps({"diferenca": 255, "trocar": True, "motivo": "tamanhos diferentes"}))
    sys.exit()
d = sum(ImageStat.Stat(ImageChops.difference(nova, atual)).mean) / 3
print(json.dumps({"diferenca": round(d, 2), "trocar": d >= 1.0}))
