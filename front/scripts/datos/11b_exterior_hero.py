#!/usr/bin/env python3
"""
Exterior del recuadro del hero · 22-dic-2026.

Los mosaicos del satélite (Esri) se piden solo dentro del recuadro del relieve, pero MapLibre dibuja cada mosaico COMPLETO, así que la imagen
satelital se pasa del recuadro hasta el límite del mosaico y termina en un corte diagonal contra la tierra plana (la «línea de la derecha»).
Este script genera public/sesim/hero/exterior.json: lo que queda FUERA del recuadro, para dibujarlo encima del satélite:
  · k = 'mar'    → un rectángulo grande con el recuadro como hueco (se pinta con --mapa-fondo)
  · k = 'tierra' → la tierra plana de contexto.json recortada al exterior del recuadro (se pinta con --mapa-tierra)
Así el satélite solo se ve dentro del recuadro, donde el fundido del borde (relieve-borde.webp) lo lleva al color de afuera.

Uso (desde front/):  python3 scripts/datos/11b_exterior_hero.py
Requiere: shapely. El recuadro debe coincidir con LIMITES de MapaHeroVivo.jsx.
"""
import json, sys
from shapely.geometry import shape, box, mapping

O, E, S, N = -93.25, -88.35, 17.0, 21.6
caja = box(O, S, E, N)
METE = 0.03  # el hueco se achica 0.03° (≈ 10 px de relieve.jpg): el exterior se monta sobre el último tramo del borde, donde ya es opaco, y no queda costura
hueco = box(O + METE, S + METE, E - METE, N - METE)
ctx = shape(json.load(open('public/sesim/hero/contexto.json'))['geometry']).buffer(0)
tierra = ctx.difference(hueco)
mar = box(-120, 0, -60, 40).difference(hueco)
def f(k, g): return {'type': 'Feature', 'properties': {'k': k}, 'geometry': mapping(g)}
out = {'type': 'FeatureCollection', 'features': [f('mar', mar), f('tierra', tierra)]}
def redondea(o):
    if isinstance(o, float): return round(o, 4)
    if isinstance(o, (list, tuple)): return [redondea(x) for x in o]
    if isinstance(o, dict): return {k: redondea(v) for k, v in o.items()}
    return o
out = redondea(out)
txt = json.dumps(out, separators=(',', ':'))
open('public/sesim/hero/exterior.json', 'w').write(txt)
print(json.dumps({'bytes': len(txt), 'tierra_poligonos': len(tierra.geoms) if hasattr(tierra, 'geoms') else 1, 'recuadro': [O, S, E, N]}))
