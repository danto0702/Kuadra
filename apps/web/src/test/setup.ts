import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';

// Si el entorno de pruebas no trae SubtleCrypto, se usa el de Node (misma API que el navegador).
if (!globalThis.crypto?.subtle) {
  const modulo = 'node:crypto';
  const { webcrypto } = (await import(/* @vite-ignore */ modulo)) as { webcrypto: Crypto };
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
}
