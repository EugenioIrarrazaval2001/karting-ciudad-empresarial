// Celular: botones táctiles (acelerar, frenar, cámara, volver a la pista, pausa) y dirección
// inclinando el teléfono como un volante. En PC este módulo no hace nada: `esTactil` es falso,
// no se agrega ningún botón y el teclado funciona igual que siempre.
//
// Para probar en PC: agregar ?tactil a la dirección.

export const esTactil = new URLSearchParams(location.search).has('tactil')
  || (navigator.maxTouchPoints > 0 && matchMedia('(hover: none) and (pointer: coarse)').matches);

const G = Math.PI / 180;
const ZONA_MUERTA = 1.5;      // grados alrededor del centro en que el volante queda derecho
const SIN_SENSOR_MS = 2500;   // sin datos del sensor en este tiempo => se pasa a flechas

export class Tactil {
  constructor(controles) {
    this.c = controles;
    this.modo = localStorage.getItem('kh_t_modo') === 'flechas' ? 'flechas' : 'inclinar';
    this.sens = Math.max(0, Math.min(100, +(localStorage.getItem('kh_t_sens') ?? 50)));
    this.invertir = localStorage.getItem('kh_t_inv') === '1';
    this.permiso = null;        // null = no pedido todavía, true / false
    this.escuchando = false;
    this.haySensor = null;      // null = todavía no se sabe
    this.tSensor = 0;
    this.inc = 0;               // inclinación actual en grados (+ = doblar a la izquierda)
    this.centro = 0;            // inclinación que cuenta como "derecho"
    this.giro = 0;
    this.alCambiar = null;      // aviso a la interfaz (texto de botones, mensajes)
    this.aviso = '';

    document.body.classList.add('tactil');
    this.armarBotones();
    this.c.inclinacion = () => this.leerGiro();
    this.aplicar();
  }

