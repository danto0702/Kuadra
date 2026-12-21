import { describe, expect, it } from 'vitest';
import { enlaceWhatsApp, telefonoWhatsApp, textoComprobante } from './comprobante';

describe('comprobante por WhatsApp', () => {
  it('antepone 57 a los números de 10 dígitos', () => {
    expect(telefonoWhatsApp('300 123 4567')).toBe('573001234567');
    expect(telefonoWhatsApp('+57 300 123 4567')).toBe('573001234567');
    expect(telefonoWhatsApp('123')).toBeNull();
    expect(telefonoWhatsApp(null)).toBeNull();
  });

  it('incluye negocio, cliente, fecha, efectivo, digital por verificar, referencia y saldo', () => {
    const t = textoComprobante({
      negocio: 'Negocio Demo',
      cliente: 'Tienda La Esquina',
      fecha: '2026-12-21T15:30:00Z',
      partes: [
        { metodo: 'efectivo', monto: 3000 },
        { metodo: 'digital', monto: 2000, banco: 'Nequi', referencia: 'NQ-77' },
      ],
      saldoNuevo: 90000,
    });
    expect(t).toContain('Negocio Demo');
    expect(t).toContain('Tienda La Esquina');
    expect(t).toMatch(/21\/12\/2026/);
    expect(t).toMatch(/10:30/);
    expect(t).toContain('Efectivo: $ 3.000');
    expect(t).toContain('Por verificar');
    expect(t).toContain('ref. NQ-77');
    expect(t).toContain('Nuevo saldo: $ 90.000');
  });

  it('arma el enlace wa.me con el texto codificado', () => {
    const u = enlaceWhatsApp('3001234567', 'Hola & gracias');
    expect(u).toBe('https://wa.me/573001234567?text=Hola%20%26%20gracias');
    expect(enlaceWhatsApp(null, 'x')).toBe('https://wa.me/?text=x');
  });
});
