"""Construye la mascara de la pista, verifica que sea un circuito cerrado,
calcula linea central, anchos, radios de curva y perfil de velocidad,
y dibuja los bordes sobre la foto satelital.

Uso:  python analizar_pista.py
"""
import json, math, os, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy import ndimage
from scipy.interpolate import splprep, splev

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
import trazado_px as T

SS = 4                      # supermuestreo de la mascara
S = T.SCALE_M_PER_PX
MOSAIC = os.path.join(ROOT, "referencias", "speedpark_mosaico_0113mpx.png")
OUT_DIR = os.path.join(ROOT, "referencias")

# ---------------- kart (valores tipicos de kart de arriendo 270cc) ----------
KART = {
    "v_max_kmh": 60.0,         # velocidad punta
    "a_lat_g": 1.1,            # agarre lateral maximo (neumatico duro, asfalto)
    "a_acel_g": 0.30,          # aceleracion longitudinal a baja velocidad
    "a_fren_g": 0.80,          # frenada maxima
}
G = 9.81


def mask_build(W, H):
    m = Image.new("L", (W * SS, H * SS), 0)
    d = ImageDraw.Draw(m)
    sc = lambda pts: [(x * SS, y * SS) for x, y in pts]
    d.polygon(sc(T.PERIMETRO), fill=255)
    d.polygon(sc(T.GANCHO), fill=0)

    def thick(pts, hw, bulb):
        d.line(sc(pts), fill=0, width=int(2 * hw * SS), joint="curve")
        for x, y in (pts[0], pts[-1]):
            r = hw * SS
            d.ellipse((x * SS - r, y * SS - r, x * SS + r, y * SS + r), fill=0)
        if bulb:
            x, y = pts[-1]
            r = bulb * SS
            d.ellipse((x * SS - r, y * SS - r, x * SS + r, y * SS + r), fill=0)

    for _, pts, hw, bulb in T.PENINSULAS:
        thick(pts, hw, bulb)
    for _, pts, hw, bulb in T.ISLA_LINEAS:
        thick(pts, hw, bulb)
    thick(T.ESPINA_BANDA[0], T.ESPINA_BANDA[1], 0)
    return np.asarray(m) > 127


def topology(mask):
    lab_track, n_track = ndimage.label(mask)
    lab_wall, n_wall = ndimage.label(~mask)
    return n_track, n_wall, lab_track, lab_wall


def resample_closed(pts, step_px, rms_px=0.3):
    p = np.asarray(pts, float)
    tck, u = splprep([p[:, 0], p[:, 1]], s=len(p) * rms_px ** 2, per=True)
    # longitud aproximada
    uu = np.linspace(0, 1, 4000)
    x, y = splev(uu, tck)
    L = np.sum(np.hypot(np.diff(x), np.diff(y)))
    n = int(L / step_px)
    uu = np.linspace(0, 1, n, endpoint=False)
    x, y = splev(uu, tck)
    return np.c_[x, y]


def snap_to_medial(P, dist, mask, iters=4):
    """Centra la linea entre ambos bordes en los tramos de carril (no en las horquillas abiertas).
    El desplazamiento se limita y se suaviza a lo largo de la pista para no crear zigzags."""
    lim = 1.0 / S                       # max 1 m por iteracion
    win = int(round(5.0 / 0.5))         # suavizado ~5 m
    for _ in range(iters):
        T_ = np.roll(P, -1, 0) - np.roll(P, 1, 0)
        T_ /= np.linalg.norm(T_, axis=1)[:, None]
        N = np.c_[-T_[:, 1], T_[:, 0]]
        off = np.zeros(len(P))
        wgt = np.zeros(len(P))
        Rloc = 1 / np.maximum(np.abs(curvature(P)) / S, 1e-6)
        Rloc = ndimage.minimum_filter1d(Rloc, int(6.0 / 0.5), mode="wrap")
        for i in range(len(P)):
            if Rloc[i] < 10.0:          # en horquillas no se centra
                continue
            l, r = cast(P[i], N[i], mask), cast(P[i], -N[i], mask)
            if l + r < 13.0 / S:        # solo carriles de < 13 m de ancho
                off[i] = np.clip((l - r) / 2.0, -lim, lim)
                wgt[i] = 1.0
        off = ndimage.uniform_filter1d(off * wgt, win, mode="wrap") / \
            np.maximum(ndimage.uniform_filter1d(wgt, win, mode="wrap"), 1e-6) * \
            np.minimum(1.0, ndimage.uniform_filter1d(wgt, win, mode="wrap") * 2)
        P = P + N * off[:, None]
        P = resample_closed(P, 0.5 / S)
    return P


