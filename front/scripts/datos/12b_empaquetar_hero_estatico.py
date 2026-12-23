#!/usr/bin/env python3
"""
Imágenes fijas del hero para equipos SIN WebGL2, PASO 2 de 2: empaqueta las capturas de 12_hornear_hero_estatico.mjs.

Entrada (carpeta de capturas):  <vista>-completa.png, <vista>-base.png, <vista>-tiempo.png, <vista>-capa-{completa,base}-{negro,blanco}.png, medidas.json, puntos.json   (vista = amplio | medio | movil)
Salida (public/sesim/hero):
  hero-estatico-<vista>.webp          vista completa (imagen fija de siempre)
  hero-estatico-<vista>-base.webp     vista sin red vial (fondo mientras corre la animación)
  hero-estatico-<vista>-capa.webp / -capa-base.webp   la CAPA que va ENCIMA del satélite (RGBA: DEM translúcido, fundido del borde, exterior plano, localidades;
                                      la «-capa» además lleva la red vial). Se despeja de dos capturas (sobre negro y sobre blanco): alfa = 1 − (blanco − negro)/255.
  hero-estatico-sat.json              por vista, la homografía que coloca los mosaicos de Esri (zoom z, píxeles de Mercator) sobre la imagen (ver satelite.js)
  hero-estatico-<vista>-tiempo.png    momento de encendido de cada píxel de la red (1..254; 0 = no es red), los píxeles de la red conservan su momento y la franja de ±6 px a su alrededor toma el del vecino más temprano, para cubrir
                                      la sombra y el resplandor de cada tramo; gris de 8 bits SIN perfil de color

Uso:  python scripts/datos/12b_empaquetar_hero_estatico.py scripts/datos/_hornear_tmp public/sesim/hero
Requiere Pillow y numpy.
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

ENTRADA = Path(sys.argv[1] if len(sys.argv) > 1 else 'scripts/datos/_hornear_tmp')
SALIDA = Path(sys.argv[2] if len(sys.argv) > 2 else 'public/sesim/hero')
ENSANCHE = 13  # píxeles (impar): ≈ ±6 px alrededor de cada tramo, lo que ocupan la sombra y el resplandor

medidas = json.load(open(ENTRADA / 'medidas.json'))
puntos = json.load(open(ENTRADA / 'puntos.json'))
resumen = {}
sat = {'teselas': 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', 'limites': {'o': -93.25, 'e': -88.35, 's': 17.0, 'n': 21.6}, 'vistas': {}}
ZOOM_SAT = {'amplio': 8, 'medio': 8, 'movil': 7}   # nivel de los mosaicos: ≈ 1 mosaico de 256 px por cada ~240 px de pantalla; en celular uno menos (menos descarga)

def mercator(lon, lat, z):
    n = 256 * 2 ** z
    x = (lon + 180) / 360 * n
    y = (1 - np.log(np.tan(np.radians(lat)) + 1 / np.cos(np.radians(lat))) / np.pi) / 2 * n
    return x, y

def homografia(origen, destino):
    # DLT: 4 o más pares (u,v) → (x,y); h33 = 1
    A, b = [], []
    for (u, v), (x, y) in zip(origen, destino):
        A.append([u, v, 1, 0, 0, 0, -x * u, -x * v]); b.append(x)
        A.append([0, 0, 0, u, v, 1, -y * u, -y * v]); b.append(y)
    h = np.linalg.lstsq(np.array(A, float), np.array(b, float), rcond=None)[0]
    return np.append(h, 1.0).reshape(3, 3)

def capa_rgba(vista, nombre, caja):
    n = np.asarray(Image.open(ENTRADA / f'{vista}-{nombre}-negro.png').convert('RGB').crop(caja)).astype(np.float64)
    b = np.asarray(Image.open(ENTRADA / f'{vista}-{nombre}-blanco.png').convert('RGB').crop(caja)).astype(np.float64)
    alfa = np.clip(1 - (b - n).mean(axis=2) / 255.0, 0, 1)
    color = np.where(alfa[..., None] > 1e-3, n / np.maximum(alfa[..., None], 1e-3), 0)
    return Image.fromarray(np.dstack([np.clip(color, 0, 255), alfa * 255]).round().astype(np.uint8), 'RGBA')

for vista in ('amplio', 'medio', 'movil'):
    # la captura puede traer 1 px de más abajo (el alto del recuadro es fraccionario): se recorta al tamaño real del mapa
    caja = (0, 0, medidas[vista]['ancho'], medidas[vista]['alto'])
    completa = Image.open(ENTRADA / f'{vista}-completa.png').convert('RGB').crop(caja)
    base = Image.open(ENTRADA / f'{vista}-base.png').convert('RGB').crop(caja)
    t = np.array(Image.open(ENTRADA / f'{vista}-tiempo.png').convert('RGB').crop(caja))[..., 0].astype(np.uint8)
    assert completa.size == base.size == (t.shape[1], t.shape[0]), f'{vista}: tamaños distintos'
    # el rojo ya trae el código 1..254; 0 = fondo. Se ensancha con el mínimo (los vecinos toman el momento más temprano).
    t255 = np.where(t == 0, 255, t).astype(np.uint8)
    mn = np.array(Image.fromarray(t255, 'L').filter(ImageFilter.MinFilter(ENSANCHE)))
    # los píxeles de la red conservan SU momento (si no, en las zonas densas todo tomaría el del tramo más temprano); solo la franja de alrededor
    # (sombra y resplandor) toma el del tramo más cercano en el tiempo.
    tiempo = np.where(t > 0, t, np.where(mn == 255, 0, mn)).astype(np.uint8)
    completa.save(SALIDA / f'hero-estatico-{vista}.webp', 'WEBP', quality=85, method=6)
    base.save(SALIDA / f'hero-estatico-{vista}-base.webp', 'WEBP', quality=85, method=6)
    Image.fromarray(tiempo, 'L').save(SALIDA / f'hero-estatico-{vista}-tiempo.png', optimize=True)
    # CAPA sobre el satélite (RGBA) y homografía de los mosaicos
    capa_rgba(vista, 'capa-completa', caja).save(SALIDA / f'hero-estatico-{vista}-capa.webp', 'WEBP', quality=88, alpha_quality=90, method=6)
    capa_rgba(vista, 'capa-base', caja).save(SALIDA / f'hero-estatico-{vista}-capa-base.webp', 'WEBP', quality=88, alpha_quality=90, method=6)
    z = ZOOM_SAT[vista]
    P = puntos[vista]
    mer = [mercator(p['lon'], p['lat'], z) for p in P]
    x0, y0 = min(m[0] for m in mer[:4]), min(m[1] for m in mer[:4])
    loc = [(m[0] - x0, m[1] - y0) for m in mer]
    pant = [(p['x'], p['y']) for p in P]
    H = homografia(loc[:4], pant[:4])
    def aplica(u, v): w = H[2, 0] * u + H[2, 1] * v + 1; return ((H[0, 0] * u + H[0, 1] * v + H[0, 2]) / w, (H[1, 0] * u + H[1, 1] * v + H[1, 2]) / w)
    err = max(float(np.hypot(*(np.array(aplica(*l)) - np.array(p)))) for l, p in zip(loc[4:], pant[4:]))
    assert err < 1.0, f'{vista}: la homografía no reproduce los puntos de comprobación (error {err:.2f} px): la vista no es plana?'
    sat['vistas'][vista] = {'z': z, 'ancho': completa.size[0], 'alto': completa.size[1], 'origen': [x0, y0], 'H': [float(h) for h in H.flatten()], 'error_px': round(err, 3)}
    resumen[vista] = dict(error_homografia_px=round(err, 3), tamano=completa.size, pixeles_red=int((tiempo > 0).sum()), codigos=[int(tiempo[tiempo > 0].min()), int(tiempo.max())])
json.dump(sat, open(SALIDA / 'hero-estatico-sat.json', 'w'), separators=(',', ':'))
print(json.dumps(resumen, ensure_ascii=False))
