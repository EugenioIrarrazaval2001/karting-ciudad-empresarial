// Modelo 3D de un kart de arriendo (hecho con primitivas). Ejes locales:
// adelante = -Z, arriba = +Y, derecha = +X. Origen en el centro de gravedad a nivel del suelo.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Junta todas las piezas fijas (Mesh hijos directos) de un grupo en una sola malla por material:
// la tarjeta de video dibuja 1 objeto por material en vez de 1 por pieza.
function fusionar(padre, conservar = new Set(), sinSombra = new Set()) {
  const porMat = new Map();
  for (const c of [...padre.children]) {
    if (!c.isMesh || conservar.has(c)) continue;
    c.updateMatrix();
    const g = c.geometry.clone().applyMatrix4(c.matrix);
    if (!porMat.has(c.material)) porMat.set(c.material, []);
    porMat.get(c.material).push(g);
    padre.remove(c);
  }
  const res = new Map();
  for (const [m, geos] of porMat) {
    const mesh = new THREE.Mesh(geos.length > 1 ? mergeGeometries(geos, false) : geos[0], m);
    mesh.castShadow = !sinSombra.has(m); mesh.receiveShadow = true;
    padre.add(mesh);
    res.set(m, mesh);
  }
  return res;
}

const matCache = new Map();
function mat(color, opts = {}) {
  const k = color + JSON.stringify(opts);
  if (!matCache.has(k)) matCache.set(k, new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0.1, ...opts }));
  return matCache.get(k);
}

function caja(w, h, d, m, x, y, z, padre) {
  const g = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  g.position.set(x, y, z); g.castShadow = true; g.receiveShadow = true;
  padre.add(g); return g;
}

function tubo(p1, p2, r, m, padre) {
  const a = new THREE.Vector3(...p1), b = new THREE.Vector3(...p2);
  const l = a.distanceTo(b);
  const g = new THREE.Mesh(new THREE.CylinderGeometry(r, r, l, 8), m);
  g.position.copy(a).add(b).multiplyScalar(0.5);
  g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  g.castShadow = true; padre.add(g); return g;
}

function rueda(radio, ancho, padre, x, y, z) {
  const grupo = new THREE.Group();
  grupo.position.set(x, y, z);
  const giro = new THREE.Group();
  const neum = new THREE.Mesh(new THREE.CylinderGeometry(radio, radio, ancho, 20), mat(0x151515, { roughness: 0.95 }));
  neum.rotation.z = Math.PI / 2; neum.castShadow = true;
  const llanta = new THREE.Mesh(new THREE.CylinderGeometry(radio * 0.62, radio * 0.62, ancho + 0.006, 12), mat(0xb8bcc4, { metalness: 0.7, roughness: 0.35 }));
  llanta.rotation.z = Math.PI / 2;
  const raya = new THREE.Mesh(new THREE.BoxGeometry(ancho + 0.01, radio * 1.2, 0.02), mat(0x555a63));
  giro.add(neum, llanta, raya);
  grupo.add(giro);
  padre.add(grupo);
  return { grupo, giro };
}

export function etiquetaNombre(texto, color = '#ffffff') {
  const cv = document.createElement('canvas');
  cv.width = 256; cv.height = 64;
  const c = cv.getContext('2d');
  c.font = 'bold 34px Segoe UI, sans-serif';
  c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillStyle = 'rgba(0,0,0,0.55)';
  const w = Math.min(250, c.measureText(texto).width + 28);
  c.beginPath(); c.roundRect((256 - w) / 2, 6, w, 52, 12); c.fill();
  c.fillStyle = color; c.fillText(texto, 128, 33);
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: true, transparent: true }));
  sp.scale.set(1.6, 0.4, 1);
  return sp;
}

