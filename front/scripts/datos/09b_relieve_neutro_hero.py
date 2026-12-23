#!/usr/bin/env python3
"""
Relieve del hero en pizarra oscura con tinte verde profundo (portada oscura, opción 1 de la maqueta de paletas, 22-dic-2026).

Parte del relieve ya horneado (09_hornear_relieve_hero.py → relieve.jpg: hillshade, curvas e hidrografía sobre el mar plano) y lo
repinta en tonos pizarra-verde. Mismo recuadro y mismo tamaño que relieve.jpg (L0, L1, A0, A1 del script 09), así que el código del mapa no cambia.

Dos modos:
  · SIN --satelital (modo actual): la tierra es un verde pizarra plano (--tierra) modulado por el relieve del DEM; el mar es EXACTAMENTE --mapa-fondo.
    No hay ninguna imagen satelital: no se inventa nada, solo se cambia el color del relieve que ya existía.
  · CON --satelital imagen.jpg|png (modo previsto): la imagen satelital REAL de Campeche, en el mismo recuadro (Web Mercator;
    L0=-93.25 L1=-88.35 A0=17.0 A1=21.6), se desatura al 80 %, se atenúa al 80 %, se tiñe 30 % hacia verde profundo (#214A45) y recibe un velo
    del 12 % (#1E2B34); el relieve del DEM se aplica encima. El mar queda con su color real y el borde se funde con el fondo del mapa;
    el script IMPRIME el color de fondo que debe copiarse a --mapa-fondo / --pal-hero-fondo.

Requiere: numpy, opencv-python, Pillow.
Uso (desde front/):
  python3 scripts/datos/09b_relieve_neutro_hero.py --relieve public/sesim/hero/relieve.jpg --salida public/sesim/hero/relieve-neutro.jpg
  python3 scripts/datos/09b_relieve_neutro_hero.py ... --satelital ruta/satelital_campeche.jpg
"""
import argparse, json
import numpy as np
import cv2
from PIL import Image

ap = argparse.ArgumentParser()
ap.add_argument('--relieve', required=True)
ap.add_argument('--salida', required=True)
ap.add_argument('--satelital')
ap.add_argument('--fondo', default='0B1D29', help='color del mar/fondo del mapa (hex, sin #); debe coincidir con --mapa-fondo')
ap.add_argument('--tierra', default='29412E', help='color base de la tierra sin satélite (hex, sin #); ≈ --mapa-tierra')
a = ap.parse_args()

R = np.asarray(Image.open(a.relieve).convert('RGB')).astype(np.float32)
H, W = R.shape[:2]
BG_ORIGINAL = R[5, 5].copy()                       # color plano del mar del relieve vigente (≈ #1E2B34)
FONDO = np.array([int(a.fondo[i:i + 2], 16) for i in (0, 2, 4)], np.float32)

agua = (np.linalg.norm(R - BG_ORIGINAL, axis=2) < 14).astype(np.uint8)
agua = cv2.morphologyEx(agua, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
tierra = agua == 0
gris = cv2.cvtColor(R.astype(np.uint8), cv2.COLOR_RGB2GRAY).astype(np.float32)
m, s = np.median(gris[tierra]), gris[tierra].std()
hs = np.clip((gris - m) / (2.6 * s), -1, 1); hs[~tierra] = 0          # <0 sombra/hidrografía, >0 luz

yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
d_borde = np.minimum(np.minimum(xx, W - 1 - xx), np.minimum(yy, H - 1 - yy))
fundido = np.clip(d_borde / 70.0, 0, 1)[..., None]; fundido = fundido * fundido * (3 - 2 * fundido)

if a.satelital:
    S = np.asarray(Image.open(a.satelital).convert('RGB').resize((W, H), Image.LANCZOS)).astype(np.float32)
    g = cv2.cvtColor(np.clip(S, 0, 255).astype(np.uint8), cv2.COLOR_RGB2GRAY).astype(np.float32)[..., None]
    X = g + (S - g) * 0.80                                            # saturación 80 %
    tinte = np.array([33, 74, 69], np.float32); t = tinte / tinte.mean()
    X = X * 0.70 + (X * t) * 0.30                                     # teñido suave hacia verde profundo
    X = X * 0.80                                                      # brillo 80 %
    X = X * 0.88 + np.array([30, 43, 52], np.float32) * 0.12          # velo ligero
    X = X * (1 + 0.50 * hs[..., None]) + 18 * 0.50 * np.clip(hs, 0, 1)[..., None]
    d_mar = cv2.distanceTransform(agua, cv2.DIST_L2, 5)
    fondo_real = X[d_mar > 150].reshape(-1, 3).mean(0) * 0.92
    X = X * fundido + fondo_real * (1 - fundido)
    FONDO_FINAL = fondo_real
else:
    tierra_base = np.array([int(a.tierra[i:i + 2], 16) for i in (0, 2, 4)], np.float32)
    X = np.where(tierra[..., None], tierra_base, FONDO)
    X = np.where(tierra[..., None], X * (1 + 0.60 * hs[..., None]) + 22 * 0.60 * np.clip(hs, 0, 1)[..., None], X)
    X = X * fundido + FONDO * (1 - fundido)
    FONDO_FINAL = FONDO

X = np.clip(X, 0, 255).astype(np.uint8)
Image.fromarray(X).save(a.salida, quality=90)
tm = X[tierra & (fundido[..., 0] > 0.99)].reshape(-1, 3).mean(0)
hexa = lambda v: '#%02X%02X%02X' % tuple(int(round(float(x))) for x in v)
print(json.dumps({'modo': 'satelital real' if a.satelital else 'solo relieve DEM', 'tamano': [W, H], 'mapa_fondo': hexa(FONDO_FINAL), 'mapa_tierra_sugerido': hexa(tm)}, ensure_ascii=False))
