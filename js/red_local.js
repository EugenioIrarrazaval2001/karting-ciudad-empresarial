// Transporte de prueba que imita la API de canales de Supabase Realtime usando
// BroadcastChannel: permite probar el multijugador entre pestañas del mismo PC
// sin internet ni Supabase. Se activa abriendo el juego con  ?red=local
export function clienteLocal() {
  return {
    channel: (nombre, opts) => new CanalLocal(nombre, opts),
    removeChannel: async (c) => c.cerrar(),
  };
}

class CanalLocal {
  constructor(nombre, opts) {
    this.bc = new BroadcastChannel(nombre);
    this.key = opts?.config?.presence?.key || String(Math.random());
    this.h = []; this.estado = {}; this.meta = null;
    this.bc.onmessage = (ev) => this.recibir(ev.data);
  }
  on(type, filtro, cb) { this.h.push({ type, event: filtro.event, cb }); return this; }
  subscribe(cb) {
    setTimeout(() => { cb('SUBSCRIBED'); this.bc.postMessage({ t: 'hola' }); }, 30);
    this.latido = setInterval(() => this.meta && this.bc.postMessage({ t: 'pres', key: this.key, meta: this.meta }), 1500);
    return this;
  }
  async track(meta) {
    this.meta = meta; this.estado[this.key] = [meta];
    this.bc.postMessage({ t: 'pres', key: this.key, meta });
    this.emit('presence', 'sync', {});
  }
  async untrack() { this.bc.postMessage({ t: 'adios', key: this.key }); this.meta = null; }
  presenceState() { return this.estado; }
  send({ event, payload }) { this.bc.postMessage({ t: 'b', event, payload }); }
  recibir(d) {
    if (d.t === 'pres') { this.estado[d.key] = [d.meta]; this.emit('presence', 'sync', {}); }
    else if (d.t === 'hola') { if (this.meta) this.bc.postMessage({ t: 'pres', key: this.key, meta: this.meta }); }
    else if (d.t === 'adios') { delete this.estado[d.key]; this.emit('presence', 'leave', { key: d.key }); this.emit('presence', 'sync', {}); }
    else if (d.t === 'b') this.emit('broadcast', d.event, { payload: d.payload });
  }
  emit(type, event, arg) { for (const h of this.h) if (h.type === type && h.event === event) h.cb(arg); }
  cerrar() { clearInterval(this.latido); this.bc.close(); }
}