export function crearKart(color = 0xe8202a, { numero = '' } = {}) {
  const kart = new THREE.Group();
  const cuerpo = new THREE.Group();     // todo lo que se inclina con la carrocería
  kart.add(cuerpo);
  const cColor = mat(color, { roughness: 0.4, metalness: 0.05 });
  const cNegro = mat(0x18191c, { roughness: 0.8 });
  const cTubo = mat(0x3a3f47, { metalness: 0.7, roughness: 0.4 });
  const cAsiento = mat(0x1b2b4a, { roughness: 0.7 });

  // chasis
  tubo([-0.38, 0.07, -0.75], [-0.42, 0.07, 0.75], 0.016, cTubo, cuerpo);
  tubo([0.38, 0.07, -0.75], [0.42, 0.07, 0.75], 0.016, cTubo, cuerpo);
  tubo([-0.5, 0.07, -0.56], [0.5, 0.07, -0.56], 0.015, cTubo, cuerpo);
  tubo([-0.62, 0.14, 0.49], [0.62, 0.14, 0.49], 0.022, cTubo, cuerpo);   // eje trasero
  caja(0.72, 0.015, 1.35, cTubo, 0, 0.055, 0.0, cuerpo);                  // piso

  // parachoques perimetral de plástico (karts de arriendo)
  caja(1.38, 0.12, 0.10, cNegro, 0, 0.12, 0.98, cuerpo);
  caja(0.10, 0.12, 0.62, cNegro, -0.68, 0.12, 0.0, cuerpo);
  caja(0.10, 0.12, 0.62, cNegro, 0.68, 0.12, 0.0, cuerpo);

  // carrocería
  const nariz = caja(0.95, 0.16, 0.34, cColor, 0, 0.16, -0.86, cuerpo);
  nariz.geometry = new THREE.BoxGeometry(0.95, 0.16, 0.34, 1, 1, 1);
  caja(0.55, 0.22, 0.30, cColor, 0, 0.22, -0.62, cuerpo);               // carenado frontal
  caja(0.30, 0.012, 0.22, mat(0xffffff), 0, 0.335, -0.62, cuerpo);        // placa número
  caja(0.26, 0.20, 0.72, cColor, -0.56, 0.17, -0.02, cuerpo);             // pontones
  caja(0.26, 0.20, 0.72, cColor, 0.56, 0.17, -0.02, cuerpo);
  caja(0.05, 0.05, 0.72, mat(0xffffff), -0.56, 0.29, -0.02, cuerpo);
  caja(0.05, 0.05, 0.72, mat(0xffffff), 0.56, 0.29, -0.02, cuerpo);

  // asiento
  caja(0.40, 0.06, 0.40, cAsiento, 0, 0.12, 0.14, cuerpo);
  const resp = caja(0.40, 0.42, 0.06, cAsiento, 0, 0.34, 0.36, cuerpo);
  resp.rotation.x = -0.35;

  // motor (lado derecho trasero) y escape
  caja(0.26, 0.26, 0.28, mat(0xa9adb5, { metalness: 0.6, roughness: 0.4 }), 0.34, 0.27, 0.48, cuerpo);
  caja(0.20, 0.14, 0.20, mat(0xd2261e), 0.34, 0.45, 0.46, cuerpo);
  tubo([0.46, 0.25, 0.42], [0.55, 0.22, 0.8], 0.03, mat(0x6b5f55, { metalness: 0.6 }), cuerpo);
  // estanque
  caja(0.2, 0.12, 0.16, mat(0xdedede), -0.0, 0.2, -0.38, cuerpo);

  // dirección y volante
  tubo([0, 0.14, -0.62], [0, 0.48, -0.34], 0.016, cTubo, cuerpo);
  const volanteBase = new THREE.Group();
  volanteBase.position.set(0, 0.5, -0.31);
  volanteBase.rotation.x = -1.05;          // inclinado hacia el piloto
  const volante = new THREE.Group();
  volanteBase.add(volante);
  const aro = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.017, 10, 32), mat(0x101010, { roughness: 0.9 }));
  aro.rotation.x = Math.PI / 2;
  volante.add(aro);
  for (const ang of [0, Math.PI, -Math.PI / 2]) {
    const rad = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.012, 0.025), cTubo);
    rad.position.set(Math.cos(ang) * 0.075, 0, Math.sin(ang) * 0.075);
    rad.rotation.y = -ang;
    volante.add(rad);
  }
  const centro = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.03, 12), mat(color));
  volante.add(centro);
  const marcaMano = [new THREE.Object3D(), new THREE.Object3D()];
  marcaMano[0].position.set(-0.15, 0, -0.01); marcaMano[1].position.set(0.15, 0, -0.01);
  volante.add(marcaMano[0], marcaMano[1]);
  cuerpo.add(volanteBase);

  // ruedas
  const del = [rueda(0.13, 0.13, cuerpo, -0.52, 0.13, -0.56), rueda(0.13, 0.13, cuerpo, 0.52, 0.13, -0.56)];
  const tras = [rueda(0.14, 0.19, cuerpo, -0.6, 0.14, 0.49), rueda(0.14, 0.19, cuerpo, 0.6, 0.14, 0.49)];

  // piloto
  const piloto = new THREE.Group();
  const traje = mat(0x2a2f3a, { roughness: 0.85 });
  const torso = caja(0.38, 0.44, 0.24, traje, 0, 0.42, 0.24, piloto);
  torso.rotation.x = -0.32;
  caja(0.3, 0.14, 0.42, traje, -0.1, 0.17, -0.12, piloto);   // piernas
  caja(0.13, 0.14, 0.42, traje, 0.1, 0.17, -0.12, piloto);
  const casco = new THREE.Mesh(new THREE.SphereGeometry(0.145, 18, 14), mat(color, { roughness: 0.25, metalness: 0.2 }));
  casco.position.set(0, 0.8, 0.2); casco.castShadow = true;
  const visor = new THREE.Mesh(new THREE.SphereGeometry(0.147, 18, 10, -0.9, 1.8, 1.2, 0.7), mat(0x0a0a0a, { roughness: 0.1, metalness: 0.8 }));
  visor.rotation.y = Math.PI;
  casco.add(visor);
  piloto.add(casco);
  cuerpo.add(piloto);

  // brazos (siempre visibles, también en la cámara del piloto)
  const brazos = [];
  const geoBrazo = new THREE.CylinderGeometry(0.045, 0.04, 1, 8).translate(0, 0.5, 0);
  for (let i = 0; i < 2; i++) {
    const b = new THREE.Mesh(geoBrazo, traje);
    b.castShadow = true;
    const guante = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 8), mat(0x111111));
    cuerpo.add(b, guante);
    brazos.push({ b, guante, hombro: new THREE.Vector3(i ? 0.19 : -0.19, 0.6, 0.16) });
  }

  // ---- juntar piezas fijas: ~45 objetos por kart -> ~25 ----
  kart.traverse(o => { if (o.isMesh) o.castShadow = true; });
  const conservar = new Set(brazos.flatMap(b => [b.b, b.guante]));
  fusionar(cuerpo, conservar, new Set([mat(0xffffff)]));
  const torsoFusionado = fusionar(piloto, new Set([casco])).get(traje) || torso;
  fusionar(volante);
  // piezas chicas: no proyectan sombra (ahorra trabajo y no se nota)
  volante.traverse(o => { if (o.isMesh) o.castShadow = false; });
  visor.castShadow = false;
  for (const b of brazos) b.guante.castShadow = false;
  for (const w of [...del, ...tras]) w.giro.children[2].castShadow = false;   // raya de la llanta

  const ref = { kart, cuerpo, del, tras, volante, volanteBase, piloto, casco, torso: torsoFusionado, brazos, marcaMano };
  kart.userData.ref = ref;
  return kart;
}

