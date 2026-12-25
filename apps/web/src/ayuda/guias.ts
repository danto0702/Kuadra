/** Recorridos paso a paso. La guía navega y resalta: no pulsa botones ni abre ventanas. */
import type { Guia } from './tipos';

export const GUIAS: Guia[] = [
  {
    id: 'cobrar-cuota',
    titulo: 'Cobrar una cuota',
    resumen: 'Del cliente en la ruta al comprobante.',
    icono: 'money',
    roles: ['cobrador', 'supervisor', 'admin'],
    pasos: [
      {
        titulo: 'Tu ruta',
        parrafos: [
          'Aquí ves cuánto llevas cobrado hoy.',
          'Sin caja abierta no puedes cobrar: la abre un supervisor o administrador.',
        ],
        ruta: '/',
        ancla: 'ruta-avance',
      },
      {
        titulo: 'Toca «Cobrar»',
        parrafos: ['Está en la tarjeta de cada cliente que debe.'],
        ruta: '/',
        ancla: 'ruta-cobrar',
      },
      {
        titulo: 'Cómo pagó',
        parrafos: [
          'Elige «Efectivo», «Digital» o «Mixto». Si el valor es distinto, usa «Editar monto».',
          'Toca «Confirmar».',
        ],
      },
      {
        titulo: 'Comprobante y correcciones',
        parrafos: [
          'Al cobrar puedes «Enviar comprobante por WhatsApp».',
          'En «Cobros» queda el cobro, con «Comprobante» y, por unos minutos, «Deshacer» (un supervisor solo puede con lo que no se ha enviado).',
        ],
        ruta: '/cobros',
        ancla: 'cobros-hoy',
      },
    ],
  },
  {
    id: 'pago-digital',
    titulo: 'Recibir un pago digital',
    resumen: 'Transferencia o billetera, con referencia y comprobante.',
    icono: 'devices',
    roles: ['cobrador', 'supervisor', 'admin'],
    pasos: [
      {
        titulo: 'Empieza el cobro',
        parrafos: ['Toca «Cobrar» en el cliente y elige «Digital».'],
        ruta: '/',
        ancla: 'ruta-cobrar',
      },
      {
        titulo: 'Datos del pago',
        parrafos: [
          'Escoge «Cuenta del negocio» o «Mi cuenta personal», el banco y la referencia.',
          'Si tu empresa lo exige, toma la foto. Luego toca «Confirmar».',
        ],
      },
      {
        titulo: 'Queda por verificar',
        parrafos: [
          'La oficina lo aprueba o lo rechaza. Si lo rechaza, verás el motivo en «Cobros» y el cliente vuelve a deber.',
        ],
        ruta: '/cobros',
        ancla: 'cobros-hoy',
      },
    ],
  },
  {
    id: 'registrar-novedad',
    titulo: 'Registrar una novedad',
    resumen: 'Cuando no hubo pago: no estaba, cerrado o promesa.',
    icono: 'flag',
    roles: ['cobrador', 'supervisor', 'admin'],
    pasos: [
      {
        titulo: 'Busca al cliente',
        parrafos: ['Escribe el nombre, apodo o documento y toca el nombre.'],
        ruta: '/clientes',
        ancla: 'clientes-buscar',
      },
      { titulo: 'En su ficha', parrafos: ['Toca «Registrar novedad» y elige qué pasó.'] },
      {
        titulo: 'Guárdala',
        parrafos: [
          'La promesa de pago pide fecha y «Otro» pide nota.',
          'Toca «Guardar novedad». Funciona sin señal.',
        ],
      },
    ],
  },
  {
    id: 'asistente-de-ruta',
    titulo: 'Usar el asistente de ruta',
    resumen: 'Lo que falta, registrar por voz y sacar recibos.',
    icono: 'mic',
    roles: ['cobrador'],
    pasos: [
      {
        titulo: 'Tu ruta ahora',
        parrafos: [
          'Arriba ves las visitas que faltan, el tiempo aproximado y el próximo cliente.',
          '«Escuchar» lo dice en voz alta, sin mencionar plata.',
        ],
        ruta: '/',
        ancla: 'asistente',
      },
      {
        titulo: 'Registra hablando o escribiendo',
        parrafos: [
          'Toca «Registrar por voz» y di, por ejemplo, «Ana Díaz pagó 5.000».',
          'Revisa lo que entendió y confirma. Nada se guarda solo.',
        ],
        ruta: '/',
        ancla: 'asistente',
      },
      {
        titulo: 'El recibo',
        parrafos: ['«Generar recibo» trae tu último cobro para WhatsApp o PDF.'],
        ruta: '/',
        ancla: 'asistente',
      },
    ],
  },
  {
    id: 'registrar-gasto',
    titulo: 'Registrar un gasto',
    resumen: 'Gasolina, peajes y demás, con su recibo.',
    icono: 'doc',
    roles: ['cobrador'],
    pasos: [
      {
        titulo: 'Qué gastaste',
        parrafos: ['Elige la categoría y escribe el monto.'],
        ruta: '/gastos',
        ancla: 'gasto-formulario',
      },
      {
        titulo: 'Guarda',
        parrafos: [
          'La nota y la foto son opcionales, salvo que pases tu tope del día.',
          'Toca «Guardar gasto».',
        ],
        ruta: '/gastos',
        ancla: 'gasto-guardar',
      },
      {
        titulo: 'Revisa el envío',
        parrafos: ['Abajo ves cada gasto y si está «Sin enviar» o «Enviado».'],
        ruta: '/gastos',
        ancla: 'gasto-lista',
      },
    ],
  },
  {
    id: 'precerrar-caja',
    titulo: 'Precerrar la caja',
    resumen: 'Declara tu efectivo al terminar el día.',
    icono: 'dash',
    roles: ['cobrador'],
    pasos: [
      {
        titulo: 'Revisa tu efectivo',
        parrafos: [
          'Aquí está el detalle. Con arqueo ciego no verás el esperado: solo cuenta tu plata.',
        ],
        ruta: '/caja',
        ancla: 'caja-efectivo',
      },
      {
        titulo: 'Precierre',
        parrafos: [
          'Toca «Precerrar caja», escribe lo que contaste y confirma.',
          'Después no puedes registrar más en esa jornada.',
        ],
        ruta: '/caja',
        ancla: 'caja-precierre',
      },
      {
        titulo: 'Entrega la plata',
        parrafos: ['Tu supervisor o administrador la recibe y cierra la caja.'],
      },
    ],
  },
  {
    id: 'ordenar-ruta',
    titulo: 'Ordenar la ruta',
    resumen: 'Organiza las paradas del día.',
    icono: 'compass',
    roles: ['cobrador', 'supervisor'],
    pasos: [
      {
        titulo: 'Paradas de hoy',
        parrafos: ['Súbelas o bájalas con las flechas. «Visitar hoy» las quita o las pone.'],
        ruta: '/mapa',
        ancla: 'mapa-paradas',
      },
      {
        titulo: 'Deja que Kuadra ayude',
        parrafos: [
          '«Ordenar por cercanía» usa la distancia en línea recta y se puede deshacer.',
          '«Numerar en el mapa» te deja tocar los pines en tu orden.',
        ],
        ruta: '/mapa',
        ancla: 'mapa-acciones',
      },
      {
        titulo: 'En la lista',
        parrafos: ['Si guardaste un orden, en «Ruta» escoges «Mi orden» o «Más mora primero».'],
        ruta: '/',
      },
    ],
  },
  {
    id: 'crear-ruta',
    titulo: 'Crear una ruta',
    resumen: 'El grupo de clientes que atiende un cobrador.',
    icono: 'route',
    roles: ['admin'],
    pasos: [
      {
        titulo: 'Nueva ruta',
        parrafos: ['Toca «Nueva ruta».'],
        ruta: '/configuracion/rutas',
        ancla: 'config-nueva-ruta',
      },
      {
        titulo: 'Nombre y cobrador',
        parrafos: [
          'Escribe el nombre y elige el cobrador (puedes ser tú). Marca supervisores si tienes.',
          'Toca «Guardar ruta».',
        ],
      },
      {
        titulo: 'Sigue con el equipo',
        parrafos: ['Si falta el cobrador, créalo en «Personas» y vuelve a editar la ruta.'],
        ruta: '/configuracion/personas',
        ancla: 'config-nueva-persona',
      },
    ],
  },
  {
    id: 'crear-persona',
    titulo: 'Crear una persona',
    resumen: 'Cobradores y supervisores con usuario y PIN.',
    icono: 'people',
    roles: ['admin'],
    pasos: [
      {
        titulo: 'Nueva persona',
        parrafos: ['Toca «Nueva persona».'],
        ruta: '/configuracion/personas',
        ancla: 'config-nueva-persona',
      },
      {
        titulo: 'Sus datos',
        parrafos: [
          'Nombre, usuario, rol y PIN de 6 dígitos. Toca «Crear persona».',
          'Entrégale el PIN en persona: no se vuelve a mostrar.',
        ],
      },
      {
        titulo: 'Asígnale la ruta',
        parrafos: ['En «Rutas», usa «Editar» para elegir cobrador o supervisores.'],
        ruta: '/configuracion/rutas',
        ancla: 'config-nueva-ruta',
      },
    ],
  },
  {
    id: 'cargar-qr',
    titulo: 'Cargar el QR y las llaves',
    resumen: 'Lo que ve el cliente cuando paga digital.',
    icono: 'devices',
    roles: ['admin'],
    pasos: [
      {
        titulo: 'El QR',
        parrafos: [
          'Toca «Cargar imagen del QR» y elige el QR fijo del negocio.',
          'Revisa que el nombre sea el tuyo: la plata llega a esa cuenta.',
        ],
        ruta: '/configuracion/pagos',
        ancla: 'pagos-qr',
      },
      {
        titulo: 'Las llaves',
        parrafos: ['Elige el tipo, escribe la llave y toca «Agregar llave». Puedes tener hasta 5.'],
        ruta: '/configuracion/pagos',
        ancla: 'pagos-llaves',
      },
      {
        titulo: 'Guarda',
        parrafos: ['Toca «Guardar QR y llaves». El equipo los recibe cuando sincroniza con señal.'],
        ruta: '/configuracion/pagos',
        ancla: 'pagos-guardar',
      },
    ],
  },
  {
    id: 'crear-plantilla',
    titulo: 'Crear una plantilla',
    resumen: 'Guarda las condiciones de tus créditos.',
    icono: 'file-check',
    roles: ['admin'],
    pasos: [
      {
        titulo: 'Nueva plantilla',
        parrafos: ['Toca «Nueva plantilla».'],
        ruta: '/configuracion/plantillas',
        ancla: 'config-nueva-plantilla',
      },
      {
        titulo: 'Las condiciones',
        parrafos: [
          'Modalidad, frecuencia, número de cuotas, tasa, gracia y si se cobra domingos o festivos.',
          'Los términos los define tu empresa y es su responsabilidad cumplir la ley.',
        ],
      },
      {
        titulo: 'Vista previa',
        parrafos: ['Revisa las cuotas de ejemplo y toca «Guardar plantilla».'],
      },
    ],
  },
  {
    id: 'cliente-y-credito',
    titulo: 'Registrar un cliente y su crédito',
    resumen: 'De la ficha nueva al plan de cuotas.',
    icono: 'user',
    roles: ['admin', 'supervisor'],
    pasos: [
      {
        titulo: 'Nuevo cliente',
        parrafos: ['El cliente queda en la ruta que tienes abierta. Toca «Nuevo cliente».'],
        ruta: '/clientes',
        ancla: 'clientes-nuevo',
      },
      {
        titulo: 'Sus datos',
        parrafos: [
          'Escribe el nombre, confirma la autorización de datos y toca «Guardar cliente».',
        ],
        ruta: '/clientes/nuevo',
        ancla: 'cliente-guardar',
      },
      {
        titulo: 'Abre su ficha',
        parrafos: ['Búscalo y toca su nombre. Con señal, toca «Nuevo crédito».'],
        ruta: '/clientes',
        ancla: 'clientes-buscar',
      },
      {
        titulo: 'Revisa y confirma',
        parrafos: [
          'Escribe el valor, elige la plantilla, toca «Ver plan de cuotas» y luego «Confirmar crédito».',
        ],
      },
    ],
  },
  {
    id: 'abrir-cerrar-cajas',
    titulo: 'Abrir y cerrar cajas',
    resumen: 'Base en la mañana, arqueo al final.',
    icono: 'scale',
    roles: ['admin', 'supervisor'],
    pasos: [
      {
        titulo: 'Abrir',
        parrafos: ['Si hay rutas sin abrir, escribe la base de cada una en «Abrir cajas del día».'],
        ruta: '/caja',
        ancla: 'caja-abrir',
      },
      {
        titulo: 'Seguir el día',
        parrafos: ['Cada ruta muestra su estado. Con «Ver caja» entras al detalle.'],
        ruta: '/caja',
        ancla: 'caja-panel',
      },
      {
        titulo: 'Pendientes',
        parrafos: ['Dentro de la caja, aprueba gastos y confirma entregas.'],
      },
      {
        titulo: 'Cerrar',
        parrafos: [
          'Escribe el efectivo recibido y toca «Cerrar caja». Si falta o sobra, sigue las opciones.',
          'Una caja cerrada no se vuelve a abrir.',
        ],
      },
    ],
  },
  {
    id: 'verificar-pagos',
    titulo: 'Verificar pagos digitales',
    resumen: 'Aprueba o rechaza cada comprobante.',
    icono: 'check',
    roles: ['admin', 'supervisor'],
    pasos: [
      {
        titulo: 'La bandeja',
        parrafos: [
          'Aquí revisas los pagos digitales por verificar. Usa «Actualizar» para traer los nuevos.',
        ],
        ruta: '/verificacion',
        ancla: 'verificacion-cabeza',
      },
      {
        titulo: 'Compara',
        parrafos: [
          'Si hay pagos pendientes, revisa foto, banco, referencia y valor contra tu cuenta. Lee las alertas.',
        ],
        ruta: '/verificacion',
      },
      {
        titulo: 'Decide',
        parrafos: [
          'Toca «Aprobar (A)» o «Rechazar (R)» y elige el motivo.',
          'Tienes unos segundos para «Deshacer».',
        ],
        ruta: '/verificacion',
      },
    ],
  },
  {
    id: 'leer-reportes',
    titulo: 'Leer los reportes',
    resumen: 'Recaudo, cartera y resultados por ruta.',
    icono: 'chart',
    roles: ['admin', 'supervisor'],
    pasos: [
      {
        titulo: 'Periodo y ruta',
        parrafos: ['Elige qué quieres mirar.'],
        ruta: '/reportes',
        ancla: 'reportes-filtros',
      },
      {
        titulo: 'Lo del periodo',
        parrafos: [
          'Recaudado, efectividad, resultado estimado y colocado. El resultado es una estimación.',
        ],
        ruta: '/reportes',
        ancla: 'reportes-periodo',
      },
      {
        titulo: 'La cartera de hoy',
        parrafos: ['Saldo por cobrar y atrasos. No cambia con el periodo.'],
        ruta: '/reportes',
        ancla: 'reportes-cartera',
      },
      {
        titulo: 'Exportar',
        parrafos: [
          'Con «Exportar» bajas Excel, CSV o PDF. Los archivos llevan datos personales: cuídalos.',
        ],
        ruta: '/reportes',
        ancla: 'reportes-exportar',
      },
    ],
  },
];
