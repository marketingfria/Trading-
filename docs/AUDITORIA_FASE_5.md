# Auditoría — Fase 5: PAPER completo y Holdout (`0.5.0-fase5`)

**Fecha:** 21 de diciembre de 2026  
**Modo operativo:** PAPER exclusivamente · Dinero virtual · Sin claves privadas  
**Almacenes actualizados:** `paper.db` v2 · `evidence.db` v2 (migraciones transaccionales `PRAGMA user_version`)

## Qué se construyó

1. **Contabilidad pura PAPER y backtesting (`/src/domain/paperLedger.ts`, `/src/domain/backtestEngine.ts`)**
   - Cálculo explícito de precio efectivo de fill, comisión (`0.10%` por lado) y deslizamiento (`0.05%` por lado).
   - Verificación continua de la ecuación obligatoria: `Saldo inicial + depósitos virtuales - compras + ventas - costes = efectivo disponible`.
   - Backtester determinista cronológico dividido estrictamente en `in_sample` (55%) → `out_of_sample` (25%) → `holdout` (20%).

2. **Migraciones SQLite v2 y servicios transaccionales (`/server/paper/paperService.ts`, `/server/evidence/evidenceService.ts`)**
   - `paper.db` v2 incorpora `paper_intents`, `paper_orders`, `paper_fills` y `paper_positions` con claves foráneas y restricciones `CHECK`.
   - `evidence.db` v2 incorpora `holdout_audit` para auditar cada intento de ajuste de parámetros.
   - Todas las operaciones se ejecutan en transacciones `BEGIN IMMEDIATE` con reversión automática si falla el invariante contable o falta inventario.

3. **Interfaz real `Cartera PAPER` y `Estrategias` (`/src/components/CarteraPaperView.tsx`, `/src/components/EstrategiasView.tsx`)**
   - Ciclo visible y separado: **Intención → Orden pendiente → Fill → Posición → Cierre**, con cancelación de órdenes pendientes y depósito virtual.
   - Registro de estrategias conectado a `evidence.db`, evaluación en vivo con velas cerradas reales, botón para probar y registrar el bloqueo Holdout (`HTTP 403`) y puerta estricta de aprobación.

## Salvaguardas verificadas

- Consultas SQL 100% parametrizadas, validación de pares/estados/importes finitos positivos y bloqueo automático de escrituras ante corrupción SQLite.
- Prohibido aprobar estrategias sin superar simultáneamente `in_sample`, `out_of_sample` y `holdout`.
- Prohibido modificar parámetros sobre la partición `holdout` mientras `holdout_locked = 1`.

## Pendiente (no iniciado hasta decir «avanza»)

- **Fase 6:** Automatización offline / programación periódica (WorkManager / PWA offline) y recuperación al abrir.
- **Fase 7:** Release Android APK estable (identidad, firma y flujo de compilación en GitHub Actions).