def cast(p, n, mask, max_px=200):
    H, W = mask.shape
    for k in np.arange(0, max_px, 0.25):
        x, y = (p + n * k) * SS
        xi, yi = int(x), int(y)
        if xi < 0 or yi < 0 or xi >= W or yi >= H or not mask[yi, xi]:
            return k
    return max_px


def curvature(P):
    p = np.vstack([P[-2:], P, P[:2]])
    d1 = (p[2:] - p[:-2]) / 2
    d2 = p[2:] - 2 * p[1:-1] + p[:-2]
    d1, d2 = d1[1:-1], d2[1:-1]
    num = d1[:, 0] * d2[:, 1] - d1[:, 1] * d2[:, 0]
    den = (d1[:, 0] ** 2 + d1[:, 1] ** 2) ** 1.5
    k = num / np.maximum(den, 1e-9)
    # suavizar curvatura (ventana ~2 m)
    w = max(3, int(3.0 / (np.mean(np.linalg.norm(np.diff(P, axis=0), axis=1)) * S)))
    k = ndimage.uniform_filter1d(k, w, mode="wrap")
    return k  # 1/px, signo: + giro a la derecha en imagen (y hacia abajo)


def speed_profile(ds_m, kappa_m):
    vmax = KART["v_max_kmh"] / 3.6
    v_lim = np.minimum(vmax, np.sqrt(KART["a_lat_g"] * G / np.maximum(np.abs(kappa_m), 1e-6)))
    n = len(v_lim)
    v = v_lim.copy()
    for _ in range(3):  # pasadas circulares
        for i in range(2 * n):
            a, b = i % n, (i + 1) % n
            acc = KART["a_acel_g"] * G * max(0.15, 1 - v[a] / vmax)
            v[b] = min(v[b], math.sqrt(v[a] ** 2 + 2 * acc * ds_m[a]))
        for i in range(2 * n, 0, -1):
            a, b = i % n, (i - 1) % n
            v[b] = min(v[b], math.sqrt(v[a] ** 2 + 2 * KART["a_fren_g"] * G * ds_m[b]))
    t = np.sum(ds_m / np.maximum((v + np.roll(v, -1)) / 2, 0.1))
    return v_lim, v, t


def px_to_geo(x, y):
    lat0, lon0 = T.GEO_REF["lat"], T.GEO_REF["lon"]
    px0, py0 = T.GEO_REF["px"]
    m_lat = 110911.3
    m_lon = 93046.2
    dx_m = (x - px0) * S
    dy_m = (y - py0) * S
    return lat0 - dy_m / m_lat, lon0 + dx_m / m_lon


