"""
Verificador estático de contratos Android (Kotlin ↔ Python 3.11 ↔ Manifest ↔ Gradle).
Minimiza errores antes de compilar el APK en GitHub Actions:
1. Comprueba que cada callAttr("funcion", ...) en Kotlin exista en ti_engine.py.
2. Valida sintaxis XML, allowBackup="false" y permisos mínimos en AndroidManifest.xml.
3. Confirma soporte armeabi-v7a (Infinix 32 bits), applicationId estable y minSdk 26.
4. Bloquea URLs de órdenes reales o patrones de claves privadas dentro de android/app/src/.
"""

from __future__ import annotations

import ast
import os
import re
import sys
import xml.etree.ElementTree as ET

ROOT = os.path.dirname(os.path.abspath(__file__))
SRC_DIR = os.path.join(ROOT, "app", "src", "main")
TI_ENGINE_PATH = os.path.join(SRC_DIR, "python", "ti_engine.py")
KOTLIN_DIR = os.path.join(SRC_DIR, "java", "com", "tradinginteligente", "paper")
MANIFEST_PATH = os.path.join(SRC_DIR, "AndroidManifest.xml")
GRADLE_PATH = os.path.join(ROOT, "app", "build.gradle.kts")

ALLOWED_PERMISSIONS = {
    "android.permission.INTERNET",
    "android.permission.ACCESS_NETWORK_STATE",
}

FORBIDDEN_PATTERNS = [
    r"api\.binance\.com/api/v3/order",
    r"fapi\.binance\.com",
    r"X-MBX-APIKEY",
    r"BINANCE_API_SECRET",
    r"PRIVATE_KEY\s*=",
]


def _count_top_level_args(args_str: str) -> int:
    s = args_str.strip()
    if not s:
        return 0
    depth = 0
    in_str = False
    escape = False
    count = 1
    for ch in s:
        if escape:
            escape = False
            continue
        if ch == "\\":
            escape = True
            continue
        if ch == '"':
            in_str = not in_str
            continue
        if in_str:
            continue
        if ch in "([{" :
            depth += 1
        elif ch in ")]}":
            depth -= 1
        elif ch == "," and depth == 0:
            count += 1
    return count


def check_kotlin_python_contracts() -> list[str]:
    errors: list[str] = []
    with open(TI_ENGINE_PATH, "r", encoding="utf-8") as f:
        tree = ast.parse(f.read(), filename=TI_ENGINE_PATH)

    py_funcs: dict[str, tuple[int, int]] = {}
    for node in tree.body:
        if isinstance(node, ast.FunctionDef):
            total = len(node.args.args)
            defaults = len(node.args.defaults)
            py_funcs[node.name] = (total - defaults, total)

    marker = 'callAttr("'
    checked = 0
    for name in sorted(os.listdir(KOTLIN_DIR)):
        if not name.endswith(".kt"):
            continue
        path = os.path.join(KOTLIN_DIR, name)
        with open(path, "r", encoding="utf-8") as f:
            content = f.read()
        pos = 0
        while True:
            idx = content.find(marker, pos)
            if idx == -1:
                break
            fn_start = idx + len(marker)
            fn_end = content.find('"', fn_start)
            if fn_end == -1:
                errors.append(f"{name}: callAttr sin comilla de cierre.")
                break
            fn = content[fn_start:fn_end]
            open_paren = content.find("(", idx)
            depth = 0
            close_paren = -1
            for i in range(open_paren, len(content)):
                if content[i] == "(":
                    depth += 1
                elif content[i] == ")":
                    depth -= 1
                    if depth == 0:
                        close_paren = i
                        break
            if close_paren == -1:
                errors.append(f"{name}: paréntesis sin cerrar en callAttr({fn}).")
                break
            after_name = content[fn_end + 1 : close_paren].strip()
            arg_text = after_name[1:].strip() if after_name.startswith(",") else after_name
            arg_count = _count_top_level_args(arg_text)
            checked += 1
            pos = close_paren + 1
            if fn not in py_funcs:
                errors.append(f"{name}: llama a ti_engine.{fn} que no existe.")
                continue
            min_a, max_a = py_funcs[fn]
            if not (min_a <= arg_count <= max_a):
                errors.append(
                    f"{name}: ti_engine.{fn} recibe {arg_count} args, pero acepta entre {min_a} y {max_a}."
                )

    if checked == 0:
        errors.append("No se encontraron llamadas callAttr() en Kotlin.")
    return errors


