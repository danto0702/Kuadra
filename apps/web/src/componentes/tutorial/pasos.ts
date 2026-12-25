/** Contenido del tutorial del primer ingreso, como datos. Cada frase describe algo que la app hace. */
import { DESTINOS_PRINCIPALES } from '../../app/destinos';
import { DESCRIPCIONES } from '../../app/perfiles';
import { nombreRol } from '../../datos/personas';
import type { Rol } from '../../datos/tipos';

export interface Paso {
  id: string;
  titulo: string;
  parrafos: string[];
  lista?: string[];
  /** Ruta del enlace de la navegación (`data-tour`) que se resalta. */
  destino?: string;
  /** Pantalla a la que navega el paso (guías). */
  ruta?: string;
  /** Elemento de la pantalla que se resalta (`data-tour`), en las guías. */
  ancla?: string;
  imagen?: string;
}

const PASCALBOT = 'Si te pierdes, toca a Pascalbot: el botón redondo con su cara.';

const SIN_SENAL = 'Trabaja aunque no haya señal';

/** `demo`: el recorrido de la demostración, sin entrada ni instalación y con algo para probar. */
export function pasosPara(rol: Rol, escritorio: boolean, demo = false): Paso[] {
  if (rol === 'bodeguero') return [];
  const pasos = recorrido(rol, escritorio);
  return conPascalbot(demo ? pasosDemo(rol, pasos, escritorio) : pasos);
}

/** El último paso presenta a Pascalbot y resalta su botón. */
function conPascalbot(pasos: Paso[]): Paso[] {
  return pasos.map((p, i) =>
    i === pasos.length - 1
      ? { ...p, parrafos: [...p.parrafos, PASCALBOT], destino: 'pascalbot' }
      : p,
  );
}

