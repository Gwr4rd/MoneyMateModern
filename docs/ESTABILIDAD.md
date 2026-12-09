# Verificación de saldos, respaldos y sincronización

El filtro semanal web calcula ahora el domingo a partir del lunes de la misma
semana, incluso al cruzar de mes o año. Antes podía incluir casi un mes adicional.

Se añadieron pruebas Android con Robolectric y SQLite para ingresos/gastos,
conservación de saldos al transferir, edición/borrado de ambas partes de una
transferencia y restauración de respaldos conservando identificadores. Los rangos
semanales Android y web se verifican en los mismos límites de mes/año.

Las pruebas web de Supabase usan el cliente real con transporte simulado: una
escritura con versión antigua debe fallar, un fallo de red conserva la copia
remota y el reintento usa la revisión esperada. No acceden a cuentas ni datos reales.

## Comprobaciones

- `cd web && pnpm install --frozen-lockfile && pnpm test && pnpm build`
- Con JDK 17 y SDK 35: `./gradlew testDebugUnitTest assembleDebug`

GitHub Actions ejecuta estas pruebas además de compilar. Robolectric permite
verificar la base Android sin depender de un emulador; no sustituye una prueba en
un teléfono real. La sincronización entre dos dispositivos con un Supabase real,
la actualización del APK con la firma existente y los permisos/importaciones de
archivos del teléfono siguen pendientes. No se publicó un release.
