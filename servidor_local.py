"""Servidor local para jugar el juego en tu PC, siempre con la última versión.

- Le dice al navegador que no guarde nada en caché (así cada cambio se ve al recargar).
- Si el puerto está ocupado, prueba el siguiente.
- Abre el navegador solo, cuando el servidor ya está listo.

Uso:  doble clic en jugar_local.bat   o   python servidor_local.py [puerto]
"""
import http.server
import os
import sys
import threading
import webbrowser


class SinCache(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store, max-age=0")
        self.send_header("Pragma", "no-cache")
        super().end_headers()

    def log_message(self, *args):   # sin una línea por cada archivo pedido
        pass


def main():
    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    abrir = "--sin-navegador" not in sys.argv
    inicio = int(args[0]) if args else 8765
    servidor = None
    for puerto in range(inicio, inicio + 20):
        try:
            servidor = http.server.ThreadingHTTPServer(("127.0.0.1", puerto), SinCache)
            break
        except OSError:
            continue
    if servidor is None:
        print("No encontré un puerto libre. Cierra otras ventanas del juego e intenta de nuevo.")
        input("Enter para salir...")
        return
    url = f"http://localhost:{puerto}/"
    print("=" * 60)
    print(f"  Karting Ciudad Empresarial corriendo en {url}")
    print("  Deja esta ventana abierta mientras juegas; ciérrala para terminar.")
    print("=" * 60)
    if abrir:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        servidor.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
