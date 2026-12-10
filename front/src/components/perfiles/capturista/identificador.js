/**
 * Identificador de cada elemento de una capa (puro, sin React, con pruebas).
 *
 * El sistema usa una columna válida del archivo (id, folio, clave, fid…). Si no hay ninguna entre las habituales, NO manda nada
 * (`IDENT_AUTO`): el servicio entonces usa la llave primaria interna del GeoPackage (casi siempre «fid») y la devuelve en su respuesta.
 * Antes el front mandaba «__auto__» y el servicio lo rechazaba con 422 porque lo buscaba como si fuera una columna.
 */
export const IDENT_AUTO = '__auto__';
export const IDENT_PREFERIDAS = ['id_origen', 'id', 'ID', 'Id', 'cve', 'clave', 'folio', 'fid'];

/** Columna que identificará a cada elemento: la primera válida (única y sin vacíos) entre las habituales; si no hay, `IDENT_AUTO`. */
export const elegirIdentificador = (r) => IDENT_PREFERIDAS.find((c) => r?.columnas?.includes(c) && r.identificadores?.[c]?.bien) ?? IDENT_AUTO;

/** ¿La llave primaria interna del archivo sirve como identificador? (existe y no repite ni trae vacíos). */
export const autoDisponible = (r) => !!(r?.llavePrimaria && r.identificadores?.[r.llavePrimaria]?.bien);

/** ¿La elección actual se puede usar para subir el archivo? */
export const identificadorOk = (r, colId) => !!(r?.valido && colId && (colId === IDENT_AUTO ? autoDisponible(r) : r.identificadores?.[colId]?.bien));

/** Lo que se manda al servicio como `columna_id_origen`: nada (null) en el caso automático, para que use la llave primaria. */
export const columnaParaServicio = (colId) => (!colId || colId === IDENT_AUTO ? null : colId);

/** La columna que de verdad identificará a los elementos (para dejarla en la ficha de la capa): la elegida o, en automático, la llave primaria. */
export const columnaEfectiva = (r, colId) => (!colId || colId === IDENT_AUTO ? (r?.llavePrimaria ?? null) : colId);
