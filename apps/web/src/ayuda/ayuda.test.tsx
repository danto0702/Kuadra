import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../app/App';
import { ProveedorApp } from '../app/contexto';
import { ApiSimulada } from '../datos/apiSimulada';
import { dbSinLlave } from '../datos/pruebas';
import { teclearPin } from '../test/montar';
import { FuenteAyuda } from './contexto';
import { ARTICULOS_FICTICIOS, GUIAS_FICTICIAS } from './ficticios';

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

const contenido = () => Promise.resolve({ articulos: ARTICULOS_FICTICIOS, guias: GUIAS_FICTICIAS });

function montar(ruta = '/', inactividadMs?: number) {
  const api = new ApiSimulada({ clientes: 6, rol: 'cobrador' });
  render(
    <FuenteAyuda.Provider value={contenido}>
      <ProveedorApp entorno={{ db: dbSinLlave(), api, demo: true }} inactividadMs={inactividadMs}>
        <MemoryRouter initialEntries={[ruta]}>
          <App />
        </MemoryRouter>
      </ProveedorApp>
    </FuenteAyuda.Provider>,
  );
}

async function entrar(ruta = '/', inactividadMs?: number) {
  montar(ruta, inactividadMs);
  await userEvent.click(await screen.findByRole('button', { name: 'Entrar a la demostración' }));
  await screen.findByRole('navigation', { name: 'Principal' }, { timeout: 5000 });
}

const botonBot = () => screen.getByRole('button', { name: 'Pascalbot: ayuda de Kuadra' });

async function abrirBot() {
  await userEvent.click(botonBot());
  const chat = await screen.findByRole('dialog', { name: 'Pascalbot' });
  await within(chat).findByRole('log');
  return chat;
}

async function preguntar(chat: HTMLElement, texto: string) {
  await userEvent.type(within(chat).getByRole('textbox', { name: 'Escribe tu duda' }), texto);
  await userEvent.click(within(chat).getByRole('button', { name: 'Enviar' }));
}

describe('Pascalbot', () => {
  it('saluda según el rol, responde, navega y devuelve el foco', async () => {
    await entrar();
    let chat = await abrirBot();
    expect(chat).toHaveTextContent('Soy Pascalbot, el asistente de Kuadra');
    expect(chat).toHaveTextContent('entraste como cobrador');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Pascalbot' })).not.toBeInTheDocument();
    expect(botonBot()).toHaveFocus();

    chat = await abrirBot();
    await preguntar(chat, 'me equivoque de cliente');
    const log = within(chat).getByRole('log');
    expect(log).toHaveTextContent('En «Cobros» toca «Deshacer»');
    expect(log).toHaveTextContent('Hay un tiempo límite');
    await userEvent.click(within(chat).getByRole('button', { name: 'Sí' }));
    expect(log).toHaveTextContent('¡Qué bien!');
    await userEvent.click(within(chat).getByRole('button', { name: 'Ir a Cobros' }));
    expect(screen.queryByRole('dialog', { name: 'Pascalbot' })).not.toBeInTheDocument();
    expect(await screen.findByRole('heading', { level: 1, name: 'Cobros' })).toBeInTheDocument();
    // La conversación se conserva al navegar.
    expect(await abrirBot()).toHaveTextContent('En «Cobros» toca «Deshacer»');
  });

  it('lo que se teclea en el chat no llega a los atajos de la pantalla', async () => {
    await entrar();
    const chat = await abrirBot();
    const atajo = vi.fn();
    window.addEventListener('keydown', atajo);
    chat.focus();
    await userEvent.keyboard('a1');
    expect(atajo).not.toHaveBeenCalled();
    window.removeEventListener('keydown', atajo);
  });

  it('cuando no sabe lo dice, y el WhatsApp no lleva datos personales', async () => {
    await entrar();
    const chat = await abrirBot();
    await preguntar(chat, 'que opina Pancracia Villamizar del futbol');
    expect(chat).toHaveTextContent('No sé responder eso todavía');
    const wa = within(chat).getByRole('link', { name: 'Escribir por WhatsApp' });
    const url = new URL(wa.getAttribute('href')!);
    expect(url.origin + url.pathname).toBe('https://wa.me/573123885012');
    const texto = url.searchParams.get('text')!;
    expect(texto).toMatch(/^Hola, escribo desde Kuadra\./);
    expect(texto).not.toMatch(/Pancracia|Villamizar|demo|Demostración/i);
    expect(within(chat).getByRole('link', { name: 'contacto@pascalia.lat' })).toHaveAttribute(
      'href',
      'mailto:contacto@pascalia.lat',
    );
  });

  it('no busca datos de clientes y entiende saludos y gracias', async () => {
    await entrar();
    const chat = await abrirBot();
    await preguntar(chat, 'cuanto me debe Ana');
    expect(chat).toHaveTextContent('solo enseño a usar la app');
    expect(within(chat).getByRole('button', { name: 'Ir a Clientes' })).toBeInTheDocument();
    await preguntar(chat, 'hola');
    expect(chat).toHaveTextContent('¿Qué quieres hacer en Kuadra?');
    await preguntar(chat, 'muchas gracias');
    expect(chat).toHaveTextContent('¡Con gusto!');
    await preguntar(chat, 'quiero hablar con una persona');
    expect(chat).toHaveTextContent('equipo de PascalIA');
  });

  it('sin sesión solo responde lo público, y al bloquear se borra la conversación', async () => {
    await entrar('/', 500);
    let chat = await abrirBot();
    await preguntar(chat, 'como anoto un gasto');
    expect(chat).toHaveTextContent('Guardar gasto');
    await screen.findByRole('heading', { name: /Hola/ }, { timeout: 5000 });
    expect(screen.queryByRole('dialog', { name: 'Pascalbot' })).not.toBeInTheDocument();
    chat = await abrirBot();
    expect(chat).not.toHaveTextContent('Guardar gasto');
    expect(chat).not.toHaveTextContent('entraste como');
    await preguntar(chat, 'como anoto un gasto');
    expect(chat).not.toHaveTextContent('Guardar gasto');
    await userEvent.click(
      within(chat).getAllByRole('button', { name: 'Ver todas las preguntas' })[0]!,
    );
    expect(
      within(chat).getAllByRole('button', { name: '¿Qué hago si olvidé mi PIN?' }).length,
    ).toBeGreaterThan(0);
    expect(within(chat).queryByRole('button', { name: '¿Cómo anoto un gasto?' })).toBeNull();
    await userEvent.keyboard('{Escape}');
    await teclearPin('123456');
    await screen.findByRole('navigation', { name: 'Principal' }, { timeout: 5000 });
    expect(await abrirBot()).not.toHaveTextContent('como anoto un gasto');
  });
});