function recorrido(rol: Exclude<Rol, 'bodeguero'>, escritorio: boolean): Paso[] {
  /** En móvil las secciones secundarias están dentro de «Más». */
  const enBarra = (ruta: string) => escritorio || DESTINOS_PRINCIPALES.some((d) => d.ruta === ruta);
  const destino = (ruta: string) => (enBarra(ruta) ? ruta : '/mas');
  const donde = (ruta: string, nombre: string) =>
    enBarra(ruta) ? `«${nombre}»` : `«Más» → «${nombre}»`;

  const bienvenida: Paso = {
    id: 'bienvenida',
    titulo: 'Te damos la bienvenida a Kuadra',
    parrafos: [
      `Tu perfil es ${nombreRol(rol).toLowerCase()}. ${DESCRIPCIONES[rol]}`,
      'En pocos pasos ves cómo entrar y moverte. Para repetirlo: «Más» → «Ver tutorial».',
    ],
    destino: '/mas',
    imagen: '/pascalbot/saluda.webp',
  };

  const olvido =
    rol === 'admin'
      ? '¿Olvidaste el PIN? En la pantalla de bloqueo toca «Cerrar sesión y borrar datos de este teléfono» y entra otra vez con tu correo. Si entras con usuario y PIN, escríbenos a contacto@pascalia.lat.'
      : '¿Olvidaste el PIN? Pide uno nuevo a tu administrador. Luego, en la pantalla de bloqueo, toca «Cerrar sesión y borrar datos de este teléfono» y entra con señal.';

  const volver: Paso = {
    id: 'volver',
    titulo: 'Cómo volver a entrar',
    parrafos: [
      'Entra siempre por kuadra.pascalia.lat.',
      'En este dispositivo desbloqueas con tu PIN de 6 dígitos. Kuadra se bloquea tras 5 minutos sin uso.',
      'Si fallas el PIN 5 veces, se borran los datos guardados aquí, incluso lo que no se haya enviado.',
      olvido,
    ],
  };

  const instalar: Paso = {
    id: 'instalar',
    titulo: 'Ponla en tu pantalla de inicio',
    parrafos: ['Así la abres como cualquier otra app.'],
    lista: [
      'iPhone: Compartir → Agregar a inicio.',
      'Android: menú ⋮ → Instalar app o Agregar a la pantalla principal.',
      'Desde el ícono puede pedirte entrar otra vez.',
    ],
  };

  const sinSenal: Paso = {
    id: 'sin-senal',
    titulo: SIN_SENAL,
    parrafos: [
      'Los cobros, gastos y novedades se guardan en el teléfono y se envían cuando vuelve la señal.',
      `${escritorio ? 'Abajo en el menú' : 'Arriba'} ves cuántos registros están «sin enviar» o «Todo enviado».`,
      ...(rol === 'cobrador'
        ? []
        : ['Abrir cajas, verificar comprobantes y configurar necesitan señal.']),
    ],
  };

  const comunes = [bienvenida, volver];

  if (rol === 'cobrador') {
    return [
      ...comunes,
      // Instalación y señal van juntas para no alargar el recorrido del cobrador.
      {
        id: 'instalar',
        titulo: 'En tu inicio y sin señal',
        parrafos: [
          'Agrégala: en iPhone, Compartir → Agregar a inicio. En Android, menú ⋮ → Instalar app o Agregar a la pantalla principal.',
          ...sinSenal.parrafos,
        ],
      },
      {
        id: 'ruta',
        titulo: 'Tu ruta y el cobro',
        parrafos: ['En «Ruta» ves tus clientes del día. Para cobrar:'],
        lista: [
          'Toca «Cobrar».',
          'Elige «Efectivo», «Digital» o «Mixto».',
          'Toca «Confirmar». Si es digital, antes anota cuenta, banco y referencia.',
          'Arriba, en «Tu ruta ahora», ves lo que falta y con «Registrar por voz» dices o escribes un pago, una novedad o un gasto.',
        ],
        destino: '/',
      },
      {
        id: 'clientes',
        titulo: 'Clientes y mapa',
        parrafos: [
          `En ${donde('/clientes', 'Clientes')} buscas por nombre, apodo o documento. En la ficha puedes «Registrar novedad».`,
          `En ${donde('/mapa', 'Mapa')} puedes «Ordenar por cercanía» o «Numerar en el mapa».`,
        ],
        destino: destino('/clientes'),
      },
      {
        id: 'gastos',
        titulo: 'Gastos',
        parrafos: [
          `En ${donde('/gastos', 'Gastos')} eliges la categoría, escribes el monto y tocas «Guardar gasto». La nota y la foto del recibo son opcionales.`,
        ],
        destino: destino('/gastos'),
      },
      {
        id: 'caja',
        titulo: 'Caja y precierre',
        parrafos: [
          'Tu supervisor o administrador abre tu caja cada día. Sin caja abierta no puedes cobrar.',
          'Si entregas efectivo durante la jornada, usa «Registrar entrega».',
          'Al terminar toca «Precerrar caja», declara tu efectivo y entrégalo.',
        ],
        destino: '/caja',
      },
    ];
  }

  if (rol === 'supervisor') {
    return [
      ...comunes,
      {
        id: 'instalar',
        titulo: 'En tu inicio y sin señal',
        parrafos: [
          'Agrégala: en iPhone, Compartir → Agregar a inicio. En Android, menú ⋮ → Instalar app o Agregar a la pantalla principal.',
          ...sinSenal.parrafos,
        ],
      },
      {
        id: 'ruta',
        titulo: 'Ruta',
        parrafos: [
          'Ves los clientes de la ruta que elegiste, con sus cuotas y saldos.',
          'Para ver otra de tus rutas: «Más» → «Cambiar de ruta».',
        ],
        destino: '/',
      },
      {
        id: 'caja',
        titulo: 'Caja del día',
        parrafos: [
          'En «Caja» abres las cajas del día con su base.',
          'Con «Ver caja» revisas gastos y entregas, y la cierras al recibir el efectivo.',
        ],
        destino: '/caja',
      },
      {
        id: 'verificacion',
        titulo: 'Verificación',
        parrafos: [
          `En ${donde('/verificacion', 'Verificación')} revisas los pagos digitales y eliges «Aprobar» o «Rechazar».`,
        ],
        destino: destino('/verificacion'),
      },
      {
        id: 'reportes',
        titulo: 'Reportes de tus rutas',
        parrafos: [
          `En ${donde('/reportes', 'Reportes')} eliges periodo y ruta, y puedes «Exportar».`,
        ],
        destino: destino('/reportes'),
      },
    ];
  }

  return [
    ...comunes,
    instalar,
    sinSenal,
    {
      id: 'personas',
      titulo: 'Tu equipo',
      parrafos: [
        `En ${donde('/configuracion', 'Configuración')} → «Personas» toca «Nueva persona» para crear cobradores y supervisores con usuario y PIN.`,
        'Entrégales esos datos en persona: Kuadra no vuelve a mostrar el PIN. A los supervisores asígnales rutas en «Rutas».',
      ],
      destino: destino('/configuracion'),
    },
    {
      id: 'caja',
      titulo: 'Caja y verificación',
      parrafos: [
        'En «Caja» abres las cajas del día, revisas gastos y entregas, y las cierras.',
        `En ${donde('/verificacion', 'Verificación')} apruebas o rechazas los pagos digitales.`,
      ],
      destino: '/caja',
    },
    {
      id: 'reportes',
      titulo: 'Reportes y tu plan',
      parrafos: [
        `En ${donde('/reportes', 'Reportes')} ves recaudo y cartera, y puedes «Exportar».`,
        'En «Más» → «Mi plan» revisas tu suscripción.',
      ],
      destino: destino('/reportes'),
    },
    {
      id: 'configurar',
      titulo: 'Configura en este orden',
      parrafos: ['En «Ruta», la guía «Pon en marcha tu empresa» te muestra qué falta.'],
      lista: [
        'Crea una ruta.',
        'Ponle cobrador (puedes ser tú).',
        'Crea una plantilla de crédito.',
        'Registra un cliente.',
        'Crea su crédito desde la ficha.',
        'Abre la caja del día.',
      ],
      destino: '/',
    },
  ];
}

