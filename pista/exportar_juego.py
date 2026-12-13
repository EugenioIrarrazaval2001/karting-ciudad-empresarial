"""Exporta la pista a los archivos que usa el juego (carpeta ../assets).

Genera:
  assets/pista_juego.json  linea central, muros (contornos), pilas de neumaticos,
                           edificios, arboles, linea de meta, curvas
  assets/sdf.png           campo de distancia con signo (choques contra los muros)
  assets/suelo.jpg         foto satelital usada como textura del suelo

Uso (desde la carpeta pista):  python -I analizar_pista.py   (si cambiaste el trazado)
                               python -I exportar_juego.py
"""
import json, math, os, sys
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage
import contourpy

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
import analizar_pista as A
import trazado_px as T

S = T.SCALE_M_PER_PX
SS = A.SS
OUT = os.path.join(ROOT, "assets")
RES = 0.1            # resolucion del SDF en metros
TIRE_R = 0.29        # radio de un neumatico de kart/auto usado en barreras
TIRE_STEP = 0.56

# Solo interesa la pista: la foto del suelo se recorta al circuito y todo lo que queda
# más allá de los muros de neumáticos se pinta de un color liso.
MARGEN_M = 4.0                       # metros de foto que se conservan fuera del borde de pista
COLOR_FUERA = (92, 88, 82)           # gris oscuro liso fuera de la pista


