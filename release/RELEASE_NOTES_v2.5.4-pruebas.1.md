# Control Financiero 2.5.4 — Pruebas 1

APK para Android 10 o posterior. Se instala como **Control Financiero Pruebas**, separado de la aplicación habitual. No actualiza ni reemplaza la instalación existente: no está disponible aquí su clave original de firma. No desinstales la app habitual.

Esta entrega permite comprobar los cambios recientes en una copia independiente. En Android se añadieron pruebas de base de datos para saldos, transferencias, edición/borrado y restauración de respaldos; la corrección del rango semanal corresponde a la web. No se añadieron funciones nuevas al Android de esta entrega.

## Cómo probar

1. Exporta un respaldo JSON desde tu aplicación habitual y consérvalo.
2. Descarga e instala `Control-Financiero-2.5.4-pruebas.1.apk`.
3. Abre **Control Financiero Pruebas**, importa una copia del JSON y comprueba cuentas, saldos y movimientos.
4. Prueba crear, editar y borrar una transferencia: el total combinado de ambas cuentas debe conservarse.
5. Para esta primera comprobación usa los datos locales y deja Supabase sin configurar. La app habitual conserva sus propios datos.

Compilación comprobada y pruebas Robolectric/SQLite ejecutadas sobre la variante `pruebas`. No se ha probado en un teléfono físico. Esta versión preliminar usa un certificado de prueba diferente al de v2.5.3 y no sustituye la última versión estable de GitHub.

Para reproducir: JDK 17 y SDK 35; `bash gradlew testPruebasUnitTest assemblePruebas`. El APK generado está en `app/build/outputs/apk/pruebas/`.
