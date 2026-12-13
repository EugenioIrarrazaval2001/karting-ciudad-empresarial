// HUD: tiempos, posición, minimapa (arriba a la derecha) y velocímetro.
import { fmt } from './carrera.js';

const $ = (id) => document.getElementById(id);

export class HUD {
  constructor(pista) {
    this.pista = pista;
    this.el = $('hud');
    this.mm = $('minimapa'); this.mmc = this.mm.getContext('2d');
    this.vel = $('velocimetro'); this.velc = this.vel.getContext('2d');
    this.campos = {};
    for (const k of ['vuelta', 'pos', 'total', 'actual', 'ultima', 'mejor', 'mensaje', 'contrario'])
      this.campos[k] = $('h-' + k);
    this.prepararMapa();
    this.tMensaje = 0;
    this.ultimo = {};
  }

  mostrar(v) { this.el.classList.toggle('oculto', !v); }

  set(k, txt) { if (this.ultimo[k] !== txt) { this.ultimo[k] = txt; this.campos[k].textContent = txt; } }

  mensaje(txt, dur = 2.2, color = '#fff') {
    const m = this.campos.mensaje;
    m.textContent = txt; m.style.color = color; m.classList.add('visible');
    this.tMensaje = dur;
  }

  tick(dt) {
    if (this.tMensaje > 0) { this.tMensaje -= dt; if (this.tMensaje <= 0) this.campos.mensaje.classList.remove('visible'); }
  }

  // ---------------- minimapa ----------------
  prepararMapa() {
    const C = this.pista.d.contornos;
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (const c of C) for (const [x, y] of c) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const W = this.mm.width, H = this.mm.height, pad = 14;
    const sc = Math.min((W - 2 * pad) / (x1 - x0), (H - 2 * pad) / (y1 - y0));
    const ox = (W - (x1 - x0) * sc) / 2, oy = (H - (y1 - y0) * sc) / 2;
    this.map = (x, y) => [ox + (x - x0) * sc, oy + (y1 - y) * sc];
    this.mapEsc = sc;
    const base = document.createElement('canvas'); base.width = W; base.height = H;
    const c = base.getContext('2d');
    c.beginPath();
    for (const cont of C) cont.forEach(([x, y], i) => { const [X, Y] = this.map(x, y); i ? c.lineTo(X, Y) : c.moveTo(X, Y); });
    c.closePath();
    c.fillStyle = 'rgba(70,76,90,0.95)'; c.fill('evenodd');
    c.lineWidth = 1.6; c.strokeStyle = 'rgba(255,255,255,0.8)';
    for (const cont of C) {
      c.beginPath();
      cont.forEach(([x, y], i) => { const [X, Y] = this.map(x, y); i ? c.lineTo(X, Y) : c.moveTo(X, Y); });
      c.closePath(); c.stroke();
    }
    // meta
    const [a, b] = this.pista.meta;
    const [ax, ay] = this.map(...a), [bx, by] = this.map(...b);
    c.strokeStyle = '#fff'; c.lineWidth = 3; c.setLineDash([3, 3]);
    c.beginPath(); c.moveTo(ax, ay); c.lineTo(bx, by); c.stroke(); c.setLineDash([]);
    // flechas de sentido
    const P = this.pista;
    c.fillStyle = 'rgba(255,207,51,0.75)';
    for (let i = 0; i < P.n; i += 60) {
      const [X, Y] = this.map(P.cx[i], P.cy[i]);
      const ang = Math.atan2(-P.ty[i], P.tx[i]);
      c.save(); c.translate(X, Y); c.rotate(ang);
      c.beginPath(); c.moveTo(5, 0); c.lineTo(-3, -3.5); c.lineTo(-3, 3.5); c.fill(); c.restore();
    }
    this.mapaBase = base;
  }

  // puntos: [{x,y,psi,tipo:'yo'|'rival'}]  (tú se dibuja al final, encima de los rivales)
  dibujarMapa(puntos) {
    const c = this.mmc;
    c.clearRect(0, 0, this.mm.width, this.mm.height);
    c.drawImage(this.mapaBase, 0, 0);
    puntos.sort((a, b) => (a.tipo === 'yo') - (b.tipo === 'yo'));
    for (const p of puntos) {
      const [X, Y] = this.map(p.x, p.y);
      if (p.tipo === 'yo') {
        c.save(); c.translate(X, Y); c.rotate(-p.psi);
        c.fillStyle = '#25ff6a'; c.strokeStyle = '#003b12'; c.lineWidth = 1.5;
        c.beginPath(); c.moveTo(8, 0); c.lineTo(-5, -5); c.lineTo(-3, 0); c.lineTo(-5, 5); c.closePath(); c.fill(); c.stroke();
        c.restore();
      } else {
        c.fillStyle = '#ff3030';
        c.strokeStyle = 'rgba(0,0,0,0.7)'; c.lineWidth = 1.2;
        c.beginPath(); c.arc(X, Y, 4.5, 0, 7); c.fill(); c.stroke();
      }
    }
  }