def main():
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(HERE, "speedpark_pista.json"), encoding="utf-8") as f:
        P = json.load(f)
    cx0, cy0 = P["origen_px"]
    base = Image.open(A.MOSAIC).convert("RGB")
    W, H = base.size

    def px2m(x, y):
        return ((x - cx0) * S, -(y - cy0) * S)

    # ---------------- mascara + SDF ----------------
    mask = A.mask_build(W, H)
    lab, n = ndimage.label(mask)
    sizes = ndimage.sum(np.ones_like(lab), lab, range(1, n + 1))
    mask = lab == 1 + int(np.argmax(sizes))
    d_in = ndimage.distance_transform_edt(mask).astype(np.float32)
    d_out = ndimage.distance_transform_edt(~mask).astype(np.float32)
    sdf_ss = (d_in - d_out) * (S / SS)          # metros, + dentro de la pista
    del d_in, d_out

    x0, x1 = px2m(0, 0)[0], px2m(W, 0)[0]
    y_top, y_bot = px2m(0, 0)[1], px2m(0, H)[1]
    gw = int(round((x1 - x0) / RES))
    gh = int(round((y_top - y_bot) / RES))
    gx = x0 + (np.arange(gw) + 0.5) * RES
    gy = y_top - (np.arange(gh) + 0.5) * RES
    GX, GY = np.meshgrid(gx, gy)
    # metros -> pixel supermuestreado
    PX = (GX / S + cx0) * SS - 0.5
    PY = (-GY / S + cy0) * SS - 0.5
    sdf = ndimage.map_coordinates(sdf_ss, [PY, PX], order=1, mode="nearest").astype(np.float32)
    del sdf_ss
    enc = np.clip(np.round(128 + sdf * 10), 0, 255).astype(np.uint8)
    Image.fromarray(enc, "L").save(os.path.join(OUT, "sdf.png"), optimize=True)
    print(f"SDF {gw}x{gh} @ {RES} m  ->  sdf.png")

    def sdf_at(x, y):
        c = (x - x0) / RES - 0.5
        r = (y_top - y) / RES - 0.5
        return float(ndimage.map_coordinates(sdf, [[r], [c]], order=1, mode="nearest")[0])

    def grad_at(x, y, h=0.1):
        gxv = (sdf_at(x + h, y) - sdf_at(x - h, y)) / (2 * h)
        gyv = (sdf_at(x, y + h) - sdf_at(x, y - h)) / (2 * h)
        nn = math.hypot(gxv, gyv) or 1.0
        return gxv / nn, gyv / nn

    # ---------------- contornos de los muros ----------------
    cg = contourpy.contour_generator(x=gx, y=gy, z=sdf, line_type="Separate")
    lines = cg.lines(0.0)
    contornos = []
    for ln in lines:
        ln = np.asarray(ln)
        if len(ln) < 20:
            continue
        L = np.sum(np.hypot(*np.diff(ln, axis=0).T))
        if L < 5:
            continue
        # remuestrear cada 0.25 m
        seg = np.hypot(*np.diff(ln, axis=0).T)
        s = np.concatenate([[0], np.cumsum(seg)])
        ss = np.arange(0, s[-1], 0.25)
        xs = np.interp(ss, s, ln[:, 0])
        ys = np.interp(ss, s, ln[:, 1])
        contornos.append(np.c_[xs, ys])
    print("contornos de muro:", len(contornos), [round(float(np.sum(np.hypot(*np.diff(c, axis=0).T))), 1) for c in contornos])

    # ---------------- pilas de neumaticos ----------------
    placed = []
    cell = {}

    def free(x, y, rmin):
        k = (int(x // 1), int(y // 1))
        for i in range(k[0] - 1, k[0] + 2):
            for j in range(k[1] - 1, k[1] + 2):
                for (px_, py_) in cell.get((i, j), ()):
                    if (px_ - x) ** 2 + (py_ - y) ** 2 < rmin * rmin:
                        return False
        return True

    def add(x, y):
        cell.setdefault((int(x // 1), int(y // 1)), []).append((x, y))

    rng = np.random.default_rng(7)
    neumaticos = []
    for fila in range(3):
        off = TIRE_R + fila * (2 * TIRE_R - 0.04)
        for c in contornos:
            seg = np.hypot(*np.diff(c, axis=0).T)
            s = np.concatenate([[0], np.cumsum(seg)])
            k_count = 0
            for sv in np.arange(0, s[-1], TIRE_STEP):
                x = float(np.interp(sv, s, c[:, 0]))
                y = float(np.interp(sv, s, c[:, 1]))
                g = grad_at(x, y)
                tx, ty = x - g[0] * off, y - g[1] * off
                if sdf_at(tx, ty) > -off + 0.12:      # muy cerca de otra parte de la pista
                    continue
                if not free(tx, ty, 2 * TIRE_R - 0.06):
                    continue
                add(tx, ty)
                k_count += 1
                if fila == 0:
                    color = 1 + (k_count // 2) % 2        # 1 amarillo, 2 azul (pintados)
                    alto = 3
                else:
                    color = 0                              # negro
                    alto = int(rng.integers(2, 5)) if fila == 1 else int(rng.integers(1, 4))
                neumaticos.append([round(tx, 2), round(ty, 2), color, alto])
    print("pilas de neumaticos:", len(neumaticos))

    # ---------------- suelo (textura): solo la pista ----------------
    # recorte al rectángulo del circuito + margen
    todos = np.vstack(contornos)
    mx0, my0 = todos[:, 0].min() - MARGEN_M, todos[:, 1].min() - MARGEN_M
    mx1, my1 = todos[:, 0].max() + MARGEN_M, todos[:, 1].max() + MARGEN_M
    px0 = max(0, int(np.floor(mx0 / S + cx0))); px1 = min(W, int(np.ceil(mx1 / S + cx0)))
    py0 = max(0, int(np.floor(-my1 / S + cy0))); py1 = min(H, int(np.ceil(-my0 / S + cy0)))
    arr = np.asarray(base).astype(np.float32)[py0:py1, px0:px1]
    # distancia al borde de pista de cada pixel; más allá de los muros -> color liso
    XX, YY = np.meshgrid(np.arange(px0, px1) + 0.5, np.arange(py0, py1) + 0.5)
    MX, MY = (XX - cx0) * S, -(YY - cy0) * S
    dpx = ndimage.map_coordinates(sdf, [(y_top - MY) / RES - 0.5, (MX - x0) / RES - 0.5], order=1, mode="nearest")
    w = np.clip((dpx + MARGEN_M) / 1.0, 0, 1)[..., None]
    arr = arr * w + np.array(COLOR_FUERA, np.float32) * (1 - w)
    Image.fromarray(arr.clip(0, 255).astype(np.uint8)).save(os.path.join(OUT, "suelo.jpg"), quality=85, optimize=True)
    sx0, sy_top = px2m(px0, py0)
    sx1, sy_bot = px2m(px1, py1)
    print(f"suelo recortado: {px1 - px0}x{py1 - py0} px ({sx1 - sx0:.0f} x {sy_top - sy_bot:.0f} m)")

    cl = P["linea_central"]
    data = {
        "version": 1,
        "descripcion": "Circuito de adultos de Speed Park Karting (Huechuraba). Metros, x=este, y=norte, origen en la meta.",
        "largo": P["largo_linea_central_m"],
        "centro": [[p["x"], p["y"], p["v_kmh"], p["ancho_izq"], p["ancho_der"]] for p in cl],
        "curvas": [{"n": c["n"], "s": c["s_desde_meta_m"], "angulo": c["angulo_deg"],
                    "sentido": c["sentido"], "radio": c["radio_min_m"],
                    "apex": [round(v, 2) for v in px2m(*c["apex_px"])]} for c in P["curvas"]],
        "contornos": [[[round(float(x), 2), round(float(y), 2)] for x, y in c[::2]] for c in contornos],
        "neumaticos": neumaticos,
        "sdf": {"archivo": "sdf.png", "ancho": gw, "alto": gh, "res": RES,
                "x0": round(x0, 4), "y_arriba": round(y_top, 4), "codif": "d_m = (v - 128) / 10"},
        "suelo": {"archivo": "suelo.jpg", "x0": round(sx0, 4), "y_arriba": round(sy_top, 4),
                  "ancho": round(sx1 - sx0, 4), "alto": round(sy_top - sy_bot, 4),
                  "color_fuera": "#%02x%02x%02x" % COLOR_FUERA},
        "meta": [[round(v, 2) for v in px2m(645, 700)], [round(v, 2) for v in px2m(620, 768)]],
        # marcas blancas de la grilla (14 puestos, en orden de largada)
        "grilla": [[round(v, 2) for v in px2m(x, y)] for x, y in T.GRILLA_PX],
    }
    with open(os.path.join(OUT, "pista_juego.json"), "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    print("pista_juego.json listo")

    # imagen de control
    dbg = base.copy()
    d = ImageDraw.Draw(dbg)
    for x, y, col, h in neumaticos:
        X, Y = x / S + cx0, -y / S + cy0
        fillc = [(30, 30, 30), (255, 220, 0), (0, 80, 255)][col]
        d.ellipse((X - 2.5, Y - 2.5, X + 2.5, Y + 2.5), fill=fillc)
    d.rectangle((px0, py0, px1, py1), outline=(255, 0, 255), width=3)
    for k, (x, y) in enumerate(T.GRILLA_PX, 1):
        d.ellipse((x - 5, y - 5, x + 5, y + 5), outline=(255, 0, 0), width=2)
        d.text((x + 6, y - 6), str(k), fill=(255, 0, 0))
    dbg.save(os.path.join(ROOT, "referencias", "control_exportacion.png"))


if __name__ == "__main__":
    main()
