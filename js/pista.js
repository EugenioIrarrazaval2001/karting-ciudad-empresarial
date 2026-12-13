// Datos de la pista: línea central, campo de distancias (choques) y geometría.
// Coordenadas del mundo: metros, x = este, y = norte, origen en la línea de meta.
// En Three.js: X = x, Y = altura, Z = -y.

export class Pista {
  static async cargar(base = 'assets/', version = '') {
    const v = version ? '?v=' + version : '';
    const datos = await (await fetch(base + 'pista_juego.json' + v)).json();
    const blob = await (await fetch(base + datos.sdf.archivo + v)).blob();
    const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const cv = document.createElement('canvas');
    cv.width = bmp.width; cv.height = bmp.height;
    const cx = cv.getContext('2d', { willReadFrequently: true });
    cx.drawImage(bmp, 0, 0);
    const px = cx.getImageData(0, 0, bmp.width, bmp.height).data;
    const sdf = new Float32Array(bmp.width * bmp.height);
    for (let i = 0; i < sdf.length; i++) sdf[i] = (px[i * 4] - 128) / 10;
    const p = new Pista(datos, sdf, base);
    p.sufijoVersion = v;
    return p;
  }

  constructor(d, sdf, base) {
    this.d = d;
    this.base = base;
    this.sdfData = sdf;
    this.sw = d.sdf.ancho; this.sh = d.sdf.alto; this.res = d.sdf.res;
    this.sx0 = d.sdf.x0; this.sy1 = d.sdf.y_arriba;
    this.L = d.largo;
    const n = d.centro.length;
    this.n = n;
    this.cx = new Float32Array(n); this.cy = new Float32Array(n);
    this.tx = new Float32Array(n); this.ty = new Float32Array(n);
    this.s = new Float32Array(n); this.vRef = new Float32Array(n);
    this.aIzq = new Float32Array(n); this.aDer = new Float32Array(n);
    this.k = new Float32Array(n);
    d.centro.forEach((p, i) => {
      this.cx[i] = p[0]; this.cy[i] = p[1]; this.vRef[i] = p[2] / 3.6;
      this.aIzq[i] = p[3]; this.aDer[i] = p[4];
    });
    let acc = 0;
    for (let i = 0; i < n; i++) {
      const a = (i - 1 + n) % n, b = (i + 1) % n;
      let tx = this.cx[b] - this.cx[a], ty = this.cy[b] - this.cy[a];
      const l = Math.hypot(tx, ty) || 1;
      this.tx[i] = tx / l; this.ty[i] = ty / l;
      this.s[i] = acc;
      acc += Math.hypot(this.cx[b] - this.cx[i], this.cy[b] - this.cy[i]);
    }
    this.L = acc;
    this.ds = acc / n;
    // curvatura con signo (+ = izquierda)
    for (let i = 0; i < n; i++) {
      const a = (i - 4 + n) % n, b = (i + 4) % n;
      const h1 = Math.atan2(this.ty[a], this.tx[a]), h2 = Math.atan2(this.ty[b], this.tx[b]);
      let dh = h2 - h1; while (dh > Math.PI) dh -= 2 * Math.PI; while (dh < -Math.PI) dh += 2 * Math.PI;
      this.k[i] = dh / (8 * this.ds);
    }
    this.curvas = d.curvas;
    this.meta = d.meta;
  }

  // Distancia con signo al muro más cercano (m). Positiva = dentro de la pista.
  sdf(x, y) {
    const fx = (x - this.sx0) / this.res - 0.5;
    const fy = (this.sy1 - y) / this.res - 0.5;
    if (fx < 0 || fy < 0 || fx >= this.sw - 1 || fy >= this.sh - 1) return -10;
    const ix = fx | 0, iy = fy | 0, ax = fx - ix, ay = fy - iy;
    const w = this.sw, D = this.sdfData, i0 = iy * w + ix;
    const a = D[i0] * (1 - ax) + D[i0 + 1] * ax;
    const b = D[i0 + w] * (1 - ax) + D[i0 + w + 1] * ax;
    return a * (1 - ay) + b * ay;
  }

  // Normal (gradiente del SDF), apunta hacia el interior de la pista.
  normal(x, y, out = { x: 0, y: 0 }) {
    const h = 0.12;
    const gx = this.sdf(x + h, y) - this.sdf(x - h, y);
    const gy = this.sdf(x, y + h) - this.sdf(x, y - h);
    const l = Math.hypot(gx, gy) || 1;
    out.x = gx / l; out.y = gy / l;
    return out;
  }

  // ¿Se puede ir en línea recta de (x0,y0) a (x1,y1) sin cruzar un muro?
  visible(x0, y0, x1, y1) {
    const L = Math.hypot(x1 - x0, y1 - y0), pasos = Math.ceil(L / 0.4);
    for (let k = 1; k < pasos; k++) {
      const t = k / pasos;
      if (this.sdf(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t) < 0.05) return false;
    }
    return true;
  }

