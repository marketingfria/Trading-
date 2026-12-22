# Auditoría — Fase 2: Organización y Contratos Sin Servidor

**Proyecto:** Trading Inteligente (`com.tradinginteligente.paper`)  
**Versión:** `0.2.0-fase2`  
**Contrato de dominio:** `1.0.0`  
**Fecha:** 21 de diciembre de 2026

---

## 1. Objetivo de esta fase

Separar el corazón lógico de **Trading Inteligente** en módulos puros (`src/domain/`) con **cero dependencias de servidores remotos, Node.js o UI**, listos para correr dentro del teléfono (Android / Kotlin / Chaquopy / Python 3.11 o empaquetado APK local-first).

## 2. Módulos creados

- `src/domain/contracts.ts` — Contratos `v1.0.0` de los 6 agentes independientes, las 5 temporalidades (`4h, 1h, 15m, 5m, 1m`), los 3 pares (`BTC/USDT, ETH/USDT, SOL/USDT`), ciclo de vida PAPER (`intent → pending_order → fill → position → closed`), Holdout y puerto hexagonal `LocalPersistencePort`.
- `src/domain/registry.ts` — Fuente única de verdad para `AGENT_REGISTRY`, `TIMEFRAME_SPECS`, `SUPPORTED_PAIRS` y `DOMAIN_MODULES`.
- `src/domain/validators.ts` — Validadores puros fail-closed:
  - `validateCandle`: exige velas cerradas, timestamps ordenados y OHLC coherente.
  - `validatePaperAccountingInvariant`: verifica `saldo inicial + depósitos - compras + ventas - costes = efectivo disponible`.
  - `validateHoldoutMutation`: bloquea modificar parámetros usando datos `holdout`.
  - `verifyAgentContractEnvelope`: valida versión, marca de tiempo ISO y error explícito en fallos.
  - `validateSupervisorDecision`: impide `APPROVED / PAPER_ALLOWED` con costes desconocidos, agentes fallidos o falta de confirmación multitemporal.
- `src/domain/domain.test.ts` — Suite unitaria de auditoría para los contratos e invariantes.

## 3. Verificación de diseño sin servidor

- Ningún archivo de `src/domain/` importa `express`, `node:*`, `fetch` ni `react`.
- Todos los agentes declaran `canExecuteRealOrders: false` y `requiresRemoteServer: false`.
- Los datos de mercado y la ejecución de agentes **aún no se activan** (siguen reservados para Fases 3 y 4).
