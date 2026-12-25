import { describe, expect, it } from 'vitest';
import { DESTINOS_ESCRITORIO } from '../app/destinos';
import { SECCIONES } from '../componentes/config/secciones';
import { ARTICULOS } from './articulos';
import { GUIAS } from './guias';
import type { Articulo, Guia, RolAyuda, Tema } from './tipos';

const TODOS: RolAyuda[] = ['admin', 'supervisor', 'cobrador'];

/** Código de la interfaz (sin la ayuda, el tutorial ni las pruebas). */
const FUENTES = import.meta.glob<string>(
  [
    '../**/*.{ts,tsx}',
    '!../**/*.test.{ts,tsx}',
    '!../ayuda/**',
    '!../componentes/ayuda/**',
    '!../componentes/tutorial/**',
    '!../pages/PaginaAyuda.tsx',
  ],
  { query: '?raw', import: 'default', eager: true },
);
const CODIGO = Object.values(FUENTES).join('\n').replace(/\s+/g, ' ');
const PLANES = import.meta.glob<string>(
  '../../../../supabase/migrations/*_kuadra_suscripciones.sql',
  { query: '?raw', import: 'default', eager: true },
);

/** Nombres entre «» que no aparecen literales en el código. */
const EXCEPCIONES = new Set([
  // Menús de iPhone y Android: son del sistema, no de Kuadra.
  'Compartir',
  'Agregar a inicio',
  'Instalar app',
  'Agregar a la pantalla principal',
]);

/** Rutas y quién puede abrirlas, según la navegación y las secciones reales. */
const RUTAS = new Map<string, RolAyuda[]>([
  ['/clientes/nuevo', TODOS],
  ['/plan', ['admin']],
]);
for (const d of DESTINOS_ESCRITORIO) {
  RUTAS.set(d.ruta, d.soloGestion ? ['admin', 'supervisor'] : TODOS);
}
for (const s of SECCIONES) {
  RUTAS.set(`/configuracion/${s.ruta}`, s.roles as RolAyuda[]);
}

const rolesDe = (x: Articulo) => x.roles ?? TODOS;
const porId = new Map(ARTICULOS.map((a) => [a.id, a]));
const guiaPorId = new Map(GUIAS.map((g) => [g.id, g]));
const textosDe = (a: Articulo) => [
  a.pregunta,
  ...a.respuesta,
  ...(a.pasos ?? []),
  a.aviso ?? '',
  a.ir?.texto ?? '',
];
const textosGuia = (g: Guia) => [
  g.titulo,
  g.resumen,
  ...g.pasos.flatMap((p) => [p.titulo, ...p.parrafos]),
];
const TEXTOS = [...ARTICULOS.flatMap(textosDe), ...GUIAS.flatMap(textosGuia)];

const ANCLAS = new Set(
  [...CODIGO.matchAll(/data-tour=(?:"([^"]+)"|\{[^}]*?'([^']+)'[^}]*\})/g)].map(
    (m) => m[1] ?? m[2],
  ),
);

