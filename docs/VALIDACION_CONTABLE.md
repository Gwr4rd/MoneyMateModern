# Validación de Control Financiero 2.6.0

- Conciliación: abre una cuenta y elige **Conciliar saldo**. El cálculo incluye los movimientos hasta el cierre de la fecha elegida. La diferencia se registra con fecha y motivo como ajuste, sin cambiar el saldo inicial.
- Divisas: la moneda pertenece a la cuenta. Una transferencia entre dos monedas registra el débito, el crédito y el tipo de cambio implícito (crédito dividido por débito). No se consulta una tasa externa ni se cambia el valor de movimientos antiguos. Los totales y gráficos se agrupan por moneda.
- Papelera: en **Datos > Papelera** se pueden recuperar movimientos, transferencias completas y cuentas sin movimientos activos. Las cuentas con historial activo se conservan; en su lugar se pueden ocultar. Si una transferencia no se puede restaurar porque falta una cuenta, restaura primero esa cuenta.
- Previstas: permite una frecuencia mensual o semanal. Un movimiento previsto no afecta saldos ni reportes hasta pulsar **Registrar**. Un plan iniciado el 31 vuelve a ese día en los meses que lo tienen.
- Excel: la hoja **Resumen por cuenta** indica los límites del periodo, moneda, saldo inicial, ingresos, gastos, transferencias enviadas y recibidas, ajustes netos y saldo final. No consolida monedas sin conversión.
- Android: en **Preferencias > Privacidad** puedes activar el bloqueo con biometría o credenciales del dispositivo. El contenido en recientes se oculta de forma predeterminada. En Android 10 a 12, esta opción también impide las capturas de pantalla.

## Alcance del respaldo

La papelera y los planes se conservan en el dispositivo. Un respaldo nativo de Android (`.mmbak`) incluye ambos. JSON, la sincronización con Supabase y las hojas de cálculo incluyen los movimientos ya registrados; no incluyen la papelera ni los planes. Para transferencias entre monedas, actualiza Android y web antes de sincronizar con ambos: versiones anteriores no conservan el importe recibido.

## Pruebas

- Android: `gradlew.bat :app:assembleDebug :app:assembleDebugAndroidTest :app:lintDebug`. En un emulador o dispositivo de pruebas, instala ambos APK y ejecuta `adb shell am instrument -w com.codex.moneymate.test/com.codex.moneymate.LedgerChecks`. La instrumentación usa bases de prueba independientes; no toca la base personal.
- Web: `pnpm test` y `pnpm build` desde el directorio `web`.
- Las pruebas cubren bases antiguas reconstruidas con datos sintéticos (v5 y v9), transferencias con dos importes, preservación de identificadores, restauración nativa, fechas de fin de mes e historiales de 25.000 movimientos. Para validar con un respaldo real, usar una copia anonimizada fuera de Git.
