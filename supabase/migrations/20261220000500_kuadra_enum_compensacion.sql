-- Kuadra de PascalIA - Etapa 2B / migracion 5: nuevo metodo de pago 'compensacion'.
-- Va en su propia migracion: un valor nuevo de un enum no se puede usar en la misma transaccion
-- en la que se agrega. 'compensacion' liquida el saldo de un credito que se renueva (no mueve caja).
alter type kuadra.metodo_pago add value if not exists 'compensacion';
