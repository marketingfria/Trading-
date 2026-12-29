# Arquitectura Oficial — Trading Inteligente (Agentes y Aplicación Completa)

**Identificador:** `com.tradinginteligente.paper` · **Versión:** `1.0.0` (`versionCode 10043`)
**Plataforma:** Android nativo (Kotlin + Chaquopy + Python 3.11 + SQLite ×3 + WorkManager), con soporte de 32 bits (`armeabi-v7a`, verificado en Infinix X6525B · Android 13) y 64 bits (`arm64-v8a`, `x86_64`).
**Regla fundamental:** **Modo `PAPER` exclusivamente.** Sin dinero real, sin claves privadas de exchanges, sin ejecución de órdenes reales (`allowsRealOrders = false`) y sin dependencia de servidor remoto para la lógica principal.

---

## 1. Arquitectura de la aplicación completa

1. **Capa nativa (Android / Kotlin)**
   - `MainActivity.kt`: interfaz móvil en español, ejecución en hilos secundarios para no bloquear la pantalla, selector de pares permitidos (`BTC/USDT`, `ETH/USDT`, `SOL/USDT`), diálogo de confirmación nativa (`AlertDialog`) para reinicios virtuales, selección de texto en todas las tarjetas y botón **«Copiar resultados para revisar»** (incluye dispositivo/ABIs, último análisis multitemporal y diagnóstico completo sin secretos).
   - `TradingWorkScheduler.kt`: programa dos tareas periódicas con WorkManager:
     - **Comprobación ligera (15 min)**: no requiere red; verifica integridad de las 3 bases SQLite y cuadre contable de la cartera PAPER.
     - **Análisis completo (60 min)**: requiere red conectada y batería no baja; consulta velas cerradas públicas y registra el resultado en `security.db`.

2. **Motor local puro (Python 3.11 sin dependencias externas de pip)**
   - `ti_indicators.py`: filtra únicamente velas **cerradas** válidas, detecta huecos de continuidad y frescura, y calcula `SMA20`, `EMA20`, `EMA50`, `RSI14` (Wilder), `MACD (12/26/9)`, `ATR14` y `Bollinger (20, 2.0)` con consenso multi-indicador (`BULLISH`, `BEARISH`, `RANGING`, `UNKNOWN`).
   - `ti_engine.py`: gestiona las 3 bases SQLite, los 6 agentes independientes, el Supervisor *fail-closed*, la consulta pública de solo lectura a Binance Vision, el ciclo transaccional PAPER completo, el bloqueo Holdout, el registro de automatización y el exportador de diagnóstico.

3. **Persistencia aislada en 3 bases SQLite (`PRAGMA foreign_keys = ON`, `journal_mode = DELETE`)**
   - **`paper.db` (v2)**: `paper_accounts`, `paper_ledger`, `paper_intents`, `paper_orders`, `paper_fills`, `paper_positions`. Solo almacena simulación virtual.
   - **`evidence.db` (v2)**: `strategies`, `evaluation_evidence`, `holdout_audit`. Separa evidencias de validación `in_sample`, `out_of_sample` y `holdout`.
   - **`security.db` (v2)**: `audit_events`, `task_runs`, `scheduled_jobs`, `job_executions`. Registra auditoría, tareas periódicas y recuperación ante cierres bruscos (con ventana de gracia de **120 s** para no marcar como interrumpida una tarea que acaba de arrancar).

---

## 2. Cómo funcionan los 6 agentes independientes

Ningún agente puede ejecutar órdenes ni saltarse a otro. Cada uno evalúa una dimensión distinta y entrega `ok` (`true/false`) + un detalle verificable:

1. **Agente `mercado` (Calidad de datos)**
   - Valida que existan velas cerradas reales (descarta la vela abierta actual) en **`4h`, `1h`, `15m` y `5m`**.
   - Comprueba frescura, integridad OHLCV (sin valores inválidos ni imposibles) y ausencia de huecos temporales.
   - Si no hay red o los datos están atrasados/incompletos, marca aviso y **nunca inventa ni reutiliza precios antiguos**.

2. **Agente `tecnico` (Lectura multi-indicador)**
   - Nunca decide por un único indicador. Combina **EMA20 vs EMA50**, **histograma MACD** y **RSI14** (neutro entre 45 y 55).
   - Exige mayoría (`≥ 2` votos en la misma dirección) para declarar `BULLISH` o `BEARISH`; de lo contrario clasifica **`RANGING`** (lateral).

3. **Agente `multitemporal` (Alineación jerárquica)**
   - **`4h` y `1h`** definen el **contexto macro** (muestra `EMA20` / `EMA50` y `RSI14` en pantalla).
   - **`15m` y `5m`** confirman la temporalidad táctica.
   - Resultados posibles: `ALIGNED_BULLISH`, `ALIGNED_BEARISH`, `PARTIAL_BULLISH`, `PARTIAL_BEARISH`, `MIXED` o `UNKNOWN`.

4. **Agente `oportunidades` (Compuerta de estrategias y Holdout)**
   - Solo puede proponer una oportunidad cuando existe una estrategia **versionada, aprobada y respaldada por evidencia** en `evidence.db` (`in_sample` → `out_of_sample` → `holdout`).
   - El **bloqueo Holdout** impide ajustar parámetros usando datos reservados.
   - Mientras no exista una estrategia aprobada, **mantiene todas deshabilitadas**.

