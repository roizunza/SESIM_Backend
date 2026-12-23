-- Reversión de la 264 · Quita api.fn_reporte_devoluciones (el reporte R4 del Auditor). NO se aplica sola.
-- No hay datos que perder: la 264 no creó tablas ni columnas, solo esa función de lectura. Los paneles de «Devoluciones», api.fn_pendientes_rechazo y
-- core.rechazo_seguimiento no cambian en ningún sentido. Después de revertir, el front (cuando exista) debe volver a mostrar R4 como «próximamente».
begin;
drop function if exists api.fn_reporte_devoluciones(date, date, text);
notify pgrst, 'reload schema';
commit;
