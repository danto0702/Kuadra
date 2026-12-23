import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { esDemo } from './entorno';

const abrir = (ruta: string) => {
  window.history.replaceState({}, '', ruta);
  return esDemo();
};

describe('modo demostración', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    localStorage.clear();
    window.history.replaceState({}, '', '/');
  });

  it('se recuerda al navegar por la app', () => {
    expect(abrir('/')).toBe(false);
    expect(abrir('/?demo=1')).toBe(true);
    expect(abrir('/cobros')).toBe(true);
  });

  it('no atrapa la entrada al panel real de plataforma', () => {
    abrir('/?demo=1');
    expect(abrir('/plataforma')).toBe(false);
    expect(abrir('/plataforma/solicitudes')).toBe(false);
    abrir('/?demo=1&plataforma=1');
    expect(abrir('/plataforma')).toBe(true);
  });

  it('la entrada con correo de los dueños sale de la demostración', () => {
    abrir('/?demo=1');
    expect(abrir('/?correo=1')).toBe(false);
    expect(abrir('/')).toBe(false);
  });
});
