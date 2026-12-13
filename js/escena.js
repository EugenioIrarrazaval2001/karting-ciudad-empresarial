// Construcción del mundo 3D: solo la pista. Suelo con la foto satelital recortada al
// circuito, muros de neumáticos, pórtico de meta y cielo. Nada de lo que hay fuera.
import * as THREE from 'three';

export const w2t = (x, y, h = 0) => new THREE.Vector3(x, h, -y);   // mundo (x este, y norte) -> three

function texturaCanvas(w, h, dibujar, { repetir = false, srgb = true } = {}) {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  dibujar(cv.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(cv);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repetir) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  t.anisotropy = 8;
  return t;
}

function ruido(c, w, h, base, amp, n = 1) {
  const img = c.createImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    let v = 0; for (let k = 0; k < n; k++) v += Math.random();
    v = base + (v / n - 0.5) * 2 * amp;
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 255;
  }
  c.putImageData(img, 0, 0);
}

export class Escena {
  constructor(lienzo, pista) {
    this.pista = pista;
    const r = this.renderer = new THREE.WebGLRenderer({ canvas: lienzo, antialias: true, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.05;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    this.calidad = 3;

    const s = this.scene = new THREE.Scene();
    s.background = new THREE.Color(0x9cc7ef);
    s.fog = new THREE.Fog(0xb9d3ea, 250, 3800);
    this.camara = new THREE.PerspectiveCamera(75, 1, 0.05, 6000);

    // luces: sol de Santiago (alto, desde el norte-poniente en la tarde)
    s.add(new THREE.HemisphereLight(0xd8e8ff, 0x8a7350, 1.1));
    const sol = this.sol = new THREE.DirectionalLight(0xfff1dc, 2.6);
    sol.castShadow = true;
    sol.shadow.mapSize.set(2048, 2048);
    const sc = sol.shadow.camera;
    sc.left = -45; sc.right = 45; sc.top = 45; sc.bottom = -45; sc.near = 1; sc.far = 260;
    sol.shadow.bias = -0.0004; sol.shadow.normalBias = 0.03;
    this.dirSol = new THREE.Vector3(-0.45, 0.82, -0.36).normalize();
    s.add(sol, sol.target);

    // solo lo que importa para correr: suelo de la pista, muros de neumáticos y pórtico de meta
    this.cielo();
    this.suelo();
    this.neumaticos();
    this.portico();
    this.redimensionar();
    window.addEventListener('resize', () => this.redimensionar());
  }

  redimensionar() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camara.aspect = w / h;
    this.camara.updateProjectionMatrix();
  }

  sombras(on, tam = 2048) {
    const cambiaTam = this.sol.shadow.mapSize.x !== tam;
    if (cambiaTam) {
      this.sol.shadow.mapSize.set(tam, tam);
      if (this.sol.shadow.map) { this.sol.shadow.map.dispose(); this.sol.shadow.map = null; }
    }
    if (this.renderer.shadowMap.enabled === on) return;
    this.renderer.shadowMap.enabled = on;
    this.scene.traverse(o => { if (o.material) { const m = Array.isArray(o.material) ? o.material : [o.material]; m.forEach(x => x.needsUpdate = true); } });
  }

  // Niveles de calidad: 3 alta, 2 media, 1 baja, 0 mínima
  fijarCalidad(nivel) {
    const dpr = window.devicePixelRatio || 1;
    const N = [
      { pr: 0.75, sombras: false, tam: 1024 },
      { pr: 1.0, sombras: false, tam: 1024 },
      { pr: Math.min(dpr, 1.25), sombras: true, tam: 1024 },
      { pr: Math.min(dpr, 1.75), sombras: true, tam: 2048 },
    ][nivel];
    this.calidad = nivel;
    this.renderer.setPixelRatio(N.pr);
    this.sombras(N.sombras, N.tam);
    this.redimensionar();
  }

  // La cámara de sombras sigue al jugador para tener sombras nítidas. El centro se "ajusta" a la
  // grilla de píxeles del mapa de sombras: así los bordes de las sombras no tiemblan al avanzar.
  seguirSol(x, y) {
    if (!this._luz) {
      this._luz = new THREE.Matrix4().lookAt(this.dirSol, new THREE.Vector3(), new THREE.Vector3(0, 1, 0));
      this._luzInv = this._luz.clone().invert();
      this._c = new THREE.Vector3();
    }
    const sc = this.sol.shadow.camera;
    const texel = (sc.right - sc.left) / this.sol.shadow.mapSize.x;
    const c = this._c.set(x, 0, -y).applyMatrix4(this._luzInv);
    c.x = Math.round(c.x / texel) * texel;
    c.y = Math.round(c.y / texel) * texel;
    c.applyMatrix4(this._luz);
    this.sol.position.copy(c).addScaledVector(this.dirSol, 120);
    this.sol.target.position.copy(c);
  }

  cielo() {
    const geo = new THREE.SphereGeometry(5000, 32, 16);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { arriba: { value: new THREE.Color(0x3d7fd1) }, horiz: { value: new THREE.Color(0xd6e6f5) } },
      vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      fragmentShader: 'uniform vec3 arriba; uniform vec3 horiz; varying vec3 vP; void main(){ float t = pow(clamp(vP.y,0.0,1.0),0.55); gl_FragColor = vec4(mix(horiz, arriba, t),1.0); }',
    });
    const cielo = new THREE.Mesh(geo, mat);
    cielo.renderOrder = -1;
    this.scene.add(cielo);
  }

  suelo() {
    const d = this.pista.d.suelo;
    // fuera de la pista: un plano liso del mismo color que el borde de la foto (sin detalles)
    const ext = new THREE.Mesh(new THREE.PlaneGeometry(3000, 3000),
      new THREE.MeshStandardMaterial({ color: d.color_fuera || '#5c5852', roughness: 1 }));
    ext.rotation.x = -Math.PI / 2; ext.position.y = -0.03; ext.receiveShadow = true;
    this.scene.add(ext);

    // foto satelital como textura (0,113 m/px) + grano fino de asfalto
    const tex = new THREE.TextureLoader().load(this.pista.base + d.archivo + (this.pista.sufijoVersion || ''));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    const detalle = texturaCanvas(256, 256, (c, w, h) => ruido(c, w, h, 128, 70, 2), { repetir: true, srgb: false });
    detalle.generateMipmaps = true;
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.92, metalness: 0 });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.detalle = { value: detalle };
      sh.uniforms.repDet = { value: new THREE.Vector2(d.ancho / 0.9, d.alto / 0.9) };
      sh.fragmentShader = 'uniform sampler2D detalle; uniform vec2 repDet;\n' + sh.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
         float dd = texture2D(detalle, vMapUv * repDet).r;
         float dd2 = texture2D(detalle, vMapUv * repDet * 0.137).r;
         diffuseColor.rgb *= 0.80 + 0.30 * dd + 0.14 * (dd2 - 0.5);`);
    };
    const plano = new THREE.Mesh(new THREE.PlaneGeometry(d.ancho, d.alto), mat);
    plano.rotation.x = -Math.PI / 2;
    plano.position.copy(w2t(d.x0 + d.ancho / 2, d.y_arriba - d.alto / 2, 0));
    plano.receiveShadow = true;
    this.scene.add(plano);
    this.texSuelo = tex;
  }

  neumaticos() {
    const lista = this.pista.d.neumaticos;
    const H = 0.2;   // alto de un neumático
    // textura lateral: un neumático (banda de rodado + flanco), se repite según la altura
    const lado = texturaCanvas(64, 64, (c, w, h) => {
      const g = c.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, '#202020'); g.addColorStop(0.12, '#bdbdbd'); g.addColorStop(0.5, '#e6e6e6');
      g.addColorStop(0.88, '#bdbdbd'); g.addColorStop(1, '#202020');
      c.fillStyle = g; c.fillRect(0, 0, w, h);
      c.fillStyle = 'rgba(0,0,0,0.18)';
      for (let x = 0; x < w; x += 6) c.fillRect(x, h * 0.25, 2, h * 0.5);
    }, { repetir: true });
    const tapa = texturaCanvas(64, 64, (c, w, h) => {
      c.fillStyle = '#d8d8d8'; c.fillRect(0, 0, w, h);
      const g = c.createRadialGradient(32, 32, 4, 32, 32, 32);
      g.addColorStop(0, '#000'); g.addColorStop(0.5, '#050505'); g.addColorStop(0.56, '#9a9a9a'); g.addColorStop(1, '#e0e0e0');
      c.fillStyle = g; c.beginPath(); c.arc(32, 32, 32, 0, 7); c.fill();
    });
    const colores = [new THREE.Color(0x1c1c1c), new THREE.Color(0xf2c400), new THREE.Color(0x1d4fd8)];
    const porAlto = new Map();
    for (const t of lista) { if (!porAlto.has(t[3])) porAlto.set(t[3], []); porAlto.get(t[3]).push(t); }
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc = new THREE.Vector3(1, 1, 1);
    for (const [n, arr] of porAlto) {
      const tl = lado.clone(); tl.repeat.set(3, n); tl.needsUpdate = true;
      const mats = [
        new THREE.MeshStandardMaterial({ map: tl, roughness: 0.9 }),
        new THREE.MeshStandardMaterial({ map: tapa, roughness: 0.9 }),
        new THREE.MeshStandardMaterial({ color: 0x111111 }),
      ];
      const geo = new THREE.CylinderGeometry(0.29, 0.29, n * H, 14, 1, false);
      geo.translate(0, n * H / 2, 0);
      const im = new THREE.InstancedMesh(geo, mats, arr.length);
      arr.forEach((t, i) => {
        e.set(0, Math.random() * 6.28, 0); q.setFromEuler(e);
        m4.compose(w2t(t[0], t[1]), q, sc);
        im.setMatrixAt(i, m4);
        im.setColorAt(i, colores[t[2]]);
      });
      im.castShadow = true; im.receiveShadow = true;
      this.scene.add(im);
    }
  }

  portico() {
    const [a, b] = this.pista.meta;
    const ax = a[0], ay = a[1], bx = b[0], by = b[1];
    const dx = bx - ax, dy = by - ay, l = Math.hypot(dx, dy);
    const ux = dx / l, uy = dy / l;
    const p1 = [ax - ux * 0.6, ay - uy * 0.6], p2 = [bx + ux * 0.6, by + uy * 0.6];
    const metal = new THREE.MeshStandardMaterial({ color: 0xe6e6e6, metalness: 0.6, roughness: 0.35 });
    const H = 4.2;
    for (const p of [p1, p2]) {
      const c = new THREE.Mesh(new THREE.BoxGeometry(0.25, H, 0.25), metal);
      c.position.copy(w2t(p[0], p[1], H / 2)); c.castShadow = true; this.scene.add(c);
    }
    const L = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const cartel = texturaCanvas(1024, 128, (c, w, h) => {
      const n = 32, sz = w / n;
      for (let i = 0; i < n; i++) for (let j = 0; j < 4; j++) { c.fillStyle = (i + j) % 2 ? '#111' : '#fff'; c.fillRect(i * sz, j * h / 4, sz, h / 4); }
      c.fillStyle = 'rgba(10,10,10,0.85)'; c.fillRect(w * 0.3, 10, w * 0.4, h - 20);
      c.fillStyle = '#ffcf33'; c.font = 'bold 80px Segoe UI, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText('META', w / 2, h / 2 + 4);
    });
    const banner = new THREE.Mesh(new THREE.BoxGeometry(L, 0.8, 0.12), [metal, metal, metal, metal,
      new THREE.MeshStandardMaterial({ map: cartel }), new THREE.MeshStandardMaterial({ map: cartel })]);
    const mid = w2t((p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2, H - 0.3);
    banner.position.copy(mid);
    banner.rotation.y = Math.atan2(p2[1] - p1[1], p2[0] - p1[0]);
    banner.castShadow = true;
    this.scene.add(banner);
  }
}
