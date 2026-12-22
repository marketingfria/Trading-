# Auditoría — Fase 3: Motor (`0.3.0-fase3`)

**Fecha:** 21 de diciembre de 2026  
**Modo operativo:** PAPER exclusivamente · Solo lectura · Sin claves privadas  
**Arquitectura:** Dominio puro sin servidor (`src/domain/`) + adaptador de lectura pública en lista blanca

## Qué se construyó

1. **Calidad e integridad de mercado (`/src/domain/marketQuality.ts`)**
   - Descarta velas abiertas (`closed === false` o `closeTimeMs > nowMs`) y velas con OHLC inválido.
   - Ordena cronológicamente, consolida duplicados y detecta huecos de continuidad, anomalías de volatilidad intra-vela y antigüedad por temporalidad (`maxStaleMs`).
   - Evalúa la preparación global de las 5 temporalidades (`4h`, `1h`, `15m`, `5m`, `1m`).

2. **Motor de indicadores y estructura (`/src/domain/technicalEngine.ts`)**
   - Cálculos deterministas puros: `SMA`, `EMA`, `RSI (14 Wilder)`, `MACD (12/26/9)`, `ATR (14 Wilder)`, `ADX (14 Wilder)`, `Bollinger (20, 2)`, `VWAP (48)`, ratio de volumen, soportes/resistencias agrupados por pivotes y detección básica de patrones/divergencias RSI.
   - El sesgo estructural (`BULLISH`, `BEARISH`, `RANGING`, `UNKNOWN`) exige convergencia de múltiples indicadores (nunca decide por uno solo).

3. **Coordinador multitemporal (`/src/domain/multiTimeframe.ts`)**
   - Combina las 5 temporalidades usando `4h`/`1h` como contexto dominante y detecta confirmaciones, contradicciones y cambios de estructura.

4. **Adaptador público seguro (`/server/market/publicFeed.ts` y `/server/api.ts`)**
   - Endpoints `GET /api/market/snapshot` y `GET /api/market/series` con validación estricta en lista blanca (`BTC/USDT`, `ETH/USDT`, `SOL/USDT` y `4h/1h/15m/5m/1m`).
   - Solo consulta endpoints HTTPS públicos de solo lectura con tiempo límite de 7 s. Si la red falla, responde honestamente con error sin mostrar precios ficticios ni antiguos.

5. **Interfaz real `Mercado` (`/src/components/MercadoView.tsx` y `/src/components/CandlestickChart.tsx`)**
   - Selector de par y temporalidad, gráfico de velas cerradas en SVG con superposición opcional de `EMA20`/`EMA50`, niveles de soporte/resistencia, panel de indicadores, patrones/divergencias y tabla de calidad multitemporal.

## Salvaguardas verificadas

- Cero claves privadas, cero endpoints de ejecución real y cero datos simulados mostrados como actuales.
- Validación estricta de parámetros de entrada y lista blanca fija de hosts públicos HTTPS.
- Pureza sin servidor comprobada automáticamente: ningún módulo bajo `src/domain/` importa `node:`, `express`, `react` ni llama a `fetch(`.

## Pendiente (no iniciado hasta decir «avanza»)

- **Fase 4:** Lógica ejecutable de los 6 agentes independientes (Mercado, Técnico, Multitemporal, Oportunidades, Riesgo y Supervisor).
- **Fase 5:** Cartera PAPER completa (intención → orden → fill → posición → cierre) y validación Holdout.
- **Fase 6 y 7:** Automatización offline y compilación/firma Android APK en GitHub Actions.