def main():
    base = Image.open(MOSAIC).convert("RGB")
    W, H = base.size
    mask = mask_build(W, H)
    n_track, n_wall, lab_t, lab_w = topology(mask)
    print(f"Componentes de pista: {n_track}   componentes no-pista: {n_wall}")
    sizes = ndimage.sum(np.ones_like(lab_t), lab_t, range(1, n_track + 1))
    print("tamanos pista (m2):", [round(s / SS / SS * S * S, 1) for s in sizes])
    # la pista principal es la componente mas grande
    main_lab = 1 + int(np.argmax(sizes))
    mask = lab_t == main_lab
    lab_w, n_wall = ndimage.label(~mask)
    print("Regiones no-pista tras quedarse con la principal:", n_wall,
          "(2 = circuito cerrado: exterior + isla)")

    # ------- linea central -------
    P = resample_closed(T.GUIA_CENTRAL, 0.5 / S, rms_px=1.2)
    # comprobar que la guia queda dentro de la pista
    inside = [mask[int(y * SS), int(x * SS)] for x, y in P]
    print("puntos guia fuera de pista:", int(len(inside) - sum(inside)),
          f"  largo guia: {np.sum(np.linalg.norm(np.roll(P, -1, 0) - P, axis=1)) * S:.1f} m")
    P = snap_to_medial(P, None, mask)
    ds = np.linalg.norm(np.roll(P, -1, 0) - P, axis=1) * S
    L = ds.sum()
    k = curvature(P) / S
    Tn = np.roll(P, -1, 0) - np.roll(P, 1, 0)
    Tn /= np.linalg.norm(Tn, axis=1)[:, None]
    Nn = np.c_[-Tn[:, 1], Tn[:, 0]]
    wl = np.array([cast(P[i], Nn[i], mask) for i in range(len(P))]) * S
    wr = np.array([cast(P[i], -Nn[i], mask) for i in range(len(P))]) * S
    width = wl + wr
    v_lim, v, t_lap = speed_profile(ds, k)
    print(f"Largo linea central: {L:.1f} m   ancho medio {width.mean():.1f} m "
          f"(min {width.min():.1f}, max {width.max():.1f})")
    print(f"Vuelta estimada: {t_lap:.1f} s  v media {L / t_lap * 3.6:.1f} km/h  "
          f"v max {v.max() * 3.6:.1f} km/h  v min {v.min() * 3.6:.1f} km/h")

    # ------- curvas -------
    s_cum = np.concatenate([[0], np.cumsum(ds)[:-1]])
    R = 1 / np.maximum(np.abs(k), 1e-6)
    in_curve = R < 25.0
    curves = []
    n = len(P)
    # rotar para empezar en un tramo recto
    start = int(np.argmax(R))
    idx = [(start + i) % n for i in range(n)]
    cur = None
    for i in idx:
        if in_curve[i] and cur is None:
            cur = [i]
        elif in_curve[i]:
            cur.append(i)
        elif cur is not None:
            curves.append(cur)
            cur = None
    if cur:
        curves.append(cur)
    # unir curvas del mismo sentido separadas por menos de 4 m de recta
    merged = []
    for c in curves:
        if merged:
            prev = merged[-1]
            gap = (c[0] - prev[-1]) % n
            same = np.sign(np.mean(k[prev])) == np.sign(np.mean(k[c]))
            if same and gap * (L / n) < 4.0:
                merged[-1] = prev + [(prev[-1] + j) % n for j in range(1, gap)] + c
                continue
        merged.append(c)
    curves = merged
    heading = np.degrees(np.unwrap(np.arctan2(Tn[:, 1], Tn[:, 0])))
    curve_info = []
    for c in curves:
        if len(c) < 3:
            continue
        ang = 0.0
        for a, b in zip(c[:-1], c[1:]):
            dh = (heading[b] - heading[a] + 180) % 360 - 180
            ang += dh
        i_apex = c[int(np.argmin(R[c]))]
        if abs(ang) < 30:
            continue
        curve_info.append({
            "apex_idx": int(i_apex),
            "s_m": round(float(s_cum[c[0]]), 1),
            "largo_m": round(float(ds[c].sum()), 1),
            "angulo_deg": round(float(ang), 0),
            "sentido": "derecha" if ang > 0 else "izquierda",
            "radio_min_m": round(float(R[i_apex]), 1),
            "v_apex_kmh": round(float(v[i_apex] * 3.6), 1),
            "ancho_m": round(float(width[i_apex]), 1),
            "apex_px": [round(float(P[i_apex][0]), 1), round(float(P[i_apex][1]), 1)],
        })
    curve_info.sort(key=lambda c: c["s_m"])
    # numerar en el orden de la vuelta desde la linea de meta
    s0 = s_cum[int(np.argmin(np.hypot(P[:, 0] - 640, P[:, 1] - 732)))]
    for c in curve_info:
        c["s_desde_meta_m"] = round(float((c["s_m"] - s0) % L), 1)
    curve_info.sort(key=lambda c: c["s_desde_meta_m"])
    for i, c in enumerate(curve_info, 1):
        c["n"] = i
        print(f"C{i:2d}: {c['sentido']:9s} {c['angulo_deg']:+5.0f} deg  R={c['radio_min_m']:5.1f} m  "
              f"v={c['v_apex_kmh']:4.1f} km/h  ancho={c['ancho_m']:4.1f} m  @ {c['s_desde_meta_m']:5.1f} m")

    # ------- exportar datos -------
    i0 = int(np.argmin(np.hypot(P[:, 0] - 640, P[:, 1] - 732)))
    order = [(i0 + i) % n for i in range(n)]
    cx0, cy0 = P[i0]
    def to_m(x, y):
        return round(float((x - cx0) * S), 2), round(float(-(y - cy0) * S), 2)  # x este, y norte
    data = {
        "descripcion": "Speed Park Karting (Huechuraba, Chile) - circuito de adultos. Coordenadas en metros, "
                       "origen en la linea de meta, x = este, y = norte. Sentido de marcha: recta principal hacia el oeste.",
        "fuente": "Google Earth, imagen 03/09/2022, mosaico 0.1128 m/px",
        "escala_m_por_px": S,
        "origen_px": [round(float(cx0), 3), round(float(cy0), 3)],
        "largo_linea_central_m": round(float(L), 1),
        "ancho_medio_m": round(float(width.mean()), 2),
        "kart_supuesto": KART,
        "vuelta_estimada_s": round(float(t_lap), 1),
        "linea_central": [
            {"s": round(float((s_cum[i] - s_cum[i0]) % L), 2),
             "x": to_m(*P[i])[0], "y": to_m(*P[i])[1],
             "ancho_izq": round(float(wl[i]), 2), "ancho_der": round(float(wr[i]), 2),
             "radio": round(float(min(R[i], 999)), 1),
             "v_kmh": round(float(v[i] * 3.6), 1)}
            for i in order],
        "curvas": curve_info,
        "perimetro_m": [to_m(x, y) for x, y in T.PERIMETRO],
        "geo_linea_meta": px_to_geo(cx0, cy0),
    }
    with open(os.path.join(HERE, "speedpark_pista.json"), "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)

    # ------- imagen de verificacion -------
    draw_overlay(base, mask, P, v, curve_info, L, width, t_lap)


def edges_of(mask):
    er = ndimage.binary_erosion(mask)
    return mask & ~er


def draw_overlay(base, mask, P, v, curves, L, width, t_lap):
    Z = 2  # salida al doble de resolucion
    W, H = base.size
    img = base.resize((W * Z, H * Z), Image.LANCZOS)
    # borde: mascara reducida a Z
    m = Image.fromarray((mask * 255).astype(np.uint8)).resize((W * Z, H * Z), Image.BILINEAR)
    mz = np.asarray(m) > 127
    e = mz & ~ndimage.binary_erosion(mz, iterations=2)
    arr = np.asarray(img).copy()
    # tinte suave de la zona transitable
    tint = np.array([0, 180, 255], float)
    arr[mz] = (arr[mz] * 0.78 + tint * 0.22).astype(np.uint8)
    arr[e] = (255, 40, 40)
    img = Image.fromarray(arr)
    d = ImageDraw.Draw(img)
    try:
        f = ImageFont.truetype("arialbd.ttf", 22)
        fs = ImageFont.truetype("arial.ttf", 18)
    except OSError:
        f = fs = ImageFont.load_default()
    # linea central coloreada por velocidad
    vmax = v.max()
    for i in range(len(P)):
        a, b = P[i] * Z, P[(i + 1) % len(P)] * Z
        t = v[i] / vmax
        col = (int(255 * (1 - t)), int(255 * t), 60)
        d.line([tuple(a), tuple(b)], fill=col, width=4)
    # flechas de sentido cada ~25 m
    step = int(25 / (L / len(P)))
    for i in range(0, len(P), step):
        a, b = P[i] * Z, P[(i + 4) % len(P)] * Z
        ang = math.atan2(b[1] - a[1], b[0] - a[0])
        tip = b
        l = 16
        p1 = (tip[0] - l * math.cos(ang - 0.5), tip[1] - l * math.sin(ang - 0.5))
        p2 = (tip[0] - l * math.cos(ang + 0.5), tip[1] - l * math.sin(ang + 0.5))
        d.polygon([tuple(tip), p1, p2], fill=(255, 255, 255))
    # meta
    d.line([(645 * Z, 700 * Z), (620 * Z, 768 * Z)], fill=(255, 255, 255), width=6)
    d.text((585 * Z, 770 * Z), "META", font=f, fill=(255, 255, 255), stroke_width=3, stroke_fill=(0, 0, 0))
    # numeros de curva
    for c in curves:
        x, y = c["apex_px"]
        txt = f"C{c['n']}"
        d.ellipse((x * Z - 17, y * Z - 17, x * Z + 17, y * Z + 17), fill=(0, 0, 0), outline=(255, 220, 0), width=3)
        tw = d.textlength(txt, font=fs)
        d.text((x * Z - tw / 2, y * Z - 11), txt, font=fs, fill=(255, 220, 0))
    # zona ninos
    d.text((175 * Z, 640 * Z), "Pista ninos\n(excluida)", font=f, fill=(255, 255, 255),
           stroke_width=3, stroke_fill=(0, 0, 0))
    # escala
    x0, y0 = 60 * Z, 960 * Z
    px10 = 10 / S * Z
    d.rectangle((x0 - 10, y0 - 40, x0 + px10 * 2 + 20, y0 + 20), fill=(0, 0, 0))
    d.line([(x0, y0), (x0 + px10 * 2, y0)], fill=(255, 255, 255), width=5)
    for k in range(3):
        d.line([(x0 + px10 * k, y0 - 10), (x0 + px10 * k, y0 + 10)], fill=(255, 255, 255), width=3)
    d.text((x0, y0 - 38), "0      10      20 m", font=fs, fill=(255, 255, 255))
    # norte
    d.polygon([(1300 * Z, 70 * Z), (1290 * Z, 100 * Z), (1310 * Z, 100 * Z)], fill=(255, 255, 255))
    d.text((1294 * Z, 102 * Z), "N", font=f, fill=(255, 255, 255), stroke_width=2, stroke_fill=(0, 0, 0))
    # leyenda
    lines = [
        "Speed Park Karting - circuito de adultos (trazado sobre Google Earth 03/09/2022)",
        f"Largo linea central: {L:.0f} m   |   Ancho medio: {width.mean():.1f} m   |   {len(curves)} curvas",
        f"Vuelta estimada (kart 270cc, {KART['v_max_kmh']:.0f} km/h): {t_lap:.1f} s",
        "Rojo = bordes de pista   |   Linea central: verde = rapido, rojo = lento",
    ]
    bx, by = 20 * Z, 20 * Z
    d.rectangle((bx - 10, by - 8, bx + 880, by + 30 * len(lines) + 4), fill=(0, 0, 0))
    for i, ln in enumerate(lines):
        d.text((bx, by + 30 * i), ln, font=fs if i else f, fill=(255, 255, 255))
    out = os.path.join(OUT_DIR, "speedpark_bordes_pista.png")
    img.save(out)
    print("imagen:", out)


if __name__ == "__main__":
    main()