5. **Agente `riesgo` (Costes reales simulados y límites)**
   - Compara la volatilidad actual (**`ATR14 %`** sobre el cierre de 15m) frente al **coste ida/vuelta simulado**: por defecto con **descuento BNB (`0.250 %`)** —comisión `0.075 %` + deslizamiento `0.05 %` por lado— o perfil **estándar (`0.300 %`)** —comisión `0.10 %` + deslizamiento `0.05 %` por lado—.
   - Marca **`OK`** solo si `ATR14 % >= 1.5 × coste` (`≥ 0.375 %` con BNB o `≥ 0.450 %` estándar); si no, advierte **`ESTRECHO`** porque los costes comerían el margen.
   - En cada operación PAPER también valida efectivo disponible, par permitido y cantidad exacta en posición.

6. **Agente `supervisor` (Árbitro final *fail-closed*)**
   - Reúne el dictamen de los 5 agentes anteriores.
   - Regla absoluta: ante cualquier fallo, dato atrasado, falta de consenso, coste estrecho o ausencia de estrategia aprobada en Holdout, emite **`WAIT / NOT_AUTHORIZED`**.
   - **Nunca** autoriza órdenes reales (`canExecuteRealOrders = false`).

---

## 3. Ciclo completo de simulación PAPER (contabilidad exacta)

Cada compra o venta simulada ocurre dentro de una transacción atómica `BEGIN IMMEDIATE`:

```text
intención (paper_intents)
  → orden (paper_orders)
  → fill con comisión Binance BNB 0.075% (o estándar 0.10%) y deslizamiento 0.05% (paper_fills)
  → apertura / aumento / reducción / cierre de posición (paper_positions)
  → verificación de ecuación contable antes de COMMIT (si descuadra → ROLLBACK)
```

- **Ecuación contable verificada:**
  `saldo_inicial + depósitos_virtuales - compras_brutas + ventas_brutas - costes_totales == efectivo_disponible`
  (tolerancia máxima `0.0001 USDT`; objetivo exacto `dif 0.0`).
- **PnL realizado neto:**
  Incluye los costes proporcionales de **entrada y salida** (`comisión + deslizamiento` en ambos lados), por lo que al cerrar todas las posiciones:
  `PnL_realizado_total == efectivo_disponible - saldo_inicial - depósitos_virtuales`.

---

## 4. Qué ya funciona hoy en Android vs. siguiente etapa

- **Ya operativo y verificado en dispositivo real (Infinix X6525B):**
  - 3 bases SQLite `v2/2 | OK` con integridad y claves foráneas.
  - Consulta pública real de velas cerradas (`4h`, `1h`, `15m`, `5m`) en `BTC/USDT`, `ETH/USDT` y `SOL/USDT`.
  - Evaluación en vivo de los 6 agentes independientes con Supervisor *fail-closed*.
  - Cartera PAPER completa (crear, comprar, vender parcial/total, reiniciar con confirmación, PnL neto exacto y ecuación cuadrada).
  - WorkManager en segundo plano (15 min / 60 min) con registro persistente y ventana de gracia de 120 s.
  - Exportación de reporte de diagnóstico al portapapeles.

- **Siguientes evoluciones naturales (cuando decidas avanzar):**
  1. **Evaluador walk-forward (`IS / OOS / Holdout`) en Python 3.11 dentro de Android** *(implementado en `versionCode 10006`, ampliado en `10009`)*: suite de 3 estrategias (`EMA 9/21`, `RSI 14`, `Bollinger 20/2.0`) con ranking exclusivo por `OOS` (sin fuga de `Holdout`), esperanza matemática, racha máxima de pérdidas y `Sharpe-like` en `evidence.db`.
  2. **Copia de seguridad local verificada / exportable** con checksums SHA-256 *(implementado en `versionCode 10007`)* (y cifrado si se añade soporte).
  3. **Interfaz visual mejorada en Android** *(implementado en `versionCode 10008`)*: tarjetas plegables, badge de estado y gráfico nativo de velas/EMA20/EMA50 (`CandleChartView`).

---

## 5. Regla obligatoria antes de cada push

Antes de abrir el botón de GitHub para cualquier push, se debe ejecutar y confirmar **en verde**:
1. `npm install --package-lock-only --dry-run --no-audit --no-fund` (resolución limpia de dependencias sin conflictos `ERESOLVE` en GitHub Actions).
2. `npm run lint` (`tsc --noEmit` sin errores).
3. `npm test` (suite F1–F7 completa en verde).
4. `npm run build` (compilación frontend limpia).
5. `python3 -m py_compile` y `python3 -m unittest android/test_ti_engine.py -v` (motor Android Python 3.11 en verde, limpiando `__pycache__`).
6. `python3 android/verify_android_contracts.py` (contratos Kotlin↔Python, `AndroidManifest.xml`, ABIs incluyendo `armeabi-v7a` y ausencia de órdenes reales/secretos).
7. Verificar que `android-scaffold/release-manifest.json` y `docs/ANDROID_RELEASE_GUIDE.md` existan y que no haya `.db`, `.tibak`, `.jks` ni `.keystore` rastreados.

*(Nota: la compilación final del `.apk` y el estado remoto de GitHub Actions no son accesibles directamente desde este entorno; tras el push, el usuario confirma el check verde en GitHub o pega cualquier error de Actions para corregirlo.)*
