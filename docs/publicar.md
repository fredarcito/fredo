# Publicar una versión de Fredo

Cada versión es una sola cosa: la app de la Mac, con el programa del robot adentro. Quien ya tiene Fredo no hace nada más que tocar "Actualizar": primero en la app (General) y después en el robot.

## Una sola vez

1. Pagar la cuenta de desarrollador de Apple (99 USD por año).
2. Crear el certificado **Developer ID Application** (Xcode → Settings → Accounts → Manage Certificates) y dejarlo en el Llavero.
3. Crear una contraseña para apps en appleid.apple.com y tener a mano el Team ID. Antes de publicar, en la terminal: `export APPLE_ID=… APPLE_PASSWORD=… APPLE_TEAM_ID=…`. Nunca en el repo.
4. **Guardar una copia de `~/.fredo-keys` en un lugar seguro**, fuera de esta Mac. Son las dos claves que firman las actualizaciones: `firmware.pem` (el robot) y `app.key` (la app). Si se pierden, los Fredos que ya estén en la calle no se pueden actualizar nunca más; si alguien las copia, puede hacerse pasar por nosotros.

## Cada versión

1. Subir `version` en `packages/desktop/package.json`. Es la única: la app y el robot la toman de ahí.
2. Hacer commit y push.
3. `npm run release -w @fredo/desktop -- --check` dice si falta algo.
4. `npm run release -w @fredo/desktop` la arma en `packages/desktop/release`, sin publicar. Instalar ese `.dmg` y probarlo.
5. `npm run release -w @fredo/desktop -- --publish` la arma y la sube a GitHub. Desde ahí, cada Fredo la encuentra al abrirse y una vez por día.

`-- --dry` hace todo menos lo de Apple, para probar.

## Antes de la primera

- Sin cuenta de Apple, macOS desconfía de la app al abrirla. Por eso no se publica todavía.
- Falta probar la firma y la notarización con el certificado real.
- `pjsua` (las llamadas) es GPL: revisar esa licencia antes de vender Fredo.
- Solo sale para Mac con Apple silicon.
- Un robot nuevo tiene que salir con un programa firmado con `firmware.pem` (`npm run board`), o no va a aceptar actualizaciones.
- La firma protege de lo que llega por la red, no de alguien con el robot abierto y un cable. El arranque seguro del chip lo cubriría, pero no tiene vuelta atrás: decidirlo antes de fabricar.
