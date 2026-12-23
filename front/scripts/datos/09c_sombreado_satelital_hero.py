#!/usr/bin/env python3
"""
Capa de sombreado del hero (portada oscura, opción 1: pizarra oscura + tinte verde profundo) · 22-dic-2026.

Genera dos imágenes RGBA SIN colores de satélite que se colocan ENCIMA de la imagen satelital en vivo (Esri World Imagery, la misma fuente
que ya usa el geovisor):
  · public/sesim/hero/relieve-sombreado.webp: relieve del DEM (sombras oscuras / luces claras) DIFUMINADO (sin curvas ni hidrografía finas: así
    el satélite manda), más un teñido verde profundo suave y un velo pizarra ligero (12 %, #1E2B34). MapaHeroVivo.jsx la muestra con
    SOMBREADO_OPACIDAD (hoy 0.3), así que el DEM es muy transparente.
  · public/sesim/hero/relieve-borde.webp: solo el fundido en el borde (70 px sobre mar, 170 px sobre tierra, medidos en relieve.jpg) (hacia el color del mar donde hay mar y hacia el de la tierra plana donde hay tierra) (siempre opaca, para que el
    recuadro del satélite no se corte aunque el sombreado sea transparente).
El satélite se atenúa en el navegador (MapaHeroVivo.jsx: saturación 80 %, brillo 80 %); estas imágenes no contienen ningún píxel de satélite.

Formato WebP con transparencia (lo leen Chrome, Edge, Firefox y Safari ≥ 14).
Requiere: numpy, opencv-python, Pillow.
Uso (desde front/):
  python3 scripts/datos/09c_sombreado_satelital_hero.py --relieve public/sesim/hero/relieve.jpg --salida public/sesim/hero/relieve-sombreado.webp
"""
import argparse, json
import numpy as np
import cv2
from PIL import Image

ap = argparse.ArgumentParser()
ap.add_argument('--relieve', required=True)
ap.add_argument('--salida', required=True, help='relieve-sombreado.webp')
ap.add_argument('--salida-borde', default=None, help='relieve-borde.webp (por omisión, junto a --salida)')
ap.add_argument('--difuminado', type=float, default=4.0, help='desenfoque gaussiano del relieve (sigma en px de relieve.jpg, que mide 2400 de ancho)')
ap.add_argument('--ancho', type=int, default=1800, help='ancho final en px (mismo recuadro; el alto sale proporcional)')
ap.add_argument('--calidad', type=int, default=80)
ap.add_argument('--fondo', default='0B1D29', help='color de fondo del mapa (hex sin #); = --mapa-fondo')
ap.add_argument('--fundido-mar', type=float, default=70.0, help='ancho (px de relieve.jpg) del fundido del borde donde hay mar')
ap.add_argument('--fundido-tierra', type=float, default=170.0, help='ancho del fundido del borde donde hay tierra (más ancho: el satélite y la tierra plana no tienen el mismo tono y un fundido corto deja una franja diagonal)')
ap.add_argument('--tierra', default='2C4431', help='color de la tierra plana de contexto (hex sin #); = --mapa-tierra. El borde sobre tierra se funde a este color')
ap.add_argument('--sombra', type=float, default=0.50, help='opacidad máxima de las sombras')
ap.add_argument('--luz', type=float, default=0.20, help='opacidad máxima de las luces')
ap.add_argument('--tinte', type=float, default=0.18, help='opacidad del teñido verde profundo (color 28 6E 5F)')
ap.add_argument('--velo', type=float, default=0.12, help='opacidad del velo pizarra (color 1E2B34)')
a = ap.parse_args()

hexa = lambda h: np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)], np.float32)
R = np.asarray(Image.open(a.relieve).convert('RGB')).astype(np.float32)
H, W = R.shape[:2]
BG0 = R[5, 5].copy()
agua = (np.linalg.norm(R - BG0, axis=2) < 14).astype(np.uint8)
agua = cv2.morphologyEx(agua, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
tierra = agua == 0
gris = cv2.cvtColor(R.astype(np.uint8), cv2.COLOR_RGB2GRAY).astype(np.float32)
m, s = np.median(gris[tierra]), gris[tierra].std()
gris = np.where(tierra, gris, m)                    # el mar no entra al desenfoque
if a.difuminado > 0: gris = cv2.GaussianBlur(gris, (0, 0), a.difuminado)
hs = np.clip((gris - m) / (2.6 * s), -1, 1); hs[~tierra] = 0

yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
d = np.minimum(np.minimum(xx, W - 1 - xx), np.minimum(yy, H - 1 - yy))
mt = cv2.GaussianBlur(tierra.astype(np.float32), (0, 0), 6.0)[..., None]   # 1 = tierra, 0 = mar (suavizado)
ancho_f = a.fundido_mar + (a.fundido_tierra - a.fundido_mar) * mt[..., 0]
f = np.clip(d / ancho_f, 0, 1); f = f * f * (3 - 2 * f)

# composición «over» en RGBA premultiplicado
C = np.zeros((H, W, 3), np.float32); A = np.zeros((H, W), np.float32)
def encima(rgb, alfa):
    global C, A
    alfa = np.broadcast_to(alfa, (H, W)).astype(np.float32)
    C = rgb * alfa[..., None] + C * (1 - alfa[..., None]); A = alfa + A * (1 - alfa)
encima(hexa('286E5F'), np.float32(a.tinte))
encima(hexa('1E2B34'), np.float32(a.velo))
encima(np.zeros(3, np.float32), np.clip(-hs, 0, 1) * a.sombra)
encima(np.full(3, 255, np.float32), np.clip(hs, 0, 1) * a.luz)
rgb = np.where(A[..., None] > 1e-4, C / np.maximum(A[..., None], 1e-4), 0)
out = np.dstack([np.clip(rgb, 0, 255), np.clip(A * 255, 0, 255)]).astype(np.uint8)
img = Image.fromarray(out, 'RGBA')
# borde: opaco en el extremo y transparente hacia adentro. El color es el del MAR donde hay mar y el de la TIERRA PLANA donde hay tierra: si se
# fundiera todo a azul, en los bordes de tierra (este, sur y oeste) quedaría una franja oscura contra la tierra verde de afuera (22-dic-2026).
color_borde = hexa(a.fondo) * (1 - mt) + hexa(a.tierra) * mt
borde = np.dstack([color_borde, np.clip((1 - f) * 255, 0, 255)[..., None]]).astype(np.uint8)
img_b = Image.fromarray(borde, 'RGBA')
if a.ancho and a.ancho != W:
    tam = (a.ancho, round(H * a.ancho / W))
    img = img.resize(tam, Image.LANCZOS); img_b = img_b.resize(tam, Image.LANCZOS)
img.save(a.salida, 'WEBP', quality=a.calidad, alpha_quality=a.calidad, method=6)
salida_b = a.salida_borde or str(a.salida).replace('relieve-sombreado', 'relieve-borde')
img_b.save(salida_b, 'WEBP', quality=a.calidad, alpha_quality=a.calidad, method=6)
print(json.dumps({'tamano': list(img.size), 'alfa_media_interior': round(float(A[f > 0.99].mean()), 3), 'fondo': '#' + a.fondo.upper(), 'borde': salida_b}))
