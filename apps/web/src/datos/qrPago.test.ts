// @vitest-environment jsdom
import jsQR from 'jsqr';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { trazoQr } from './dibujo-qr';
import {
  textoDeBytes,
  ERROR_IMAGEN,
  ERROR_SIN_QR,
  analizarQr,
  crc16,
  datosPago,
  fusionarPago,
  leerQr,
  motivoRechazo,
  validarLlave,
} from './qrPago';
import { emv, pixelesQr } from '../test/qr';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('CRC y TLV', () => {
  it('CRC-16/CCITT-FALSE: valor de referencia', () => {
    expect(crc16('123456789')).toBe('29B1');
  });

  it('lee nombre y ciudad de un QR estático válido, también con tildes', () => {
    expect(analizarQr(emv())).toEqual({
      tipo: 'emv',
      nombre: 'NEGOCIO FICTICIO',
      ciudad: 'CIUDAD FICTICIA',
      monto: undefined,
      deUnSoloUso: false,
      crcValido: true,
    });
    const tilde = emv({ nombre: 'PEÑA FICTICIA' });
    expect(analizarQr(tilde)).toMatchObject({ nombre: 'PEÑA FICTICIA', crcValido: true });
    expect(motivoRechazo(tilde)).toBeNull();
  });

  it('CRC malo, texto cortado o largo inválido: se leyó incompleto', () => {
    const bueno = emv();
    const malo = bueno.slice(0, -4) + (bueno.endsWith('0000') ? '1111' : '0000');
    for (const t of [malo, bueno.slice(0, -10), '000201' + '5999ABC', '000201' + 'xx02AB']) {
      expect(analizarQr(t)).toMatchObject({ tipo: 'emv', crcValido: false });
      expect(motivoRechazo(t)).toBe('Ese QR se leyó incompleto. Prueba con otra imagen.');
    }
  });

  it('con monto fijo o dinámico es de un solo pago', () => {
    for (const t of [emv({ monto: '15000' }), emv({ inicio: '12' })]) {
      expect(analizarQr(t).deUnSoloUso).toBe(true);
      expect(motivoRechazo(t)).toMatch(/un solo pago.*QR fijo/);
    }
    expect(analizarQr(emv({ monto: '15000' })).monto).toBe('15000');
  });

  it('vacío, demasiado largo, javascript: y data: se rechazan; un enlace es «otro»', () => {
    for (const t of ['', '  ', 'a'.repeat(1001), 'javascript:alert(1)', ' DATA:text/html,x']) {
      expect(motivoRechazo(t), t.slice(0, 20)).not.toBeNull();
    }
    expect(motivoRechazo('java\nscript:alert(1)')).not.toBeNull();
    expect(motivoRechazo('https://pago.ejemplo.invalid/x')).toBeNull();
    expect(analizarQr('https://pago.ejemplo.invalid/x').tipo).toBe('otro');
  });
});

describe('nombres con ñ y tildes en QR de distintos bancos', () => {
  const nombre = 'PEÑA ÁVILA FICTICIO';
  const enLatin1 = (texto: string) => Uint8Array.from(texto, (c) => c.charCodeAt(0));
  /** El mismo QR, con el CRC calculado sobre Latin-1. */
  const antiguo = (() => {
    const cuerpo = emv({ nombre }).slice(0, -4);
    let crc = 0xffff;
    for (const b of enLatin1(cuerpo)) {
      crc ^= b << 8;
      for (let i = 0; i < 8; i += 1) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
    }
    return cuerpo + crc.toString(16).toUpperCase().padStart(4, '0');
  })();

  it('Latin-1: se lee, se acepta y se dibuja con los mismos bytes', () => {
    const texto = textoDeBytes(enLatin1(antiguo));
    expect(texto).toBe(antiguo);
    expect(motivoRechazo(antiguo)).toBeNull();
    expect(analizarQr(antiguo).nombre).toBe(nombre);
    const { data, lado } = pixelesQr(antiguo);
    expect(jsQR(data, lado, lado)?.binaryData).toEqual([...enLatin1(antiguo)]);
  });

  it('UTF-8 con el largo contado en bytes', () => {
    const cuerpo = `00020101021126080004ficc5204000053031705802CO5921${nombre}6004CALI6304`;
    const texto = cuerpo.replace('5921', `59${new TextEncoder().encode(nombre).length}`);
    const completo = texto + crc16(texto);
    expect(motivoRechazo(completo)).toBeNull();
    expect(analizarQr(completo)).toMatchObject({ nombre, ciudad: 'CALI' });
  });

  it('lo que no se podría volver a dibujar igual no se acepta', () => {
    expect(textoDeBytes(enLatin1('tienda de peñ'))).toBeNull();
    expect(textoDeBytes(new TextEncoder().encode('peña'))).toBe('peña');
  });
});

