import { expect, it } from 'vitest';
import { escenario } from './pruebas';
import { reemplazarEstado } from './sync';

it('guardar la ruta no espera a otra pestaña que se quedó leyendo la sesión', async () => {
  const { db, datos } = await escenario({ clientes: 3 });
  const tienda = db.backendDB().transaction('sesion', 'readonly').objectStore('sesion');
  let leyendo = true;
  const seguir = () => {
    if (leyendo) tienda.get('actual').onsuccess = seguir;
  };
  seguir();
  const gana = await Promise.race([
    reemplazarEstado(db, datos).then(() => 'guardó'),
    new Promise((r) => setTimeout(() => r('esperando'), 3000)),
  ]);
  leyendo = false;
  expect(gana).toBe('guardó');
});
