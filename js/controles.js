// Teclado: ←/→ doblar, A (o ↑) acelerar, Z (o ↓) frenar.
// Los pedales digitales se suavizan para imitar un pie (no es 0/1 instantáneo).
const ACEL = ['KeyA', 'ArrowUp'];
const FRENO = ['KeyZ', 'ArrowDown'];
const IZQ = ['ArrowLeft'];
const DER = ['ArrowRight'];

export class Controles {
  constructor() {
    this.teclas = new Set();
    this.acel = 0; this.freno = 0;
    this.alPresionar = {};     // code -> función (teclas de una vez: C, L, R, M, Escape)
    window.addEventListener('keydown', (e) => {
      // mientras se escribe en un campo VISIBLE no se maneja; un campo oculto que quedó con el foco
      // (por ejemplo el del código de sala) no debe bloquear las teclas durante la carrera
      const t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT') && t.offsetParent !== null) return;
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space', 'F3'].includes(e.code)) e.preventDefault();
      if (!e.repeat && this.alPresionar[e.code]) this.alPresionar[e.code]();
      this.teclas.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.teclas.delete(e.code));
    window.addEventListener('blur', () => this.teclas.clear());
  }

  algun(lista) { return lista.some(k => this.teclas.has(k)); }

  leer(dt) {
    const a = this.algun(ACEL), f = this.algun(FRENO);
    this.acel = a ? Math.min(1, this.acel + dt / 0.15) : Math.max(0, this.acel - dt / 0.08);
    // freno progresivo: un toque corto frena suave (~45 %), mantener Z llega a fondo en ~0,65 s
    if (f) this.freno = Math.min(1, this.freno + dt * (this.freno < 0.45 ? 4.5 : 1.0));
    else this.freno = Math.max(0, this.freno - dt / 0.06);
    let giro = 0;
    if (this.algun(IZQ)) giro += 1;
    if (this.algun(DER)) giro -= 1;
    const r = this._r || (this._r = { acel: 0, freno: 0, giro: 0 });   // reutilizado cada cuadro
    r.acel = this.acel; r.freno = this.freno; r.giro = giro;
    return r;
  }

  limpiar() { this.teclas.clear(); this.acel = 0; this.freno = 0; }
}
