export interface EntradaRenovacion {
  saldoPendienteAnterior: number;
  nuevoCapital: number;
  /** Si es true, un nuevo capital menor al saldo se acepta (queda saldoRestante en el crédito anterior). */
  permitirMenor?: boolean;
}

export interface ResultadoRenovacion {
  saldoDescontado: number;
  efectivoAEntregar: number;
  /** Saldo que sigue pendiente en el crédito anterior (0 salvo permitirMenor). */
  saldoRestante: number;
}

export function calcularRenovacion(e: EntradaRenovacion): ResultadoRenovacion {
  const { saldoPendienteAnterior: saldo, nuevoCapital: nuevo } = e;
  if (!Number.isSafeInteger(saldo) || saldo < 0 || !Number.isSafeInteger(nuevo) || nuevo <= 0) {
    throw new RangeError('Saldo y nuevo capital deben ser enteros (saldo >= 0, capital > 0)');
  }
  if (nuevo < saldo) {
    if (!e.permitirMenor) {
      throw new RangeError(
        `El nuevo capital (${nuevo}) no cubre el saldo pendiente (${saldo}) del crédito anterior`,
      );
    }
    return { saldoDescontado: nuevo, efectivoAEntregar: 0, saldoRestante: saldo - nuevo };
  }
  return { saldoDescontado: saldo, efectivoAEntregar: nuevo - saldo, saldoRestante: 0 };
}
