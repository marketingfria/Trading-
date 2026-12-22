# Auditoría — Fase 1: Protección y Estructura Base

**Proyecto:** Trading Inteligente (`com.tradinginteligente.paper`)  
**Versión:** `0.1.0-fase1`  
**Fecha:** 21 de diciembre de 2026  
**Modo operativo:** `PAPER` exclusivamente (sin dinero real ni claves privadas de exchanges)

---

## 1. Alcance implementado en esta fase

- **Tres bases SQLite separadas (`node:sqlite`):**
  - `data/sqlite/paper.db` — Cartera virtual PAPER y ledger contable (`paper_accounts`, `paper_ledger`).
  - `data/sqlite/evidence.db` — Estrategias versionadas, protección Holdout (`holdout_locked`) y evidencias (`strategies`, `evaluation_evidence`).
  - `data/sqlite/security.db` — Auditoría persistente (`audit_events`), tareas interrumpidas (`task_runs`) e historial de respaldos (`backup_history`).
- **Migraciones versionadas y transaccionales:** `PRAGMA user_version` + tabla `schema_migrations` con checksum SHA-256.
- **Control de integridad y fail-closed:** `PRAGMA integrity_check` y `PRAGMA foreign_key_check` al iniciar y bajo demanda. Si falla cualquier archivo, `writesBlocked = true`, el sistema pasa a `ERROR` y ofrece restauración.
- **Recuperación de tareas interrumpidas:** cualquier fila `running` dejada por un cierre inesperado se marca como `interrupted` al reiniciar y eleva el estado a `DEGRADED`.
- **Respaldo cifrado autenticado (`TI_BACKUP_V1`, extensión `.tibak`):**
  - Derivación de clave con `scrypt` (`N=16384, r=8, p=1`, sal aleatoria de 16 bytes).
  - Cifrado `AES-256-GCM` (IV aleatorio de 12 bytes + etiqueta de autenticación).
  - Verificación SHA-256 por base de datos y coincidencia entre manifiesto externo y autenticado.
- **Restauración segura en 10 pasos:** lectura, formato, contraseña, autenticación GCM, verificación real con `PRAGMA integrity_check` en directorio temporal, validación de versión de esquema, instantánea de rollback, sustitución atómica por `rename`, reapertura y reversión automática si cualquier paso falla.
- **CI en GitHub (`.github/workflows/ci.yml`):** verificación TypeScript (`npm run lint`), pruebas automatizadas (`npm test`), build (`npm run build`) y bloqueo de archivos `.db`, `.tibak`, `.keystore` y `.jks` rastreados en Git.

## 2. Seguridad y limitaciones honestas

- **Entorno de ejecución:** Este espacio compila y audita la aplicación web local-first (React + TypeScript + Node.js/SQLite). La firma permanente de APK (`keystore`), integración **Chaquopy / Python 3.11** y **WorkManager** nativo deben compilarse y probarse en Android Studio o un runner Linux con Android SDK.
- **Datos de mercado y agentes:** Aún **no** están activos en Fase 1 (`dataFeedStatus = 'no_iniciado'`). Las secciones `Mercado`, `Agentes`, `Cartera PAPER` y `Estrategias` muestran explícitamente su plano técnico sin presentar datos antiguos o ficticios como actuales.
- **Sincronización con GitHub:** El archivo `.github/workflows/ci.yml` queda listo en el repositorio; tras vincularlo desde el panel de GitHub en AI Studio, cada `push` o PR ejecutará automáticamente la auditoría de CI.

## 3. Siguiente paso sugerido — Fase 2 (Organización)

- Definir contratos JSON estrictos para los 5 timeframes (`4h, 1h, 15m, 5m, 1m`) y los 6 agentes.
- Separar la capa de servicios Python/TypeScript por dominio (`mercado`, `tecnico`, `multitemporal`, `oportunidades`, `riesgo`, `supervisor`, `paper`, `evidencias`).
- Validar compatibilidad 1:1 con los futuros wrappers Kotlin/Chaquopy.
