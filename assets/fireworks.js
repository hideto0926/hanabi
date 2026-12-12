// 背景の花火（three.js）。
//
// このサイトの言いたいこと＝「光が先、音があと」をそのまま背景でやる。
//   ① 火の玉が上がる → ② 開く（光の粒） → ③ **少し遅れて**音の輪が広がる
// 遅れは距離ぶん（画面の下＝近い、上＝遠い）に変えてあるので、
// 高いところで開いた花火ほど、輪が遅れて出る。
//
// 文字の邪魔をしないよう、粒は加算合成で薄く、数も控えめ。
// 動きを減らす設定（prefers-reduced-motion）のときは動かさない。

import * as THREE from "./three.module.min.js";

const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
if (!reduced) start();

function start() {
  const canvas = document.createElement("canvas");
  canvas.id = "bg-fireworks";
  document.body.prepend(canvas);

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: false });
  } catch {
    canvas.remove();                       // WebGL が無い端末では、地のグラデーションだけ
    return;
  }
  renderer.setClearAlpha(0);

  const scene = new THREE.Scene();
  // 画面のピクセルをそのまま座標に使う（左下が原点）。物理も px で考える。
  let W = 0, H = 0;
  const camera = new THREE.OrthographicCamera(0, 1, 1, 0, -10, 10);

  // ---- 粒（火花と、上がっていく火の玉）----
  const MAX = 3000;
  const positions = new Float32Array(MAX * 3);
  const colors = new Float32Array(MAX * 3);
  const sizes = new Float32Array(MAX);
  const alphas = new Float32Array(MAX);
  const vx = new Float32Array(MAX);
  const vy = new Float32Array(MAX);
  const life = new Float32Array(MAX);      // 残り(秒)
  const maxLife = new Float32Array(MAX);
  const drag = new Float32Array(MAX);
  let cursor = 0;

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute("size", new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute("alpha", new THREE.BufferAttribute(alphas, 1));

  const sparkTexture = makeSparkTexture();
  const points = new THREE.Points(
    geometry,
    new THREE.ShaderMaterial({
      uniforms: { map: { value: sparkTexture } },
      vertexShader: `
        attribute float size;
        attribute float alpha;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vColor = color;
          vAlpha = alpha;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = size;
        }`,
      fragmentShader: `
        uniform sampler2D map;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          // 加算合成なので、明るさは rgb に掛けて a は 1 のまま
          //（vec4 全体に掛けると alpha が二重にかかって暗くなる）。
          vec4 t = texture2D(map, gl_PointCoord);
          gl_FragColor = vec4(vColor * t.a * vAlpha, 1.0);
        }`,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexColors: true,
    })
  );
  points.frustumCulled = false;
  scene.add(points);

  // ---- 音の輪（開いたあと、遅れて広がる）----
  const RINGS = 6;
  const ringGeometry = new THREE.RingGeometry(0.97, 1, 96);
  const rings = [];
  for (let i = 0; i < RINGS; i++) {
    const mesh = new THREE.Mesh(
      ringGeometry,
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(0.35, 0.78, 0.86),   // アプリと同じ音の青
        transparent: true,
        opacity: 0,
        depthTest: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      })
    );
    mesh.visible = false;
    scene.add(mesh);
    rings.push({ mesh, wait: 0, age: 0, span: 0, radius: 0 });
  }

  // 光の色（金・桃・青紫）。写真の花火に寄せてある。
  const PALETTE = [
    [1.0, 0.80, 0.42],
    [1.0, 0.62, 0.30],
    [0.86, 0.62, 1.0],
    [0.55, 0.80, 1.0],
    [1.0, 0.96, 0.86],
  ];

  function spawn(x, y, r, g, b, size, speed, dir, ttl, dragK) {
    const i = cursor;
    cursor = (cursor + 1) % MAX;
    positions[i * 3] = x;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = 0;
    colors[i * 3] = r; colors[i * 3 + 1] = g; colors[i * 3 + 2] = b;
    sizes[i] = size;
    alphas[i] = 1;
    vx[i] = Math.cos(dir) * speed;
    vy[i] = Math.sin(dir) * speed;
    life[i] = ttl;
    maxLife[i] = ttl;
    drag[i] = dragK;
  }

  // 上がっていく火の玉。てっぺんで開く。
  const shells = [];
  function launch() {
    const x = W * (0.08 + Math.random() * 0.84);
    const topY = H * (0.45 + Math.random() * 0.42);
    shells.push({ x, y: -20, vy: (topY + 20) / 1.15, top: topY, trail: 0 });
  }

  // 開く：光の粒をまき、そのあと「音の輪」を予約する。
  function burst(x, y) {
    const hue = PALETTE[(Math.random() * PALETTE.length) | 0];
    const count = 150 + ((Math.random() * 90) | 0);
    const speed = 110 + Math.random() * 90;
    for (let i = 0; i < count; i++) {
      const dir = Math.random() * Math.PI * 2;
      const s = speed * (0.35 + Math.random() * 0.65);
      const tint = 0.75 + Math.random() * 0.35;
      spawn(x, y, hue[0] * tint, hue[1] * tint, hue[2] * tint,
            3.2 + Math.random() * 5, s, dir, 1.8 + Math.random() * 1.8, 0.68);
    }

    // 距離が遠い（画面の上ほど遠い）と、音は遅れて届く。アプリと同じ考え方。
    const far = y / Math.max(H, 1);
    const ring = rings.find((r) => !r.mesh.visible);
    if (ring) {
      ring.mesh.position.set(x, y, 0);
      ring.mesh.visible = true;
      ring.wait = 0.35 + far * 0.9;        // ← 光ってから音が来るまで
      ring.age = 0;
      ring.span = 1.5;
      ring.radius = Math.max(W, H) * (0.22 + Math.random() * 0.12);
      ring.mesh.material.opacity = 0;
    }
  }

  function resize() {
    W = window.innerWidth;
    H = window.innerHeight;
    camera.left = 0; camera.right = W; camera.top = H; camera.bottom = 0;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(W, H, false);
  }
  window.addEventListener("resize", resize);
  resize();

  let last = performance.now();
  let next = 0.6;                          // 次に上げるまでの秒数
  let running = true;
  document.addEventListener("visibilitychange", () => {
    running = !document.hidden;
    last = performance.now();              // 戻ってきたときに飛ばさない
    if (running) requestAnimationFrame(tick);
  });

  function tick(now) {
    if (!running) return;
    requestAnimationFrame(tick);
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;

    // 打ち上げ
    next -= dt;
    if (next <= 0 && shells.length < 3) {
      launch();
      next = 1.0 + Math.random() * 2.0;
    }

    // 上がっていく火の玉（尾を引く）
    for (let i = shells.length - 1; i >= 0; i--) {
      const s = shells[i];
      s.y += s.vy * dt;
      s.vy -= 120 * dt;
      s.trail -= dt;
      if (s.trail <= 0) {
        s.trail = 0.02;
        spawn(s.x + (Math.random() - 0.5) * 3, s.y, 1, 0.82, 0.5,
              3 + Math.random() * 2.5, 8, Math.random() * Math.PI * 2, 0.55, 0.9);
      }
      if (s.y >= s.top || s.vy <= 0) {
        burst(s.x, s.y);
        shells.splice(i, 1);
      }
    }

    // 火花：重力と空気の抵抗で落ちながら消える
    for (let i = 0; i < MAX; i++) {
      if (life[i] <= 0) { if (alphas[i] !== 0) alphas[i] = 0; continue; }
      life[i] -= dt;
      const k = Math.pow(drag[i], dt * 60 / 60 * 6);
      vx[i] *= k;
      vy[i] = vy[i] * k - 42 * dt;
      positions[i * 3] += vx[i] * dt;
      positions[i * 3 + 1] += vy[i] * dt;
      const t = Math.max(life[i], 0) / maxLife[i];
      // 文字より前に出ないよう、全体に少し抑えてある。
      alphas[i] = 0.85 * t * (0.62 + 0.38 * Math.sin(t * 34));   // 終わりぎわに瞬く
    }
    geometry.attributes.position.needsUpdate = true;
    geometry.attributes.alpha.needsUpdate = true;
    geometry.attributes.color.needsUpdate = true;
    geometry.attributes.size.needsUpdate = true;

    // 音の輪：待ってから、広がって薄くなる
    for (const ring of rings) {
      if (!ring.mesh.visible) continue;
      if (ring.wait > 0) { ring.wait -= dt; continue; }
      ring.age += dt;
      const t = ring.age / ring.span;
      if (t >= 1) { ring.mesh.visible = false; continue; }
      const r = ring.radius * (0.06 + t * 0.94);
      ring.mesh.scale.set(r, r, 1);
      ring.mesh.material.opacity = 0.4 * (1 - t) * (1 - t);
    }

    renderer.render(scene, camera);
  }
  requestAnimationFrame(tick);
}

// 粒の絵（中心が明るい丸）。画像を持たずにその場で作る。
function makeSparkTexture() {
  const size = 64;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d");
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.25, "rgba(255,255,255,0.85)");
  grad.addColorStop(0.6, "rgba(255,255,255,0.18)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(c);
  texture.needsUpdate = true;
  return texture;
}
