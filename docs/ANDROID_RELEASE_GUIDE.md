# Guía de Release y empaquetado Android — Trading Inteligente (`v1.0.0`)

**Paquete estable:** `com.tradinginteligente.paper`  
**Modo operativo:** PAPER exclusivamente (sin dinero real, sin claves privadas de exchanges, sin servidor propio).

## 0. Cómo descargar e instalar el APK desde GitHub (nuevo)

El proyecto Android nativo real está ahora en **`android/`** (Kotlin + Chaquopy + Python 3.11 + SQLite ×3 + WorkManager), con compilación automática en **`.github/workflows/android-apk.yml`**.

1. Haz *push* de este repositorio a GitHub.
2. En tu repositorio de GitHub, abre la pestaña **Actions** → workflow **Build Android APK — Trading Inteligente**.
3. Al finalizar en verde, baja a **Artifacts** y descarga **`TradingInteligente-v1.0.0-debug-apk`** (contiene `app-debug.apk`, listo para instalar en Android para pruebas).
4. Para generar también el APK **Release firmado**, añade los 4 *Secrets* indicados en la sección 2.

## 1. Qué incluye este repositorio (listo y verificado)

- Lógica de dominio 100% pura y sin dependencias externas bajo `src/domain/` (portable 1:1 a Python 3.11 y Kotlin).
- Esquema de 3 bases SQLite independientes (`paper.db`, `evidence.db`, `security.db`) todas en versión `v2`, con migraciones transaccionales, `PRAGMA integrity_check` y `PRAGMA foreign_key_check`.
- Respaldo cifrado `scrypt + AES-256-GCM` (`.tibak`) y restauración atómica en 10 pasos con reversión automática.
- Motor de mercado público (velas cerradas `4h/1h/15m/5m/1m`), 6 agentes independientes con Supervisor fail-closed, cartera virtual PAPER con invariante contable, evaluación `in_sample / out_of_sample / holdout` con bloqueo Holdout y programación compatible con `WorkManager`.
- Base PWA offline segura (`/public/manifest.webmanifest`, `/public/sw.js`) que excluye `/api/*` de caché.
- Manifiesto técnico en `android-scaffold/release-manifest.json` y CI en `.github/workflows/ci.yml`.

## 2. Identidad y firma permanente (NUNCA subir el keystore a Git)

1. Genera un único *keystore* de producción en tu ordenador (fuera del repositorio):
   ```bash
   keytool -genkeypair -v -keystore ~/trading-inteligente-release.jks \
     -alias trading_inteligente -keyalg RSA -keysize 4096 -validity 10000
   ```
2. Guarda una copia cifrada de ese archivo `.jks` y sus contraseñas fuera del repositorio. Si lo pierdes, no podrás publicar actualizaciones que conserven los datos SQLite locales del teléfono.
3. `.gitignore` y el CI ya bloquean `*.jks`, `*.keystore`, `*.db`, `*.tibak` y `.env*`.
4. Si compilas el APK en GitHub Actions, carga el keystore como *Secret* codificado en Base64 (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`).

## 3. Puente hacia el proyecto Android (Kotlin + Chaquopy + Python 3.11)

- **Identidad fija:** `applicationId = "com.tradinginteligente.paper"`, `versionCode` siempre creciente y `versionName = "1.0.0"`.
- **Migraciones SQLite:** conserva `paper.db`, `evidence.db` y `security.db` por separado; nunca fusiones archivos sin una migración probada.
- **WorkManager:** usa los nombres únicos de `android-scaffold/release-manifest.json`:
  - `com.tradinginteligente.paper.LIGHTWEIGHT_CHECK` (`PeriodicWorkRequest`, mín. 15 min, sin red requerida).
  - `com.tradinginteligente.paper.FULL_ANALYSIS` (`PeriodicWorkRequest`, mín. 60 min, red `CONNECTED`, `requiresBatteryNotLow = true`).
- **Port 1:1:** traduce los módulos de `src/domain/` a Python 3.11 dentro de `app/src/main/python/` y las vistas a Jetpack Compose o WebView local empaquetado.

## 4. Lista de pruebas en teléfono físico antes de distribuir

1. Instalar `v1.0.0` y confirmar inicio en `READY` con `paper.db v2`, `evidence.db v2`, `security.db v2`.
2. Activar modo avión: confirmar que el panel abre offline y que **no muestra cotizaciones antiguas como actuales**.
3. Crear cartera virtual PAPER, ejecutar intención → orden → fill y confirmar ecuación contable cuadrada.
4. Cerrar completamente la app y reiniciar el teléfono: confirmar que cartera, evidencias y auditoría persisten intactas.
5. Exportar copia `.tibak` cifrada, verificarla sin restaurar y probar restauración en un entorno limpio.
6. Confirmar comportamiento con ahorro de batería: al reabrir la app, el panel comprueba tareas vencidas sin asumir que corrieron en segundo plano.
7. Instalar una actualización `1.0.1` firmada con el mismo keystore y verificar que **no se pierden los datos SQLite**.
