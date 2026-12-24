import { useEffect, useState } from 'react';
import { tablas, contenido } from './api';

/**
 * Hook: carga varias tablas del catálogo y devuelve `{ datos, error }`.
 * `datos` es null mientras carga; después `{ indicador: [...], ... }`.
 * Solo lo que llega del servidor: desde el 22-dic-2026 ya no se mezcla nada guardado en el navegador (el antiguo operacion.js / localStorage se retiró en el Paso 3 del Bloque 3),
 * para que ninguna pantalla muestre mediciones o líneas base que no existen en la base.
 */
export function useCatalogo(nombres) {
  const clave = nombres.join('|');
  const [estado, setEstado] = useState({ datos: null, error: null });
  useEffect(() => {
    let vivo = true;
    tablas(clave.split('|'))
      .then((datos) => vivo && setEstado({ datos, error: null }))
      .catch((error) => vivo && setEstado({ datos: null, error: error.message }));
    return () => {
      vivo = false;
    };
  }, [clave]);
  return estado;
}

/** Hook: lee un archivo de contenido editorial → `{ datos, error }`. */
export function useContenido(nombre) {
  const [estado, setEstado] = useState({ datos: null, error: null });
  useEffect(() => {
    let vivo = true;
    contenido(nombre)
      .then((datos) => vivo && setEstado({ datos, error: null }))
      .catch((error) => vivo && setEstado({ datos: null, error: error.message }));
    return () => {
      vivo = false;
    };
  }, [nombre]);
  return estado;
}