describe('artículos de ayuda', () => {
  it('son entre 60 y 120, con ids únicos en minúsculas con guiones', () => {
    expect(ARTICULOS.length).toBeGreaterThanOrEqual(60);
    expect(ARTICULOS.length).toBeLessThanOrEqual(120);
    expect(porId.size).toBe(ARTICULOS.length);
    for (const a of ARTICULOS) expect(a.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });

  it('ninguno está vacío y todos tienen de 4 a 8 variantes', () => {
    for (const a of ARTICULOS) {
      expect(a.pregunta.trim(), a.id).not.toBe('');
      expect(a.respuesta.length, a.id).toBeGreaterThan(0);
      for (const t of [...a.respuesta, ...(a.pasos ?? []), ...a.variantes]) {
        expect(t.trim(), a.id).not.toBe('');
      }
      expect(a.variantes.length, a.id).toBeGreaterThanOrEqual(4);
      expect(a.variantes.length, a.id).toBeLessThanOrEqual(8);
      if (a.roles) expect(a.roles.length, a.id).toBeGreaterThan(0);
    }
  });

  it('las guías y relacionados existen y sirven para los mismos roles', () => {
    for (const a of ARTICULOS) {
      if (a.guia) {
        const g = guiaPorId.get(a.guia);
        expect(g, `${a.id} -> ${a.guia}`).toBeDefined();
        for (const r of rolesDe(a)) expect(g?.roles, `${a.id} -> ${a.guia}`).toContain(r);
      }
      for (const id of a.relacionados ?? []) {
        const otro = porId.get(id);
        expect(otro, `${a.id} -> ${id}`).toBeDefined();
        if (!otro) continue;
        expect(id).not.toBe(a.id);
        for (const r of rolesDe(a)) expect(rolesDe(otro), `${a.id} -> ${id}`).toContain(r);
        if (a.publico) expect(otro.publico, `${a.id} -> ${id}`).toBe(true);
      }
    }
  });

  it('los atajos apuntan a rutas reales que su rol puede abrir, y los públicos no tienen', () => {
    for (const a of ARTICULOS) {
      if (a.publico) expect(a.ir, a.id).toBeUndefined();
      if (!a.ir) continue;
      const permitidos = RUTAS.get(a.ir.ruta);
      expect(permitidos, `${a.id} -> ${a.ir.ruta}`).toBeDefined();
      for (const r of rolesDe(a)) expect(permitidos, `${a.id} -> ${a.ir.ruta}`).toContain(r);
    }
  });

  it('cada rol tiene artículos en sus temas, y hay ayuda sin haber entrado', () => {
    const comunes: Tema[] = [
      'empezar',
      'cobros',
      'clientes',
      'creditos',
      'caja',
      'reportes',
      'sin-senal',
      'seguridad',
      'plan',
      'soporte',
    ];
    const temas: Record<RolAyuda, Tema[]> = {
      admin: [...comunes, 'gastos', 'verificacion', 'equipo', 'configuracion'],
      supervisor: [...comunes, 'gastos', 'verificacion'],
      cobrador: [...comunes, 'gastos'],
    };
    for (const rol of TODOS) {
      for (const tema of temas[rol]) {
        expect(
          ARTICULOS.some((a) => a.tema === tema && rolesDe(a).includes(rol)),
          `${rol}: ${tema}`,
        ).toBe(true);
      }
    }
    expect(ARTICULOS.filter((a) => a.publico).length).toBeGreaterThan(10);
  });

  it('los precios coinciden con los de la migración de planes', () => {
    const sql = Object.values(PLANES).join('\n');
    const texto = ['precios', 'rutas-adicionales'].flatMap((id) => porId.get(id)?.respuesta ?? []);
    const cifras = texto.join(' ').match(/\$\d{1,3}(\.\d{3})+/g) ?? [];
    expect(cifras.length).toBeGreaterThan(0);
    for (const c of cifras) expect(sql).toContain(c.replace(/\D/g, ''));
  });
});

describe('guías', () => {
  it('son de 10 a 15, con ids únicos y de 3 a 6 pasos', () => {
    expect(GUIAS.length).toBeGreaterThanOrEqual(10);
    expect(GUIAS.length).toBeLessThanOrEqual(15);
    expect(guiaPorId.size).toBe(GUIAS.length);
    for (const g of GUIAS) {
      expect(g.roles.length, g.id).toBeGreaterThan(0);
      expect(g.pasos.length, g.id).toBeGreaterThanOrEqual(3);
      expect(g.pasos.length, g.id).toBeLessThanOrEqual(6);
      // Empieza con un verbo en infinitivo.
      expect(g.titulo, g.id).toMatch(/^\p{Lu}\p{Ll}*[aei]r /u);
      for (const p of g.pasos) {
        expect(p.titulo.trim(), g.id).not.toBe('');
        expect(p.parrafos.join('').trim(), g.id).not.toBe('');
      }
    }
  });

  it('cada paso usa una ruta que todos sus roles pueden abrir', () => {
    for (const g of GUIAS) {
      for (const p of g.pasos) {
        if (!p.ruta) continue;
        const permitidos = RUTAS.get(p.ruta);
        expect(permitidos, `${g.id} -> ${p.ruta}`).toBeDefined();
        for (const r of g.roles) expect(permitidos, `${g.id} -> ${p.ruta}`).toContain(r);
      }
    }
  });

  it('toda ancla existe como data-tour y va con su ruta', () => {
    for (const g of GUIAS) {
      for (const p of g.pasos) {
        if (!p.ancla) continue;
        expect(p.ruta, `${g.id} -> ${p.ancla}`).toBeDefined();
        expect(ANCLAS.has(p.ancla) || RUTAS.has(p.ancla), `${g.id} -> ${p.ancla}`).toBe(true);
      }
    }
  });
});

describe('textos', () => {
  it('no usan la expresión de los préstamos informales', () => {
    const todo = [...TEXTOS, ...ARTICULOS.flatMap((a) => a.variantes)];
    for (const t of todo) expect(t.toLowerCase()).not.toContain('gota a gota');
  });

  it('cada nombre entre «» existe en la interfaz', () => {
    const faltan = new Set<string>();
    for (const t of TEXTOS) {
      for (const m of t.matchAll(/«([^»]+)»/g)) {
        const nombre = m[1] ?? '';
        if (!EXCEPCIONES.has(nombre) && !CODIGO.includes(nombre)) faltan.add(nombre);
      }
    }
    expect([...faltan]).toEqual([]);
  });
});
