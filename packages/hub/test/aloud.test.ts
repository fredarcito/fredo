import { expect, it } from 'vitest';
import { aloud } from '../src/aloud.ts';

it('says what a voice would read wrong', () => {
  for (const [shown, said] of [
    ['Máxima de 27 °C y 1° en Puno', 'Máxima de 27 grados centígrados y un grado en Puno'],
    ['Hace -3° en Cusco', 'Hace menos 3 grados en Cusco'],
    ['El pull request #1482 ya tiene merge en GitHub.', 'El pul ricuest número 1482 ya tiene merch en guítjab.'],
    ['Bitcoin está en $97,450, un 2.5 % más', 'Bitcoin está en 97450 dólares, un 2,5 % más'],
    ['Cuesta $1,234.50 o S/ 350', 'Cuesta 1234,50 dólares o 350 soles'],
    ['La versión 0.1.5 y v24.1.0 con Opus 5.6', 'La versión 0 punto 1 punto 5 y versión 24 punto 1 punto 0 con ópus 5 punto 6'],
    ['A las 3:30 p. m. y a las 8 p.m.', 'A las 3:30 de la tarde y a las 8 de la noche.'],
    ['Es a las 9:15 a. m. Lleva el informe.', 'Es a las 9:15 de la mañana. Lleva el informe.'],
    ['Cambié ui.cpp → listo', 'Cambié u i punto cpp, listo'],
    ['Son 1.500 filas y 12,000 más', 'Son 1500 filas y 12000 más'],
    ['El 26/12/2026 a las 15:30, de 10-12', 'El 26/12/2026 a las 15:30, de 10-12'],
    ['Emergencia en la capital: apiario', 'Emergencia en la capital: apiario'],
  ] as const) expect(aloud(shown, 'es')).toBe(said);
  expect(aloud('It is 27 °C', 'en')).toBe('It is 27 °C');
});