def check_manifest() -> list[str]:
    errors: list[str] = []
    try:
        tree = ET.parse(MANIFEST_PATH)
    except Exception as exc:
        return [f"AndroidManifest.xml inválido: {exc}"]

    root = tree.getroot()
    ns = "{http://schemas.android.com/apk/res/android}"
    for perm in root.findall("uses-permission"):
        pname = perm.attrib.get(f"{ns}name", "")
        if pname not in ALLOWED_PERMISSIONS:
            errors.append(f"Permiso no autorizado en AndroidManifest.xml: {pname}")

    app = root.find("application")
    if app is None:
        errors.append("Falta etiqueta <application> en AndroidManifest.xml.")
    elif app.attrib.get(f"{ns}allowBackup") != "false":
        errors.append('AndroidManifest.xml debe mantener android:allowBackup="false".')
    return errors


def check_gradle() -> list[str]:
    errors: list[str] = []
    with open(GRADLE_PATH, "r", encoding="utf-8") as f:
        text = f.read()

    if 'applicationId = "com.tradinginteligente.paper"' not in text:
        errors.append("applicationId debe ser com.tradinginteligente.paper.")
    if '"armeabi-v7a"' not in text:
        errors.append("Falta soporte ABI armeabi-v7a (necesario para dispositivos de 32 bits).")
    if '"arm64-v8a"' not in text:
        errors.append("Falta soporte ABI arm64-v8a.")
    if "minSdk = 26" not in text:
        errors.append("minSdk debe mantenerse en 26.")
    if 'version = "3.11"' not in text:
        errors.append("Chaquopy Python debe mantenerse en 3.11.")

    m_gradle = re.search(r"versionCode\s*=\s*(\d+)", text)
    if not m_gradle or int(m_gradle.group(1)) <= 0:
        errors.append("versionCode inválido en android/app/build.gradle.kts.")
    else:
        arch_doc = os.path.join(os.path.dirname(ROOT), "docs", "ARQUITECTURA_AGENTES_Y_APP.md")
        if os.path.exists(arch_doc):
            with open(arch_doc, "r", encoding="utf-8") as df:
                doc_text = df.read(600)
            m_doc = re.search(r"versionCode\s+(\d+)", doc_text)
            if not m_doc or m_doc.group(1) != m_gradle.group(1):
                errors.append(
                    f"versionCode desincronizado entre build.gradle.kts ({m_gradle.group(1)}) y docs/ARQUITECTURA_AGENTES_Y_APP.md."
                )
    return errors


def check_forbidden_patterns() -> list[str]:
    errors: list[str] = []
    for dirpath, _, filenames in os.walk(SRC_DIR):
        for fname in filenames:
            if not fname.endswith((".py", ".kt", ".xml")):
                continue
            fpath = os.path.join(dirpath, fname)
            with open(fpath, "r", encoding="utf-8", errors="ignore") as f:
                content = f.read()
            for pat in FORBIDDEN_PATTERNS:
                if re.search(pat, content):
                    errors.append(f"Patrón prohibido '{pat}' detectado en {os.path.relpath(fpath, ROOT)}")
    return errors


def check_fee_parity() -> list[str]:
    errors: list[str] = []
    ts_path = os.path.join(os.path.dirname(ROOT), "src", "domain", "paperLedger.ts")
    if not os.path.exists(ts_path):
        return errors
    with open(TI_ENGINE_PATH, "r", encoding="utf-8") as f:
        py_text = f.read()
    with open(ts_path, "r", encoding="utf-8") as f:
        ts_text = f.read()

    pairs = [
        ("COMMISSION_RATE_BNB", "PAPER_DEFAULT_COMMISSION_PCT"),
        ("COMMISSION_RATE_STANDARD", "PAPER_STANDARD_COMMISSION_PCT"),
        ("SLIPPAGE_RATE", "PAPER_DEFAULT_SLIPPAGE_PCT"),
    ]
    for py_name, ts_name in pairs:
        m_py = re.search(rf"^{py_name}\s*=\s*([0-9.]+)", py_text, re.MULTILINE)
        m_ts = re.search(rf"export\s+const\s+{ts_name}\s*=\s*([0-9.]+)", ts_text)
        if not m_py or not m_ts:
            errors.append(f"No se pudo verificar paridad de tarifa {py_name} ↔ {ts_name}.")
        elif float(m_py.group(1)) != float(m_ts.group(1)):
            errors.append(
                f"Desfase de tarifa {py_name} ({m_py.group(1)}) != {ts_name} ({m_ts.group(1)})."
            )
    return errors


def main() -> int:
    all_errors = (
        check_kotlin_python_contracts()
        + check_manifest()
        + check_gradle()
        + check_forbidden_patterns()
        + check_fee_parity()
    )
    if all_errors:
        print("CONTRACT_CHECK_FAILED:")
        for e in all_errors:
            print(f" - {e}")
        return 1
    print("ANDROID_CONTRACTS_OK: Kotlin↔Python, paridad tarifas Web/TS, Manifest, Gradle (armeabi-v7a) y seguridad verificados.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
