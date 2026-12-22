# Auditoría — Fase 6: Automatización (`0.6.0-fase6`)

**Fecha:** 21 de diciembre de 2026  
**Alcance:** Programación de tareas periódicas (modelo compatible con Android `WorkManager`), recuperación honesta al abrir, migración `security.db` v2, base PWA offline segura y panel de control dentro de *Sistema y seguridad*.

## 1. Cambios principales

1. **Planificador puro sin servidor (`/src/domain/automationScheduler.ts`):**
   - Dos tipos de tarea alineados con la especificación v1.0: `lightweight_check` (integridad SQLite, motor local, tareas pendientes) y `full_analysis` (velas cerradas públicas en 5 temporalidades y coordinación de los 6 agentes).
   - Validación estricta de intervalos mínimos (`>= 15 min`, compatible con `PeriodicWorkRequest` de `WorkManager`), pares permitidos y política de reintento exponencial.
   - `evaluateMissedRuns`: **nunca asume** que una tarea se ejecutó mientras la app estuvo cerrada o suspendida por ahorro de batería; reporta explícitamente tareas vencidas, en curso, pausadas o interrumpidas.
   - Cero dependencias de `node:`, `express`, `react` ni `fetch(`.

2. **Persistencia SQLite `security.db` v2 (`/server/protection/dbManager.ts`):**
   - Migración transaccional `v2` con tablas `scheduled_jobs` y `job_executions` (claves foráneas y restricciones `CHECK`).
   - Recuperación automática al arrancar: cualquier fila en `job_executions` con estado `running` tras un cierre inesperado pasa a `interrupted` y queda auditada en `audit_events`.

3. **Servicio local y API REST (`/server/automation/automationService.ts`, `/server/api.ts`):**
   - Sin procesos permanentes en segundo plano ni bucles innecesarios.
   - `GET /api/automation/state`, `POST /api/automation/reconcile`, `PATCH /api/automation/jobs/:id` y `POST /api/automation/jobs/:id/run`.
   - Si no hay red durante un análisis completo, falla limpiamente sin reutilizar cotizaciones antiguas.

4. **Base PWA offline segura (`/public/manifest.webmanifest`, `/public/icon.svg`, `/public/sw.js`):**
   - Service Worker mínimo registrado solo en compilación de producción.
   - Regla explícita de red directa para `/api/*` y orígenes externos: **jamás cachea precios ni respuestas de SQLite**.

5. **Interfaz integrada en las 6 secciones v1.0 (`/src/components/AutomationPanel.tsx`):**
   - Integrado dentro de **Sistema y seguridad** (sin crear una 7.ª sección en la navegación).
   - Controles de intervalo, par público, pausa/reactivación, ejecución manual o de recuperación, reconciliación al abrir, historial reciente y especificación portable para Kotlin `WorkManager`.

## 2. Verificación ejecutada

- Pruebas automatizadas (`npm test`): **30/30 superadas** (incluyendo F6.1–F6.6: pureza del módulo, validación WorkManager, no asunción de ejecución cerrada, migración `security.db` v2, modo offline honesto y recuperación tras reinicio).
- `tsc --noEmit` (`npm run lint`): **0 errores**.
- Compilación frontend (`npm run build`): **correcta**.
- Comprobación de seguridad: SQL parametrizado, validación de entradas, cero dinero real, cero claves privadas y sin bases `.db` rastreadas en Git.