  // Punto de la línea central más cercano. Usa una pista (índice anterior) para buscar localmente.
  proyectar(x, y, pista = -1) {
    const n = this.n;
    let best = -1, bd = 1e18;
    // búsqueda local (±8 m) para no "saltar" al carril vecino al otro lado de una barrera
    if (pista >= 0) {
      for (let k = -16; k <= 16; k++) {
        const i = (pista + k + n) % n;
        const d = (this.cx[i] - x) ** 2 + (this.cy[i] - y) ** 2;
        if (d < bd) { bd = d; best = i; }
      }
    }
    if (best < 0 || bd > 400) {
      for (let i = 0; i < n; i++) {
        const d = (this.cx[i] - x) ** 2 + (this.cy[i] - y) ** 2;
        if (d < bd) { bd = d; best = i; }
      }
    } else if (bd > 36) {
      // Más de 6 m de la línea central (zonas abiertas, trazada propia): si hay otro tramo de la
      // línea más cerca y SE VE sin cruzar un muro, ese es el correcto. Evita quedar "pegado" a un
      // tramo equivocado (que hacía saltar el aviso de sentido contrario).
      const cand = this._cand || (this._cand = []);
      cand.length = 0;
      for (let i = 0; i < n; i++) {
        const d = (this.cx[i] - x) ** 2 + (this.cy[i] - y) ** 2;
        // distancia (cuantizada) e índice en un solo entero, para ordenar sin crear objetos
        if (d < bd - 1) cand.push(Math.floor(d * 16) * 4096 + i);
      }
      cand.sort((a, b) => a - b);
      for (const c of cand) {
        const i = c % 4096;
        if (this.visible(x, y, this.cx[i], this.cy[i])) {
          best = i; bd = (this.cx[i] - x) ** 2 + (this.cy[i] - y) ** 2; break;
        }
      }
    }
    // refinar con proyección sobre el segmento
    const i = best;
    const dx = x - this.cx[i], dy = y - this.cy[i];
    const along = dx * this.tx[i] + dy * this.ty[i];
    const lat = -dx * this.ty[i] + dy * this.tx[i];  // + = izquierda
    let s = this.s[i] + along;
    s = ((s % this.L) + this.L) % this.L;
    // objeto reutilizado (se llama 240 veces por segundo): copiar los valores, no guardar la referencia
    const r = this._proy || (this._proy = { i: 0, s: 0, lat: 0, dist: 0 });
    r.i = i; r.s = s; r.lat = lat; r.dist = Math.sqrt(bd);
    return r;
  }

  // Punto interpolado a una distancia s de la meta.
  puntoEn(s) {
    s = ((s % this.L) + this.L) % this.L;
    const f = s / this.ds;
    const i = Math.floor(f) % this.n, j = (i + 1) % this.n, a = f - Math.floor(f);
    const x = this.cx[i] + (this.cx[j] - this.cx[i]) * a;
    const y = this.cy[i] + (this.cy[j] - this.cy[i]) * a;
    let tx = this.tx[i] + (this.tx[j] - this.tx[i]) * a;
    let ty = this.ty[i] + (this.ty[j] - this.ty[i]) * a;
    const l = Math.hypot(tx, ty) || 1;
    return { x, y, tx: tx / l, ty: ty / l, i };
  }

  // Posiciones de la grilla de partida: las 14 marcas blancas reales (la nariz del kart en la
  // marca, mirando hacia la meta). Si faltaran, se usa una grilla genérica de a dos.
  static MAX_KARTS = 14;
  grilla(k) {
    const m = this.d.grilla?.[k];
    if (m) {
      const pr = this.proyectar(m[0], m[1]);
      const t = this.puntoEn(pr.s);
      const x = m[0] - t.tx * 1.03, y = m[1] - t.ty * 1.03;     // centro del kart, 1,03 m detrás de la marca
      const s = this.proyectar(x, y).s;
      return { x, y, rumbo: Math.atan2(t.ty, t.tx), s };
    }
    return this.grillaGenerica(k);
  }

  grillaGenerica(k) {
    const fila = Math.floor(k / 2), lado = k % 2 === 0 ? 1 : -1;
    const s = this.L - 3.5 - fila * 3.2 - (lado < 0 ? 1.4 : 0);
    const p = this.puntoEn(s);
    const off = lado * 1.7;
    return { x: p.x - p.ty * off, y: p.y + p.tx * off, rumbo: Math.atan2(p.ty, p.tx), s };
  }

  curvaProxima(s) {
    let mejor = null, md = 1e9;
    for (const c of this.curvas) {
      const d = ((c.s - s) % this.L + this.L) % this.L;
      if (d < md) { md = d; mejor = c; }
    }
    return { curva: mejor, dist: md };
  }
}
