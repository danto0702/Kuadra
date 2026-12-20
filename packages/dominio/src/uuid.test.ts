import { describe, expect, it } from 'vitest';
import { uuidv7 } from './uuid';

const REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('uuidv7', () => {
  it('tiene formato válido, versión 7 y variante RFC 9562', () => {
    const id = uuidv7();
    expect(id).toMatch(REGEX);
    expect(id[14]).toBe('7');
  });

  it('codifica la marca de tiempo en los primeros 48 bits', () => {
    // El generador es monotónico (nunca retrocede), así que se usa un instante futuro.
    const t = 4_000_000_000_000;
    const id = uuidv7(t);
    const ms = parseInt(id.replace(/-/g, '').slice(0, 12), 16);
    expect(ms).toBe(t);
  });

  it('1000 ids en secuencia son únicos y estrictamente crecientes', () => {
    const ids = Array.from({ length: 1000 }, () => uuidv7());
    ids.forEach((i) => expect(i).toMatch(REGEX));
    for (let i = 1; i < ids.length; i += 1) {
      expect(ids[i]! > ids[i - 1]!).toBe(true);
    }
    expect(new Set(ids).size).toBe(1000);
  });

  it('mantiene el orden aunque el reloj retroceda', () => {
    const a = uuidv7(2_000_000_000_000);
    const b = uuidv7(1_000_000_000_000);
    expect(b > a).toBe(true);
  });
});