describe('ida y vuelta: jsQR lee lo que dibuja uqr', () => {
  it.each([
    emv(),
    emv({ nombre: 'PEÑA FICTICIA' }),
    'Demostración de Kuadra: este código no recibe pagos',
    'x'.repeat(1000),
  ])('%#', (texto) => {
    const { data, lado } = pixelesQr(texto);
    expect(jsQR(data, lado, lado)?.data).toBe(texto);
  });

  it('deja 4 módulos de silencio y todo el trazo queda dentro', () => {
    const { lado, d } = trazoQr(emv());
    const inicios = [...d.matchAll(/M(\d+) (\d+)h(\d+)/g)];
    expect(Math.min(...inicios.map((m) => Number(m[1])))).toBe(4);
    expect(Math.min(...inicios.map((m) => Number(m[2])))).toBe(4);
    expect(Math.max(...inicios.map((m) => Number(m[1]) + Number(m[3])))).toBe(lado - 4);
  });
});

describe('leerQr', () => {
  function simularImagen(texto: string | null) {
    const cerrar = vi.fn();
    const { data, lado } = pixelesQr(texto ?? 'x');
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => ({ width: lado, height: lado, close: cerrar })),
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      fillRect: vi.fn(),
      drawImage: vi.fn(),
      getImageData: () => ({ data: texto ? data : new Uint8ClampedArray(data.length).fill(255) }),
    } as unknown as CanvasRenderingContext2D);
    return cerrar;
  }

  it('devuelve el contenido y libera la imagen', async () => {
    const cerrar = simularImagen(emv());
    await expect(leerQr(new Blob())).resolves.toBe(emv());
    expect(cerrar).toHaveBeenCalled();
  });

  it('sin QR en la imagen', async () => {
    simularImagen(null);
    await expect(leerQr(new Blob())).rejects.toThrow(ERROR_SIN_QR);
  });

  it('archivo que no es imagen', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValue(new Error('no')));
    await expect(leerQr(new Blob(['hola']))).rejects.toThrow(ERROR_IMAGEN);
  });
});

describe('llaves', () => {
  it('limpia y valida celulares de Nequi y Daviplata', () => {
    expect(validarLlave('Nequi', ' 300 000 0000 ', []).llave).toEqual({
      tipo: 'Nequi',
      valor: '3000000000',
    });
    for (const v of ['200 000 0000', '30000', '30000000000', 'abc']) {
      expect(validarLlave('Daviplata', v, []).error, v).toMatch(/10 dígitos/);
    }
  });

  it('exige valor de 1 a 80 caracteres, sin duplicados y máximo 5', () => {
    expect(validarLlave('Bre-B', '   ', []).error).toBeDefined();
    expect(validarLlave('Otra', 'a'.repeat(81), []).error).toBeDefined();
    expect(validarLlave('Otra', 'a'.repeat(80), []).llave).toBeDefined();
    expect(validarLlave('Cuenta de ahorros', 'Bancolombia 123-456789-00', []).llave?.valor).toBe(
      'Bancolombia 123-456789-00',
    );
    const lista = [{ tipo: 'Bre-B', valor: '@Ficticio' }];
    expect(validarLlave('Bre-B', '@ficticio', lista).error).toMatch(/ya está/);
    const llenas = Array.from({ length: 5 }, (_, i) => ({ tipo: 'Otra', valor: String(i) }));
    expect(validarLlave('Otra', 'nueva', llenas).error).toMatch(/hasta 5/);
  });
});

describe('fusión al guardar', () => {
  const antes = datosPago({ qr_url: '/viejo.png', llaves: [{ tipo: 'Otra', valor: 'a' }] });
  const ahora = { qr_contenido: emv(), llaves: [] };
  const fresca = {
    qr_url: '/viejo.png',
    llaves: [{ tipo: 'Otra', valor: 'a' }],
    arqueo_ciego: true,
    bancos: ['Nequi'],
  };

  it('cambia solo QR y llaves; lo vacío se quita del todo', () => {
    const r = fusionarPago(antes, ahora, fresca);
    expect(r).toStrictEqual({ arqueo_ciego: true, bancos: ['Nequi'], qr_contenido: emv() });
    expect(fusionarPago(antes, { llaves: [] }, fresca)).toStrictEqual({
      arqueo_ciego: true,
      bancos: ['Nequi'],
    });
  });

  it('no pisa lo que otra persona cambió mientras tanto', () => {
    expect(fusionarPago(antes, ahora, { ...fresca, qr_contenido: 'otro' })).toBeNull();
    expect(fusionarPago(antes, ahora, { ...fresca, llaves: [] })).toBeNull();
    // Si ya quedó justo como se quería, no es conflicto.
    expect(fusionarPago(antes, ahora, { qr_contenido: emv() })).not.toBeNull();
  });
});