  // ---- botones ----
  armarBotones() {
    const zona = document.getElementById('tactil');
    // que el dedo sobre los botones no seleccione texto, no abra menús ni haga zoom
    zona.addEventListener('contextmenu', (e) => e.preventDefault());
    zona.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });

    const mantener = (id, clave) => {
      const el = document.getElementById(id);
      const poner = (v) => { this.c.tactil[clave] = v; el.classList.toggle('on', v); };
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        try { el.setPointerCapture(e.pointerId); } catch { /* */ }
        poner(true);
      });
      for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(ev, () => poner(false));
    };
    mantener('t-acel', 'acel'); mantener('t-freno', 'freno');
    mantener('t-izq', 'izq'); mantener('t-der', 'der');

    // botones de un toque: hacen lo mismo que la tecla correspondiente del teclado
    zona.querySelectorAll('[data-tecla]').forEach((el) => {
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        el.classList.add('on'); setTimeout(() => el.classList.remove('on'), 150);
        this.c.alPresionar[el.dataset.tecla]?.();
      });
    });
  }

  // ---- sensor de inclinación ----
  // Hay que llamarlo desde un toque del jugador: el iPhone solo muestra su aviso de permiso así.
  async pedirPermiso() {
    if (this.modo !== 'inclinar' || this.escuchando) return;
    if (typeof DeviceOrientationEvent === 'undefined') { this.sinSensor(); return; }
    if (typeof DeviceOrientationEvent.requestPermission === 'function' && this.permiso !== true) {
      try { this.permiso = (await DeviceOrientationEvent.requestPermission()) === 'granted'; }
      catch { this.permiso = false; }
      if (!this.permiso) {
        this.aviso = 'Sin permiso de movimiento: se usan flechas. Para inclinar, cierra la pestaña, vuelve a entrar y acepta el aviso.';
        this.aplicar(); return;
      }
    } else this.permiso = true;
    this.escuchando = true;
    window.addEventListener('deviceorientation', (e) => this.alOrientar(e));
    // si el equipo no tiene sensor (o el navegador no entrega datos), se pasa solo a flechas
    setTimeout(() => { if (this.haySensor === null) this.sinSensor(); }, SIN_SENSOR_MS);
    this.aplicar();
  }

  sinSensor() {
    this.haySensor = false;
    this.aviso = 'Este equipo no entrega datos de inclinación: se usan flechas.';
    this.aplicar();
  }

  alOrientar(e) {
    if (e.beta == null || e.gamma == null) return;
    if (this.haySensor !== true) { this.haySensor = true; this.aviso = ''; this.aplicar(); }
    this.tSensor = performance.now();
    // cuánto está inclinado el eje horizontal de la PANTALLA respecto del horizonte.
    // Sirve igual con el teléfono parado o medio acostado, como un volante.
    const a = (((screen.orientation?.angle ?? window.orientation ?? 0) % 360) + 360) % 360;
    const sb = Math.sin(e.beta * G), sg = Math.sin(e.gamma * G), cb = Math.cos(e.beta * G);
    let s, arriba;                           // s: + = lado izquierdo abajo; arriba: cuánto apunta al cielo el borde superior de la pantalla
    if (a === 90) { s = -sb; arriba = -sg * cb; }        // horizontal, parte de arriba del teléfono a la izquierda
    else if (a === 270) { s = sb; arriba = sg * cb; }    // horizontal, al otro lado
    else if (a === 180) { s = sg * cb; arriba = -sb; }
    else { s = -sg * cb; arriba = sb; }                  // vertical
    // Ángulo del "volante" medido sobre la pantalla. Antes se medía solo cuánto bajaba un lado,
    // y con el teléfono echado hacia atrás (como se sostiene normalmente) un giro de 40° de las
    // manos se leía como ~27°: no se llegaba al tope y algunas curvas no se podían dar.
    // El piso de 0,5 evita que se vuelva inestable con el teléfono casi acostado.
    const inc = Math.atan2(s, Math.max(Math.abs(arriba), 0.5)) / G;
    this.inc += (inc - this.inc) * 0.5;      // filtra el temblor de la mano
  }

  // grados de giro del teléfono para llegar a volante a tope: 41° (poco sensible) a 11° (muy sensible);
  // por defecto 26°
  rango() { return 41 - 0.3 * this.sens; }

  usaInclinacion() {
    return this.modo === 'inclinar' && this.permiso !== false && this.haySensor !== false;
  }

  leerGiro() {
    if (!this.usaInclinacion() || !this.haySensor) return 0;
    if (performance.now() - this.tSensor > 1000) return 0;      // el sensor dejó de enviar
    let d = this.inc - this.centro;
    d = Math.abs(d) < ZONA_MUERTA ? 0 : d - Math.sign(d) * ZONA_MUERTA;
    const g = Math.max(-1, Math.min(1, d / (this.rango() - ZONA_MUERTA)));
    return this.invertir ? -g : g;
  }

  // ---- ajustes ----
  calibrar() { this.centro = this.inc; }

  cambiarModo() {
    this.modo = this.modo === 'inclinar' ? 'flechas' : 'inclinar';
    localStorage.setItem('kh_t_modo', this.modo);
    this.aviso = '';
    if (this.modo === 'inclinar') {
      if (this.permiso === false || this.haySensor === false) {
        this.aviso = this.permiso === false
          ? 'Sin permiso de movimiento: se usan flechas. Para inclinar, cierra la pestaña, vuelve a entrar y acepta el aviso.'
          : 'Este equipo no entrega datos de inclinación: se usan flechas.';
      }
      this.pedirPermiso();
    }
    this.aplicar();
  }

  fijarSens(v) { this.sens = Math.max(0, Math.min(100, +v || 0)); localStorage.setItem('kh_t_sens', String(this.sens)); }

  cambiarInvertir() {
    this.invertir = !this.invertir;
    localStorage.setItem('kh_t_inv', this.invertir ? '1' : '0');
    this.aplicar();
  }

  aplicar() {
    document.body.classList.toggle('t-flechas', !this.usaInclinacion());
    this.alCambiar?.();
  }
}
