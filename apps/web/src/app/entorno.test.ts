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

  it('sin rol en la dirección, el perfil lo elige el visitante y se conserva', () => {
    abrir('/?demo=1&rol=supervisor');
    expect(localStorage.getItem('kuadra.demo.fijo')).toBe('1');
    abrir('/?demo=1');
    expect(localStorage.getItem('kuadra.demo.fijo')).toBe('0');
    expect(localStorage.getItem('kuadra.demo.rol')).toBeNull();
    localStorage.setItem('kuadra.demo.rol', 'cobrador');
    abrir('/?demo=1');
    expect(localStorage.getItem('kuadra.demo.rol')).toBe('cobrador');
  });
});