const PRUEBA: Record<Exclude<Rol, 'bodeguero'>, string[]> = {
  admin: [
    'Aprueba o rechaza un pago en «Verificación».',
    'Mira el recaudo por ruta en «Reportes».',
    'Cierra una caja en «Caja».',
    'Arriba toca «Cambiar perfil», entra como cobrador y haz un cobro.',
  ],
  supervisor: [
    'Aprueba o rechaza un pago en «Verificación».',
    'Abre la caja que falta en «Caja».',
    'Arriba toca «Cambiar perfil» y mira qué ve el cobrador.',
  ],
  cobrador: [
    'Cobra una cuota en efectivo y mira cómo cambia tu caja.',
    'Registra un gasto.',
    'Cobra otra cuota en digital.',
    'Arriba toca «Cambiar perfil», entra como dueño y verifica ese pago.',
  ],
};

function pasosDemo(rol: Exclude<Rol, 'bodeguero'>, reales: Paso[], escritorio: boolean): Paso[] {
  const pasos = reales
    .filter((p) => p.id !== 'volver' && !(rol === 'admin' && p.id === 'instalar'))
    .map((p): Paso => {
      if (p.id === 'bienvenida') {
        return {
          ...p,
          titulo: 'Te damos la bienvenida a la demostración',
          parrafos: [
            `Estás como ${nombreRol(rol).toLowerCase()}. ${DESCRIPCIONES[rol]}`,
            'Todos los datos son ficticios. Para repetir este recorrido: «Más» → «Ver tutorial».',
          ],
        };
      }
      // En la vida real este paso también explica la instalación; aquí, solo la señal.
      if (p.id === 'instalar') {
        return { ...p, id: 'sin-senal', titulo: SIN_SENAL, parrafos: p.parrafos.slice(1) };
      }
      if (p.id === 'configurar') {
        return {
          ...p,
          titulo: 'Así se configura tu empresa',
          parrafos: ['Al empezar, «Ruta» te guía paso a paso. Aquí ya está todo listo.'],
        };
      }
      return p;
    });
  return [
    ...pasos,
    {
      id: 'prueba',
      titulo: 'Ahora pruébalo tú',
      parrafos: escritorio
        ? ['Algunas ideas:']
        : ['Algunas ideas. Lo que no veas abajo está en «Más»:'],
      lista: PRUEBA[rol],
    },
  ];
}
