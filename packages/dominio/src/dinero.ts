declare const marca: unique symbol;

/** Pesos colombianos como entero seguro. Nunca flotante. */
export type Pesos = number & { readonly [marca]: 'Pesos' };

export function pesos(n: number): Pesos {
  if (!Number.isSafeInteger(n)) {
    throw new RangeError(`Los pesos deben ser un entero seguro, se recibió: ${String(n)}`);
  }
  return n as Pesos;
}

/** Formato "$ 1.250.000" (es-CO, sin decimales, espacio normal tras el signo). */
export function formatearPesos(p: Pesos): string {
  const n = Number(p);
  // Agrupación manual: Intl en es-CO no agrupa los números de 4 cifras (1000).
  const agrupado = String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${n < 0 ? '-' : ''}$ ${agrupado}`;
}

export function sumar(a: Pesos, b: Pesos): Pesos {
  return pesos(a + b);
}

export function restar(a: Pesos, b: Pesos): Pesos {
  return pesos(a - b);
}
