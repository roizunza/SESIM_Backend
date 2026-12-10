-- Reversión de la 258 · categorías desde una columna. NO se aplica sola.
-- Quita core.asignar_clasif_capa y core.tope_categorias. Los valores que ya estén en core.capa_vector.clasif se conservan
-- (no se tocan datos). Si el servicio-procesos ya llama a asignar_clasif_capa, revertir el servicio ANTES de revertir esta migración.

begin;
drop function if exists core.asignar_clasif_capa(text, text, text);
drop function if exists core.tope_categorias();
notify pgrst, 'reload schema';
commit;