describe('guías y centro de ayuda', () => {
  it('la guía navega, resalta, y solo al terminar queda como vista', async () => {
    // jsdom no calcula tamaños: el elemento de prueba sí tiene.
    const original = Element.prototype.getBoundingClientRect;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      return this.getAttribute('data-tour') === 'demo'
        ? new DOMRect(10, 100, 200, 48)
        : original.call(this);
    });
    const objetivo = document.createElement('div');
    objetivo.dataset.tour = 'demo';
    document.body.append(objetivo);

    await entrar('/ayuda');
    expect(await screen.findByText('0 de 2 vistas')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Cobrar una cuota/ }));
    const guia = await screen.findByRole('dialog', { name: 'Abre Cobros' });
    expect(await screen.findByTestId('tour-anillo')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Cobros', hidden: true }),
    ).toBeInTheDocument();
    await userEvent.click(within(guia).getByRole('button', { name: 'Siguiente' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Más', hidden: true }),
    ).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('tour-anillo')).not.toBeInTheDocument());
    await userEvent.click(within(guia).getByRole('button', { name: 'Listo' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    const marcas = JSON.parse(localStorage.getItem('kuadra.demo.guias')!) as string[];
    expect(marcas).toHaveLength(1);
    expect(marcas[0]).toMatch(/:cobrador:cobrar$/);
    expect(localStorage.getItem('kuadra.guias')).toBeNull();
    await userEvent.click(screen.getByRole('link', { name: 'Centro de ayuda' }));
    expect(await screen.findByText('1 de 2 vistas')).toBeInTheDocument();

    // Saliendo antes del final no cuenta.
    await userEvent.click(screen.getByRole('button', { name: /Cerrar la caja/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Salir de la guía' }));
    await userEvent.click(screen.getByRole('link', { name: 'Más' }));
    await userEvent.click(screen.getByRole('link', { name: 'Centro de ayuda' }));
    expect(await screen.findByText('1 de 2 vistas')).toBeInTheDocument();
    objetivo.remove();
    cleanup();
  });

  it('/ayuda agrupa por tema, respeta el rol, busca y abre ?a=id', async () => {
    await entrar('/ayuda?a=deshacer-cobro');
    const abierto = (await screen.findByText('¿Cómo deshago un cobro?')).closest('details')!;
    await waitFor(() => expect(abierto.open).toBe(true));
    expect(screen.getByRole('heading', { name: 'Gastos' })).toBeInTheDocument();
    expect(screen.queryByText('¿Cómo apruebo un pago digital?')).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Busca tu duda'), 'gasolina');
    expect(screen.getByRole('heading', { name: 'Resultados' })).toBeInTheDocument();
    expect(screen.getByText('¿Cómo anoto un gasto?')).toBeInTheDocument();
    expect(screen.queryByText('¿Cómo deshago un cobro?')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Preguntarle a Pascalbot' }));
    expect(await screen.findByRole('dialog', { name: 'Pascalbot' })).toBeInTheDocument();
  });
});
