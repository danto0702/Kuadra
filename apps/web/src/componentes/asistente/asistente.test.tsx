import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { KuadraDB } from '../../datos/db';
import { montarConSesion } from '../../test/montar';

/** Reconocedor de mentira: la prueba decide qué «oye». */
class VozFalsa {
  static todas: VozFalsa[] = [];
  onstart: (() => void) | null = null;
  onresult: ((e: unknown) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  abortada = false;
  constructor() {
    VozFalsa.todas.push(this);
  }
  start() {
    this.onstart?.();
  }
  stop() {
    this.onend?.();
  }
  abort() {
    this.abortada = true;
  }
  oir(texto: string, final = true) {
    act(() =>
      this.onresult?.({
        results: [{ isFinal: final, length: 1, 0: { transcript: texto } }],
      }),
    );
  }
  fallar(error: string) {
    act(() => this.onerror?.({ error }));
  }
}
const voz = () => VozFalsa.todas.at(-1)!;

const dichos: string[] = [];
beforeEach(() => {
  localStorage.clear();
  VozFalsa.todas = [];
  dichos.length = 0;
  vi.stubGlobal('webkitSpeechRecognition', VozFalsa);
  vi.stubGlobal(
    'SpeechSynthesisUtterance',
    class {
      lang = '';
      voice = null;
      constructor(public text: string) {}
    },
  );
  vi.stubGlobal('speechSynthesis', {
    getVoices: () => [],
    cancel: () => undefined,
    speak: (u: { text: string }) => dichos.push(u.text),
  });
});
afterEach(() => vi.unstubAllGlobals());

/** Pagos que ya estaban al abrir la ruta. */
let alEntrar = new Set<string>();

async function entrar(opciones: Parameters<typeof montarConSesion>[1] = {}) {
  const m = await montarConSesion('/', { ...opciones, api: { rol: 'cobrador', ...opciones.api } });
  await screen.findByTestId('asistente-faltan');
  alEntrar = new Set((await m.db.pagos.toArray()).map((p) => p.id));
  return m;
}

/** Un cliente con saldo que aún no ha sido visitado. */
async function pendiente(db: KuadraDB) {
  const pagos = await db.pagos.toArray();
  const conPago = new Set(pagos.map((p) => p.cliente_id));
  const creditos = await db.creditos.toArray();
  const clientes = await db.clientes.toArray();
  const cliente = clientes.find(
    (c) => !conPago.has(c.id) && creditos.some((x) => x.cliente_id === c.id),
  )!;
  return cliente;
}

const tocarVoz = () => userEvent.click(screen.getByRole('button', { name: 'Registrar por voz' }));

async function aceptarMicrofono() {
  await tocarVoz();
  await userEvent.click(await screen.findByRole('button', { name: 'Usar el micrófono' }));
}

async function escribir(frase: string) {
  await tocarVoz();
  const prefiero = screen.queryByRole('button', { name: 'Prefiero escribir' });
  if (prefiero) await userEvent.click(prefiero);
  await userEvent.type(screen.getByLabelText('Escribe la frase'), `${frase}{Enter}`);
}

/** Los registrados en la prueba, se hayan enviado ya o no. */
const nuevos = async (db: KuadraDB) =>
  (await db.pagos.toArray()).filter((p) => !alEntrar.has(p.id));

/** Todo lo guardado, ya descifrado. */
async function todoLoGuardado(db: KuadraDB) {
  const filas = await Promise.all(db.tablasDeDatos.map((t) => t.toArray()));
  return JSON.stringify(filas).toLowerCase();
}

const sinPlata = () => {
  for (const d of dichos) {
    expect(d).not.toContain('$');
    expect(d).not.toMatch(/\d{3,}|\d\.\d|pesos|saldo|mora|debe/i);
  }
};

describe('tarjeta del asistente', () => {
  it.each(['admin', 'supervisor'] as const)('el %s no la ve', async (rol) => {
    await montarConSesion('/', { api: { rol } });
    await screen.findAllByRole('button', { name: /^Cobrar a/ });
    expect(screen.queryByText('Tu ruta ahora')).not.toBeInTheDocument();
  });

  it('muestra lo que falta, se pliega y lo recuerda, y dice el resumen sin plata', async () => {
    await entrar();
    expect(screen.getByTestId('asistente-faltan')).toHaveTextContent(/Faltan \d+ visitas · /);
    await userEvent.click(screen.getByRole('button', { name: 'Escuchar' }));
    expect(dichos).toHaveLength(1);
    expect(dichos[0]).toMatch(/^Te faltan \d+ visitas, .*Sigue /);
    sinPlata();
    await userEvent.click(screen.getByRole('button', { name: 'Silenciar voz' }));
    await userEvent.click(screen.getByRole('button', { name: 'Escuchar' }));
    expect(dichos).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Ocultar' }));
    expect(screen.queryByRole('button', { name: 'Escuchar' })).not.toBeInTheDocument();
    expect(localStorage.getItem('kuadra.asistente.plegado')).toBe('1');
    expect(localStorage.getItem('kuadra.asistente.silencio')).toBe('1');
  });

  it('sin meta ni ritmo no inventa el tiempo', async () => {
    await entrar({ api: { config: { minutos_por_visita: undefined }, clientes: 4 } });
    expect(screen.getByText(/aún no fija el tiempo por visita/)).toBeInTheDocument();
    expect(screen.getByTestId('asistente-faltan')).not.toHaveTextContent(/min/);
  });
});

describe('registrar por voz', () => {
  it('avisa antes del micrófono; nada se guarda hasta confirmar; un solo cobro', async () => {
    const { db } = await entrar();
    const c = await pendiente(db);
    await tocarVoz();
    expect(await screen.findByText(/enviar el audio a Google o Apple/)).toBeInTheDocument();
    expect(VozFalsa.todas).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: 'Usar el micrófono' }));
    voz().oir(`${c.apodo} pagó`, false);
    expect(screen.getByText(`${c.apodo} pagó`)).toBeInTheDocument();
    voz().oir(`${c.apodo} pagó 5.000`);
    const resumen = await screen.findByTestId('resumen-voz');
    expect(resumen.textContent?.replace(/\s/g, ' ')).toContain('$ 5.000 · Efectivo');
    expect(await nuevos(db)).toHaveLength(0);
    const antes = screen.getByTestId('asistente-faltan').textContent;
    await userEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    await screen.findByRole('button', { name: 'Listo' });
    expect(await nuevos(db)).toHaveLength(1);
    expect(await db.outbox.where('tabla').equals('pagos').count()).toBeLessThanOrEqual(1);
    expect(dichos).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: 'Listo' }));
    await waitFor(() => expect(screen.getByTestId('asistente-faltan').textContent).not.toBe(antes));
    await waitFor(() => expect(dichos).toHaveLength(1));
    sinPlata();
    const guardado = await todoLoGuardado(db);
    expect(guardado).not.toContain('pagó 5.000');
  });

  it('sin señal y escribiendo llega una sola vez', async () => {
    const { db, api } = await entrar();
    const c = await pendiente(db);
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const insertar = vi.spyOn(api, 'insertar').mockRejectedValue(new TypeError('sin red'));
    await escribir(`${c.apodo} pagó cinco mil`);
    await userEvent.click(await screen.findByRole('button', { name: 'Confirmar' }));
    await screen.findByText(/Guardado en este teléfono/);
    expect(await nuevos(db)).toHaveLength(1);
    expect(await db.outbox.where('tabla').equals('pagos').count()).toBe(1);
    expect(await todoLoGuardado(db)).not.toContain('pagó cinco mil');
    insertar.mockRestore();
    vi.restoreAllMocks();
  });

  it('decirlo dos veces advierte antes de repetir', async () => {
    const { db } = await entrar();
    const c = await pendiente(db);
    for (let i = 0; i < 2; i += 1) {
      await escribir(`${c.apodo} pagó 5.000`);
      if (i === 1) {
        expect(await screen.findByText(/ya registraste un cobro igual/)).toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
        expect(await screen.findByText(/marca la casilla/)).toBeInTheDocument();
        break;
      }
      await userEvent.click(await screen.findByRole('button', { name: 'Confirmar' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Listo' }));
    }
    expect(await nuevos(db)).toHaveLength(1);
  });

  it('avisa si el valor parece muy bajo, si pasa el saldo y si fue ayer', async () => {
    const { db } = await entrar();
    const c = await pendiente(db);
    await escribir(`${c.apodo} pagó ayer 5`);
    expect(await screen.findByText(/parece muy poco/)).toBeInTheDocument();
    expect(screen.getByText(/con la fecha de hoy/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    await escribir(`${c.apodo} pagó 90 millones`);
    expect(await screen.findByText(/pasa lo que debe/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    expect(await screen.findByText(/supera lo que debe/)).toBeInTheDocument();
    expect(await nuevos(db)).toHaveLength(0);
  });

  it('entre homónimos pide tocar, con apodo y dirección', async () => {
    const { db } = await entrar();
    const base = await pendiente(db);
    for (const [id, direccion] of [
      ['h1', 'Calle 1 (ficticia)'],
      ['h2', 'Calle 2 (ficticia)'],
    ] as const) {
      await db.clientes.put({ ...base, id, nombre: 'Ramiro Ortega', apodo: null, direccion });
    }
    await escribir('Ramiro Ortega pagó 5.000');
    const hoja = await screen.findByRole('dialog');
    expect(within(hoja).getByText(/más de uno parecido/)).toBeInTheDocument();
    expect(within(hoja).getByRole('button', { name: /Calle 1/ })).toBeInTheDocument();
    await userEvent.click(within(hoja).getByRole('button', { name: /Calle 2/ }));
    expect(await screen.findByText(/no tiene saldo pendiente/)).toBeInTheDocument();
  });

  it('dos valores se preguntan y lo que no es un pago no abre cobro', async () => {
    const { db } = await entrar();
    const c = await pendiente(db);
    await escribir(`${c.apodo} pagó cinco mil, no, diez mil`);
    expect(await screen.findByText(/más de un valor/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /10\.000/ }));
    expect(await screen.findByTestId('resumen-voz')).toHaveTextContent('10.000');
    await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    await escribir(`dice que pagó 5.000 ${c.apodo}`);
    expect(await screen.findByText(/no preparo ningún cobro/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirmar' })).not.toBeInTheDocument();
    expect(await nuevos(db)).toHaveLength(0);
  });

  it('novedad y gasto abren llenos y se guardan al tocar', async () => {
    const { db } = await entrar();
    const c = await pendiente(db);
    await escribir(`${c.apodo} paga el viernes`);
    expect(await screen.findByTestId('resumen-voz')).toHaveTextContent(/Promesa de pago · viernes/);
    await userEvent.click(screen.getByRole('button', { name: 'Guardar novedad' }));
    await waitFor(async () => expect(await db.novedades.count()).toBe(1));
    await escribir('gasté 10.000 en gasolina');
    expect(await screen.findByTestId('resumen-voz')).toHaveTextContent(/Gasolina · .*10\.000/);
    expect(await db.gastos.count()).toBe(0);
    await userEvent.click(screen.getByRole('button', { name: 'Guardar gasto' }));
    await waitFor(async () => expect(await db.gastos.count()).toBe(1));
    sinPlata();
  });

  it.each([
    ['not-allowed', /No hay permiso/],
    ['network', /necesita señal/],
    ['no-speech', /No alcancé a oírte/],
    ['service-not-allowed', /no convierte voz en texto/],
  ])('error %s: mensaje claro y se puede escribir', async (error, mensaje) => {
    await entrar();
    await aceptarMicrofono();
    voz().fallar(error);
    expect(await screen.findByText(mensaje)).toBeInTheDocument();
    expect(screen.getByLabelText(/escribe la frase/i)).toBeInTheDocument();
  });

  it('sin reconocimiento en el teléfono, se escribe', async () => {
    vi.stubGlobal('webkitSpeechRecognition', undefined);
    await entrar();
    await aceptarMicrofono();
    expect(screen.getByText(/no convierte voz en texto/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Hablar' })).not.toBeInTheDocument();
  });

  it('cerrar, ocultar la app o bloquearla suelta el micrófono', async () => {
    await entrar({ inactividadMs: 1500 });
    await aceptarMicrofono();
    await userEvent.click(screen.getByRole('button', { name: 'Cerrar' }));
    expect(voz().abortada).toBe(true);
    await tocarVoz();
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(voz().abortada).toBe(true);
    vi.restoreAllMocks();
    await userEvent.click(screen.getByRole('button', { name: 'Hablar' }));
    const ultima = voz();
    expect(ultima.abortada).toBe(false);
    await waitFor(() => expect(ultima.abortada).toBe(true), { timeout: 5000 });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('generar recibo', () => {
  it('muestra el último cobro propio y deja buscar otro', async () => {
    const { db } = await entrar();
    const c = await pendiente(db);
    await escribir(`${c.apodo} pagó 7.000`);
    await userEvent.click(await screen.findByRole('button', { name: 'Confirmar' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Listo' }));
    await userEvent.click(screen.getByRole('button', { name: 'Generar recibo' }));
    expect(await screen.findByTestId('recibo-cliente')).toHaveTextContent('7.000');
    const enlace = screen.getByRole('link', { name: /WhatsApp/ });
    expect(enlace.getAttribute('href')).toContain('https://wa.me/');
    expect(screen.getByLabelText('Buscar el recibo de otro cliente')).toBeInTheDocument();
  });

  it('sin cobros lo explica', async () => {
    const { db } = await entrar();
    await db.pagos.clear();
    await userEvent.click(screen.getByRole('button', { name: 'Generar recibo' }));
    expect(await screen.findByText(/Aún no tienes cobros/)).toBeInTheDocument();
  });
});
