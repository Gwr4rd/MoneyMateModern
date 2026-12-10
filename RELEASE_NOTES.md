# Control Financiero 2.6.0

Conciliación de saldos, transferencias entre monedas y recuperación de movimientos en Android y web.

## Novedades

- Concilia una cuenta con un extracto y registra la diferencia como un ajuste con fecha y motivo.
- Las transferencias entre monedas conservan ambos importes y el tipo de cambio. Los totales y gráficos se agrupan por moneda.
- La papelera recupera movimientos, transferencias completas y cuentas sin movimientos activos.
- Los movimientos previstos semanales o mensuales no afectan el saldo hasta que confirmas su registro.
- Los reportes incluyen un resumen por cuenta y periodo. En Android puedes activar el bloqueo biométrico o del dispositivo y ocultar los datos en recientes.

## Compatibilidad

- Mantiene el identificador y el certificado de firma de `2.5.3`. Los respaldos nativos conservan también la papelera y los planes.
- No requiere cambiar la tabla de Supabase. Actualiza Android y web antes de sincronizar transferencias entre monedas: los clientes anteriores no conservan el importe recibido.

## Instalación

Descarga `Control-Financiero-2.6.0.apk` e instálalo sobre la versión anterior. Recomendamos guardar antes una copia nativa de tus datos.

## Requisitos

- Android 10 o posterior.
