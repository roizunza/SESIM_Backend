"""Pruebas unitarias de las funciones puras de categorias de ingesta.py (sin base ni red).
Uso (desde servicio-procesos/):  DATABASE_URL=x JWT_SECRET=x python3 pruebas/prueba_unidades_categorias.py"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from fastapi import HTTPException  # noqa: E402
import ingesta as g  # noqa: E402

ok = fa = 0


def check(nombre, cond):
    global ok, fa
    ok, fa = (ok + 1, fa) if cond else (ok, fa + 1)
    print(("OK    " if cond else "FALLA ") + nombre)


SC = "Sin categoría"
check("U1 None -> Sin categoría", g.valor_categoria(None) == SC)
check("U2 '' -> Sin categoría", g.valor_categoria("") == SC)
check("U3 solo espacios/tab/CRLF -> Sin categoría", g.valor_categoria("  \t\r\n ") == SC)
check("U4 recorta extremos: ' Alta ' -> 'Alta'", g.valor_categoria(" Alta ") == "Alta")
check("U5 recorta tab y CRLF", g.valor_categoria("\tAlta\r\n") == "Alta")
check("U6 NO recorta el espacio duro U+00A0", g.valor_categoria("Alta ") == "Alta ")
check("U7 no toca los espacios internos", g.valor_categoria("Zona  norte") == "Zona  norte")
check("U8 distingue mayusculas y acentos", len({g.valor_categoria(x) for x in ("Álamo", "alamo", "Alamo", "ÁLAMO")}) == 4)
check("U9 entero -> texto", g.valor_categoria(7) == "7" and g.valor_categoria(0) == "0")

est = {"tipo": "ruleRenderer", "reglas": [
    {"campo": "clasif", "valor": "A", "catch_all": False}, {"campo": "clasif", "valor": "B", "catch_all": False}, {"catch_all": True}]}
check("U10 ruleRenderer con reglas sobre clasif es por categorias", g.estilo_por_categorias(est) is True)
check("U11 singleSymbol no es por categorias", g.estilo_por_categorias({"tipo": "singleSymbol"}) is False)
check("U12 ruleRenderer sobre otro campo no es por categorias", g.estilo_por_categorias({"tipo": "ruleRenderer", "reglas": [{"campo": "otro", "valor": "A"}]}) is False)
check("U13 {} / None / lista / texto no son por categorias", not any(g.estilo_por_categorias(x) for x in ({}, None, [], "x", {"tipo": "ruleRenderer"})))
check("U14 valores_sin_regla: A,B cubiertos; C y 'Sin categoría' no", g.valores_sin_regla(est, ["A", "B", "C", SC]) == sorted(["C", SC]))
check("U15 catch_all NO cubre valores", g.valores_sin_regla(est, ["X"]) == ["X"])
check("U16 regla con valor numerico 1 cubre el texto '1'", g.valores_sin_regla({"reglas": [{"campo": "clasif", "valor": 1}]}, ["1"]) == [])
check("U17 comparacion exacta: 'a' no cubre 'A'", g.valores_sin_regla(est, ["a"]) == ["a"])


def codigo(f, *a):
    try:
        f(*a)
        return None
    except HTTPException as e:
        return e.status_code


check("U18 b2: por categorias sin columna -> codigo dado (422)", codigo(g._exigir_columna_con_estilo, est, None, 422) == 422)
check("U19 b2: por categorias sin columna -> 409 al aprobar", codigo(g._exigir_columna_con_estilo, est, None, 409) == 409)
check("U20 columna con estilo que no es por categorias -> 422", codigo(g._exigir_columna_con_estilo, {"tipo": "singleSymbol"}, "c", 422) == 422)
check("U21 sin columna y estilo unico: pasa", codigo(g._exigir_columna_con_estilo, {"tipo": "singleSymbol"}, None, 422) is None)
check("U22 cobertura: valor sin regla -> codigo dado", codigo(g._exigir_cobertura, est, "col", ["A", "Z"], 409) == 409)
check("U23 cobertura 100 %: pasa", codigo(g._exigir_cobertura, est, "col", ["A", "B"], 409) is None)
try:
    g._exigir_cobertura(est, "col", [f"V{i}" for i in range(8)], 422)
except HTTPException as e:
    check("U24 el mensaje nombra 5 valores y dice 'y 3 mas'", e.detail.count('"V') == 5 and "y 3 mas" in e.detail)
check("U25 _leer_estilo_json: vacio -> None; objeto -> dict; lista -> 422; basura -> 422",
      g._leer_estilo_json(None) is None and g._leer_estilo_json("  ") is None and g._leer_estilo_json('{"tipo":"x"}') == {"tipo": "x"}
      and codigo(g._leer_estilo_json, "[1]") == 422 and codigo(g._leer_estilo_json, "{x") == 422)
print(f"\nRESULTADO: {ok} OK, {fa} FALLA")
sys.exit(1 if fa else 0)