  // ---------------- velocímetro ----------------
  dibujarVelocimetro(kmh, acel, freno, rpm) {
    const c = this.velc, W = this.vel.width, H = this.vel.height, cx = W / 2, cy = H / 2 + 6, R = 100;
    c.clearRect(0, 0, W, H);
    c.fillStyle = 'rgba(8,10,16,0.66)'; c.beginPath(); c.arc(cx, cy, R + 12, 0, 7); c.fill();
    const VMAX = 70, a0 = Math.PI * 0.75, a1 = Math.PI * 2.25;
    const ang = (v) => a0 + (a1 - a0) * Math.min(v, VMAX) / VMAX;
    // arco de fondo y arco de velocidad
    c.lineWidth = 10; c.lineCap = 'butt';
    c.strokeStyle = 'rgba(255,255,255,0.12)'; c.beginPath(); c.arc(cx, cy, R - 6, a0, a1); c.stroke();
    const grad = c.createLinearGradient(cx - R, 0, cx + R, 0);
    grad.addColorStop(0, '#25ff6a'); grad.addColorStop(0.6, '#ffcf33'); grad.addColorStop(1, '#ff3b3b');
    c.strokeStyle = grad; c.beginPath(); c.arc(cx, cy, R - 6, a0, ang(kmh)); c.stroke();
    // marcas
    c.strokeStyle = '#fff'; c.fillStyle = '#d8dde8'; c.font = '600 14px Segoe UI'; c.textAlign = 'center'; c.textBaseline = 'middle';
    for (let v = 0; v <= VMAX; v += 5) {
      const a = ang(v), largo = v % 10 === 0;
      c.lineWidth = largo ? 3 : 1.5;
      c.beginPath(); c.moveTo(cx + Math.cos(a) * (R - 16), cy + Math.sin(a) * (R - 16));
      c.lineTo(cx + Math.cos(a) * (R - (largo ? 30 : 23)), cy + Math.sin(a) * (R - (largo ? 30 : 23))); c.stroke();
      if (largo) c.fillText(v, cx + Math.cos(a) * (R - 44), cy + Math.sin(a) * (R - 44));
    }
    // aguja
    const a = ang(kmh);
    c.strokeStyle = '#ff3b3b'; c.lineWidth = 4; c.lineCap = 'round';
    c.beginPath(); c.moveTo(cx - Math.cos(a) * 12, cy - Math.sin(a) * 12); c.lineTo(cx + Math.cos(a) * (R - 20), cy + Math.sin(a) * (R - 20)); c.stroke();
    c.fillStyle = '#222'; c.beginPath(); c.arc(cx, cy, 8, 0, 7); c.fill();
    // número
    c.fillStyle = '#fff'; c.font = '800 42px Segoe UI'; c.fillText(Math.round(kmh), cx, cy + 46);
    c.font = '600 13px Segoe UI'; c.fillStyle = '#9aa3b5'; c.fillText('km/h', cx, cy + 72);
    c.fillText(Math.round(rpm) + ' rpm', cx, cy - 34);
    // pedales
    const bw = 34, bh = 6;
    c.fillStyle = 'rgba(255,255,255,0.15)'; c.fillRect(cx - bw - 4, cy + 84, bw, bh); c.fillRect(cx + 4, cy + 84, bw, bh);
    c.fillStyle = '#ff4a4a'; c.fillRect(cx - bw - 4 + bw * (1 - freno), cy + 84, bw * freno, bh);
    c.fillStyle = '#25ff6a'; c.fillRect(cx + 4, cy + 84, bw * acel, bh);
  }

  tiempos({ vuelta, N, pos, nPart, total, actual, ultima, mejor }) {
    this.set('vuelta', `${vuelta}/${N}`);
    this.set('pos', nPart > 1 ? `${pos}/${nPart}` : '—');
    this.set('total', fmt(total));
    this.set('actual', fmt(actual));
    this.set('ultima', fmt(ultima));
    this.set('mejor', fmt(mejor));
  }

  contrario(v) { this.campos.contrario.classList.toggle('oculto', !v); }
}
