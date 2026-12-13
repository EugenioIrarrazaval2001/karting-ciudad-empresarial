"""Cambia la versión del juego en todos los lugares a la vez.

Uso:  python actualizar_version.py 1.9.1

Actualiza:
  - js/config.js   (VERSION que muestra el juego)
  - version.json   (lo que el juego consulta para saber si hay una versión más nueva)
  - index.html     (mapa de módulos: cada archivo .js se pide con ?v=VERSION, así el navegador
                    nunca mezcla archivos de versiones distintas)
"""
import json, os, re, sys

RAIZ = os.path.dirname(os.path.abspath(__file__))


def main():
    if len(sys.argv) != 2 or not re.fullmatch(r"\d+\.\d+\.\d+", sys.argv[1]):
        print("Uso: python actualizar_version.py 1.9.1")
        sys.exit(1)
    v = sys.argv[1]

    ruta = os.path.join(RAIZ, "js", "config.js")
    txt = open(ruta, encoding="utf-8").read()
    txt = re.sub(r"VERSION: '[^']*'", f"VERSION: '{v}'", txt)
    open(ruta, "w", encoding="utf-8", newline="\n").write(txt)

    with open(os.path.join(RAIZ, "version.json"), "w", encoding="utf-8", newline="\n") as f:
        json.dump({"version": v}, f)
        f.write("\n")

    modulos = sorted(n for n in os.listdir(os.path.join(RAIZ, "js")) if n.endswith(".js"))
    entradas = [
        '        "three": "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js"',
        '        "three/addons/": "https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/"',
    ] + [f'        "./js/{m}": "./js/{m}?v={v}"' for m in modulos]
    mapa = '<script type="importmap">\n    { "imports": {\n' + ",\n".join(entradas) + "\n    } }\n  </script>"
    ruta = os.path.join(RAIZ, "index.html")
    txt = open(ruta, encoding="utf-8").read()
    txt = re.sub(r'<script type="importmap">.*?</script>', lambda _: mapa, txt, count=1, flags=re.S)
    txt = re.sub(r'js/main\.js\?v=[^"]*', f"js/main.js?v={v}", txt)
    open(ruta, "w", encoding="utf-8", newline="\n").write(txt)
    print(f"Versión {v} aplicada a config.js, version.json e index.html ({len(modulos)} módulos)")


if __name__ == "__main__":
    main()
