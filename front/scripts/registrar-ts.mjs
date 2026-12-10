// Deja a Node importar los módulos del front que están en TypeScript y que se importan sin extensión (como hace Vite).
// Uso:  node --experimental-strip-types --import ./scripts/registrar-ts.mjs --test scripts/<prueba>.test.mjs
import { register } from 'node:module';

register('./resolver-ts.mjs', import.meta.url);