const _v = new THREE.Vector3(), _d = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
const _m = new THREE.Matrix4();

// Actualiza volante, ruedas, brazos e inclinación. detalle=false (kart lejano) se salta los brazos.
export function animarKart(kart, { delta = 0, giroRuedas = 0, ay = 0, ax = 0, levanta = 0 }, detalle = true) {
  const R = kart.userData.ref;
  for (const w of R.del) { w.grupo.rotation.y = delta; w.giro.rotation.x = -giroRuedas; }
  for (const w of R.tras) w.giro.rotation.x = -giroRuedas;
  // eje rígido: en curva fuerte el chasis levanta la rueda trasera interior unos centímetros
  const lift = Math.max(0, levanta - 0.5) * 2 * 0.045;
  R.tras[0].grupo.position.y = 0.14 + (ay > 0 ? lift : 0);
  R.tras[1].grupo.position.y = 0.14 + (ay < 0 ? lift : 0);
  R.volante.rotation.y = delta * 2.2;
  R.cuerpo.rotation.z = THREE.MathUtils.clamp(-ay * 0.0035, -0.04, 0.04);
  R.cuerpo.rotation.x = THREE.MathUtils.clamp(ax * 0.002, -0.02, 0.02);
  if (!detalle) return;
  R.cuerpo.updateMatrixWorld(true);
  _m.copy(R.cuerpo.matrixWorld).invert();
  for (let i = 0; i < 2; i++) {
    const br = R.brazos[i];
    R.marcaMano[i].getWorldPosition(_v);
    _v.applyMatrix4(_m);                       // a coordenadas del cuerpo
    br.guante.position.copy(_v);
    const dir = _d.copy(_v).sub(br.hombro);
    const l = dir.length();
    br.b.position.copy(br.hombro);
    br.b.quaternion.setFromUnitVectors(_up, dir.normalize());
    br.b.scale.set(1, l, 1);
  }
}
