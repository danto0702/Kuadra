import { CONTACTO, enlaceWhatsApp } from './config';

export function Escribenos({ mensaje }: { mensaje: string }) {
  return (
    <p>
      Escríbenos por{' '}
      <a href={enlaceWhatsApp(CONTACTO.whatsapp, mensaje)}>WhatsApp +57 312 388 5012</a> o a{' '}
      <a href={`mailto:${CONTACTO.correo}`}>{CONTACTO.correo}</a>.
    </p>
  );
}

export function EnlaceNoSirve({ incompleto }: { incompleto: boolean }) {
  return (
    <>
      <h1>{incompleto ? 'Abre el enlace desde tu correo' : 'El enlace ya no sirve'}</h1>
      <p>
        {incompleto
          ? 'Esta página necesita el enlace completo que te enviamos. Ábrelo otra vez desde el mensaje.'
          : 'Puede haber vencido, haberse usado ya o haber sido reemplazado por uno más reciente.'}
      </p>
      <Escribenos mensaje="Hola, necesito un enlace nuevo de Kuadra." />
    </>
  );
}
