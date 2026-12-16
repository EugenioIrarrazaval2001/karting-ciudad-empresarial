// Torre de tiempos (estilo transmisión de F1): los karts más cercanos a ti en la clasificación,
// con cuánto tiempo te sacan (−) o les sacas (+), su nombre y su foto.
//
// La diferencia se mide EN TIEMPO, no en metros: cada kart va dejando anotado a qué hora pasó por
// cada punto de la pista (cada 2 m). "Me saca 1,3 s" = él pasó hace 1,3 s por donde yo voy ahora.

const PASO = 2;        // m entre anotaciones
const ORIGEN = 60;     // m: la grilla está antes de la meta (progreso negativo)

export class Diferencias {
  constructor() { this.h = new Map(); }
  reiniciar() { this.h.clear(); }

  // anota que el kart `id` va en `prog` (m desde la meta, acumulado) a la hora `t` (s de carrera)
  registrar(id, prog, t) {
    let k = this.h.get(id);
    if (!k) { this.h.set(id, k = { a: [], p: prog, t }); return; }
    if (!(prog > k.p)) return;
    const i0 = Math.floor((k.p + ORIGEN) / PASO) + 1, i1 = Math.floor((prog + ORIGEN) / PASO);
    for (let i = Math.max(0, i0); i <= i1; i++) k.a[i] = k.t + (t - k.t) * ((i * PASO - ORIGEN) - k.p) / (prog - k.p);
    k.p = prog; k.t = t;
  }

  // ¿a qué hora pasó `id` por `prog`? (null si todavía no ha pasado o no se sabe)
  horaEn(id, prog) {
    const k = this.h.get(id);
    if (!k || prog > k.p) return null;
    const x = (prog + ORIGEN) / PASO, i = Math.floor(x);
    const a = k.a[i];
    if (a == null) return null;
    const b = k.a[i + 1];
    if (b != null) return a + (b - a) * (x - i);
    const pa = i * PASO - ORIGEN;                       // último tramo: hasta su posición actual
    return k.p > pa ? a + (k.t - a) * (prog - pa) / (k.p - pa) : a;
  }

  // segundos que `adelante` le saca a `atras` (null si no se puede calcular todavía)
  ventaja(adelante, atras, progAtras, t) {
    const h = this.horaEn(adelante, progAtras);
    return h == null ? null : Math.max(0, t - h);
  }
}

// ---------------- foto del piloto ----------------
const CLAVE_FOTO = 'kh_foto';
// solo se acepta una foto JPEG chica en base64 (también las que mandan los otros jugadores)
export const fotoSegura = (f) => (typeof f === 'string' && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]{100,16000}$/.test(f) ? f : null);
export const miFoto = () => { try { return fotoSegura(localStorage.getItem(CLAVE_FOTO)); } catch { return null; } };
export function guardarFoto(f) {
  try { if (f) localStorage.setItem(CLAVE_FOTO, f); else localStorage.removeItem(CLAVE_FOTO); } catch { /* */ }
}

// recorta el centro del video a un cuadrado chico (72 px): pesa ~3 KB, viaja sin problema por la sala
export function capturarFoto(video) {
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!vw || !vh) return null;
  const lado = Math.min(vw, vh), c = document.createElement('canvas');
  c.width = c.height = 72;
  const g = c.getContext('2d');
  g.translate(72, 0); g.scale(-1, 1);                    // como espejo, igual que la vista previa
  g.drawImage(video, (vw - lado) / 2, (vh - lado) / 2, lado, lado, 0, 0, 72, 72);
  return fotoSegura(c.toDataURL('image/jpeg', 0.72));
}

// ---------------- torre ----------------
const FILAS = 7;       // con más de 8 karts se muestran 7: tú y los 3 de cada lado

export class Torre {
  constructor(el) {
    this.el = el; this.filas = [];
    for (let i = 0; i < 8; i++) {
      const f = document.createElement('div'); f.className = 'tf oculto';
      f.innerHTML = '<span class="tf-pos"></span><span class="tf-color"></span><span class="tf-foto"></span><span class="tf-nombre"></span><span class="tf-dif"></span>';
      el.appendChild(f);
      const [pos, color, foto, nombre, dif] = f.children;
      this.filas.push({ f, pos, color, foto, nombre, dif, v: {} });
    }
  }

  mostrar(v) { this.el.classList.toggle('oculto', !v); }

  // filas: [{ pos, nombre, color, foto, persona, yo, dif (texto), signo: -1 | 0 | 1 }]
  pintar(filas) {
    this.filas.forEach((r, i) => {
      const d = filas[i], v = r.v;
      if (!d) { if (v.visible !== false) { v.visible = false; r.f.classList.add('oculto'); } return; }
      if (v.visible !== true) { v.visible = true; r.f.classList.remove('oculto'); }
      if (v.pos !== d.pos) { v.pos = d.pos; r.pos.textContent = d.pos; }
      if (v.color !== d.color) { v.color = d.color; r.color.style.background = d.color; }
      if (v.nombre !== d.nombre) { v.nombre = d.nombre; r.nombre.textContent = d.nombre; }
      const clase = 'tf' + (d.yo ? ' yo' : '') + (d.persona ? ' persona' : '');
      if (v.clase !== clase) { v.clase = clase; r.f.className = clase; }
      const fk = d.foto || ('#' + d.nombre + (d.persona ? 'p' : 'b'));
      if (v.foto !== fk) {
        v.foto = fk; r.foto.textContent = '';
        if (d.foto) { const im = new Image(); im.src = d.foto; im.alt = ''; r.foto.appendChild(im); }
        else r.foto.textContent = d.persona ? (d.nombre.trim()[0] || '?').toUpperCase() : '';
        r.foto.classList.toggle('bot', !d.persona);
      }
      if (v.dif !== d.dif) { v.dif = d.dif; r.dif.textContent = d.dif; }
      if (v.signo !== d.signo) { v.signo = d.signo; r.dif.className = 'tf-dif' + (d.signo < 0 ? ' adelante' : d.signo > 0 ? ' atras' : ''); }
    });
  }
}

// de la clasificación completa, las filas a mostrar: todas si son 8 o menos; si no, 7 alrededor tuyo
// (en pantallas chicas de celular se pide un máximo menor con `max`)
export function ventana(n, miPos, max = 0) {
  if (!max) {
    if (n <= 8) return [0, n];
    max = FILAS;
  } else if (n <= max) return [0, n];
  const ini = Math.max(0, Math.min(n - max, miPos - 1 - Math.floor((max - 1) / 2)));
  return [ini, ini + max];
}
