// Gancho de resolución: si una importación sin extensión no existe, prueba con .ts, .js y /index.js.
export async function resolve(specifier, context, siguiente) {
  try {
    return await siguiente(specifier, context);
  } catch (error) {
    if (error?.code === 'ERR_MODULE_NOT_FOUND' && /^[./]/.test(specifier) && !/\.[a-z]+$/i.test(specifier)) {
      for (const ext of ['.ts', '.js', '/index.js']) {
        try { return await siguiente(specifier + ext, context); } catch { /* sigue */ }
      }
    }
    throw error;
  }
}
