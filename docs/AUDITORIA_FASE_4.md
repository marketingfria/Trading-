# Auditoría — Fase 4: Seis agentes (`0.4.0-fase4`)

**Fecha:** 21 de diciembre de 2026  
**Modo operativo:** PAPER exclusivamente · Sin ejecución real · Sin servidor remoto  
**Arquitectura:** Pipeline puro determinista en `/src/domain/agentsEngine.ts` (portable 1:1 a Kotlin/Python)

## Qué se construyó

1. **Seis agentes independientes (`/src/domain/agentsEngine.ts`)**
   - **Agente 1 — Mercado:** certifica integridad, continuidad, frescura y disponibilidad en las 5 temporalidades (`4h`, `1h`, `15m`, `5m`, `1m`).
   - **Agente 2 — Análisis técnico:** evalúa convergencia de indicadores (`RSI`, `EMA20/50`, `MACD`, `ADX`, `ATR`, `Bollinger`, `VWAP`, volumen y divergencias) en `15m`; nunca decide por un único indicador.
   - **Agente 3 — Multitemporal:** contrasta las 5 temporalidades, identifica contexto dominante y registra contradicciones.
   - **Agente 4 — Oportunidades y estrategias:** puntúa estrategias registradas (`mtf-trend-pullback`, `range-mean-reversion`), detecta señales débiles y explica por qué se aceptan o rechazan. Por defecto las estrategias permanecen `disabled`/`draft` hasta superar Holdout en la Fase 5.
   - **Agente 5 — Riesgo y costes:** calcula comisiones ida y vuelta, deslizamiento ajustado por ATR, exposición proyectada y rentabilidad neta estimada; bloquea cualquier exceso de límite o coste desconocido.
   - **Agente 6 — Supervisor y coordinador:** valida cada sobre de entrada con `verifyAgentContractEnvelope`, aplica reglas *fail-closed*, ejecuta autoauditoría con `validateSupervisorDecision` y emite `ESTADO`, `CONTEXTO`, `OPORTUNIDAD`, `CONFIRMACIÓN`, `DECISIÓN`, `ESTRATEGIA` y `EJECUCIÓN` con explicación en español.

2. **Interfaz `Agentes` (`/src/components/AgentesView.tsx`)**
   - Permite elegir par (`BTC/USDT`, `ETH/USDT`, `SOL/USDT`) y ejecutar los 6 agentes localmente sobre velas cerradas reales.
   - Muestra el resumen oficial del Supervisor, la tabla individual de los 6 agentes (con `Ejecución real: Bloqueada`), las estrategias puntuadas por el Agente 4 y el desglose de riesgo/costes del Agente 5.

3. **Integración con `Inicio`**
   - La tarjeta de coordinación refleja la última decisión real del Supervisor y enlaza al reporte completo.

## Salvaguardas verificadas

- Ningún agente tiene permiso de ejecución real (`canExecuteRealOrders: false`).
- Ningún módulo bajo `src/domain/` importa `node:`, `express`, `react` ni llama a `fetch(`.
- Ante falta de datos, contradicciones, estrategias deshabilitadas o costes desconocidos, el sistema se revierte automáticamente a `WAIT / NOT_AUTHORIZED`.

## Pendiente (no iniciado hasta decir «avanza»)

- **Fase 5:** Cartera PAPER completa (ciclo intención → orden → fill → posición → cierre), comisiones reales en `paper.db` y validación histórica/Holdout en `evidence.db`.
- **Fase 6 y 7:** Automatización offline y compilación/firma Android APK en GitHub Actions.
