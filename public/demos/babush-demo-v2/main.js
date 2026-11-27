import { registerShaders } from './shaders.js';
import { Score } from './audio.js';

const B = window.BABYLON;
registerShaders(B);
const V3 = (x, y, z) => new B.Vector3(x, y, z);
const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (t) => Math.min(1, Math.max(0, t));
const smooth = (a, b, t) => { const x = clamp01((t - a) / (b - a)); return x * x * (3 - 2 * x); };
const lerpV = (a, b, t) => V3(lerp(a.x, b.x, t), lerp(a.y, b.y, t), lerp(a.z, b.z, t));

// deterministic random so the city is the same every run
let seed = 1337;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const rr = (a, b) => a + (b - a) * rnd();
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];

const canvas = document.getElementById('c');
const engine = new B.Engine(canvas, true, { stencil: false, antialias: false }, false);
engine.setHardwareScalingLevel(1 / Math.min(window.devicePixelRatio || 1, 1.5));
const scene = new B.Scene(engine);
scene.clearColor = new B.Color4(0, 0, 0, 1);
scene.skipPointerMovePicking = true;
try { await Promise.race([document.fonts.load('100px "Russo One"'), new Promise((r) => setTimeout(r, 2500))]); } catch { }

const FOG = new B.Color3(0.05, 0.055, 0.08);
const state = { fogDensity: 0.014, time: 0, spots: new Float32Array(12), spotCols: new Float32Array(12) };

// ---------------- extra small shaders ----------------
B.Effect.ShadersStore.shadowFragmentShader = `
precision highp float; varying vec2 vUV;
void main(){ float d = length((vUV-.5)*2.); gl_FragColor = vec4(0.,0.,0., .62*smoothstep(1.,.1,d)); }`;
B.Effect.ShadersStore.raysFragmentShader = `
precision highp float; varying vec2 vUV;
uniform sampler2D textureSampler; uniform vec2 lightPos; uniform float weight;
void main(){
  vec3 base = texture2D(textureSampler, vUV).rgb;
  if (weight <= 0.001) { gl_FragColor = vec4(base,1.); return; }
  vec2 dir = (vUV - lightPos) / 48.;
  vec2 p = vUV; float dec = 1.; vec3 acc = vec3(0.);
  for (int i=0;i<48;i++){ p -= dir; vec3 s = texture2D(textureSampler, p).rgb;
    float l = max(s.r*.8 + s.g*.2 - .55, 0.); acc += vec3(l) * dec; dec *= .962; }
  gl_FragColor = vec4(base + acc * weight * vec3(1., .28, .18) * .55, 1.);
}`;

// ---------------- material factory ----------------
const LIT = [];
const BASE_U = ['world', 'viewProjection', 'camPos', 'fogDensity', 'fogColor', 'time', 'spotPos', 'spotCol'];
function shaderMat(name, frag, { uniforms = [], samplers = [], vertex = 'basic', alpha = false, lit = true } = {}) {
  const m = new B.ShaderMaterial(name, scene, { vertex, fragment: frag }, {
    attributes: ['position', 'normal', 'uv'],
    uniforms: [...BASE_U, ...uniforms],
    samplers,
    needAlphaBlending: alpha,
  });
  if (lit) LIT.push(m);
  return m;
}
function emisMat(name, color, intensity, { flicker = 0, tex = null, seedV = 0, fogMul = 0.55 } = {}) {
  const m = shaderMat(name, 'emis', { uniforms: ['color', 'intensity', 'flicker', 'useTex', 'seed', 'fogMul'], samplers: ['tex'], alpha: !!tex });
  m.setColor3('color', color); m.setFloat('intensity', intensity); m.setFloat('flicker', flicker);
  m.setFloat('useTex', tex ? 1 : 0); m.setFloat('seed', seedV); m.setFloat('fogMul', fogMul);
  if (tex) { m.setTexture('tex', tex); m.alphaMode = B.Engine.ALPHA_ADD; m.backFaceCulling = false; m.disableDepthWrite = true; }
  return m;
}
function propMat(name, albedo, { rust = 0, tex = null } = {}) {
  const m = shaderMat(name, 'prop', { uniforms: ['albedo', 'useTex', 'rust'], samplers: ['tex'] });
  m.setColor3('albedo', albedo); m.setFloat('rust', rust); m.setFloat('useTex', tex ? 1 : 0);
  if (tex) m.setTexture('tex', tex);
  m.backFaceCulling = false;
  return m;
}
function spriteMat(name, url, { rim = 0.5, tint = new B.Color3(0, 0, 0) } = {}) {
  const m = shaderMat(name, 'sprite', { uniforms: ['rim', 'tint', 'keyGreen'], samplers: ['tex'] });
  const t = typeof url === 'string' ? new B.Texture(url, scene, false, true) : url;
  t.wrapU = t.wrapV = B.Texture.CLAMP_ADDRESSMODE;
  m.setTexture('tex', t); m.setFloat('rim', rim); m.setColor3('tint', tint); m.setFloat('keyGreen', 0);
  m.backFaceCulling = false;
  return m;
}

const merge = (arr, name) => { const m = B.Mesh.MergeMeshes(arr, true, true); m.name = name; m.freezeWorldMatrix(); return m; };
const box = (w, h, d, x, y, z) => { const b = B.MeshBuilder.CreateBox('b', { width: w, height: h, depth: d }, scene); b.position.set(x, y, z); return b; };

// ---------------- text textures ----------------
function neonText(text, color, w = 1024, h = 256, font = 'Russo One') {
  const dt = new B.DynamicTexture('t_' + text, { width: w, height: h }, scene, true);
  const ctx = dt.getContext();
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
  let size = h * 0.62;
  ctx.font = `${size}px "${font}", "Arial Black", sans-serif`;
  while (ctx.measureText(text).width > w * 0.9) { size *= 0.94; ctx.font = `${size}px "${font}", "Arial Black", sans-serif`; }
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const [blur, a] of [[40, 0.9], [18, 1]]) { ctx.shadowColor = color; ctx.shadowBlur = blur; ctx.fillStyle = color; ctx.globalAlpha = a; ctx.fillText(text, w / 2, h / 2); }
  ctx.shadowBlur = 6; ctx.shadowColor = '#fff'; ctx.fillStyle = '#fff'; ctx.globalAlpha = 0.85;
  ctx.font = `${size}px "${font}", "Arial Black", sans-serif`;
  ctx.lineWidth = size * 0.04; ctx.strokeStyle = '#fff'; ctx.strokeText(text, w / 2, h / 2);
  dt.update(true);
  return dt;
}
function graffiti(text) {
  const w = 1024, h = 400;
  const dt = new B.DynamicTexture('g_' + text, { width: w, height: h }, scene, true);
  dt.hasAlpha = true;
  const ctx = dt.getContext();
  ctx.clearRect(0, 0, w, h);
  ctx.font = `bold 190px "Russo One", sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.save(); ctx.translate(w / 2, h / 2); ctx.rotate(-0.08);
  ctx.fillStyle = '#111'; ctx.fillText(text, 0, 0);
  for (let i = 0; i < 40; i++) { ctx.fillRect(rr(-380, 380), rr(40, 140), 4, rr(20, 90)); } // drips
  ctx.restore();
  dt.update(true);
  return dt;
}
function radialTex(name, inner = 'rgba(255,255,255,1)', outer = 'rgba(255,255,255,0)', size = 64) {
  const dt = new B.DynamicTexture(name, size, scene, true);
  const ctx = dt.getContext();
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, inner); g.addColorStop(1, outer);
  ctx.fillStyle = g; ctx.fillRect(0, 0, size, size);
  dt.hasAlpha = true; dt.update(true);
  return dt;
}
function garageDoorTex() {
  const dt = new B.DynamicTexture('gdoor', { width: 256, height: 256 }, scene, true);
  const ctx = dt.getContext();
  ctx.fillStyle = '#8a8f86'; ctx.fillRect(0, 0, 256, 256);
  for (let x = 0; x < 256; x += 10) { ctx.fillStyle = x % 20 ? '#6b706a' : '#a3a89f'; ctx.fillRect(x, 0, 4, 256); }
  ctx.fillStyle = '#3a3b38'; ctx.fillRect(126, 0, 4, 256);
  ctx.fillStyle = '#222'; ctx.fillRect(100, 140, 8, 16); ctx.fillRect(150, 140, 8, 16);
  ctx.font = 'bold 34px sans-serif'; ctx.fillStyle = '#e8e2d0'; ctx.fillText('№' + 17, 20, 50);
  dt.update(true);
  return dt;
}

// ---------------- build the world ----------------
const facadeMat = shaderMat('facade', 'facade', { uniforms: ['windowBoost'] });
facadeMat.setFloat('windowBoost', 2.6);
const concreteMat = propMat('concrete', new B.Color3(0.42, 0.41, 0.39));
const darkMat = propMat('dark', new B.Color3(0.08, 0.08, 0.09));

const blocks = [], extras = [];
function addBlock(x, z, w, d, floors) {
  const h = floors * 2.8 + 0.6;
  blocks.push(box(w, h, d, x, h / 2, z));
  return h;
}
function fillRow(x0, x1, zFront, dir, { floorsSet = [5, 5, 9, 9, 9, 12, 16], gap = [8, 18], balconies = false, roofStuff = true } = {}) {
  let x = x0;
  while (x < x1) {
    const w = Math.min(rr(34, 74), x1 - x);
    if (w < 14) break;
    const floors = pick(floorsSet);
    const d = 12;
    const zc = zFront + dir * d / 2;
    const h = addBlock(x + w / 2, zc, w, d, floors);
    if (balconies) addBalconies(x, x + w, zFront, dir, floors);
    if (roofStuff) {
      extras.push(box(4, 2.5, 4, x + w * rr(0.2, 0.8), h + 1.25, zc));
      if (rnd() < 0.5) extras.push(box(0.12, 6, 0.12, x + w * rr(0.1, 0.9), h + 3, zc + rr(-3, 3)));
    }
    x += w + rr(gap[0], gap[1]);
  }
}
function addBalconies(x0, x1, zFront, dir, floors) {
  for (let k = Math.ceil(x0 / 3.2); k < Math.floor(x1 / 3.2) - 1; k++) {
    for (let f = 1; f < floors; f++) {
      if (rnd() < 0.16) extras.push(box(2.7, 1.1, 1.0, (k + 0.5) * 3.2, f * 2.8 + 0.55, zFront - dir * 0.5));
    }
  }
}

// street frontage (right side faces -z at z=9, left side faces +z at z=-30)
seed = 7;
fillRow(-260, -14, 9, 1, { balconies: true });
addBlock(27, 15, 66, 12, 9); addBalconies(-6, 60, 9, 1, 9);          // hero block A: mosaic + pod'ezd
fillRow(112, 112 + 70, 9, 1, { floorsSet: [9], balconies: true });   // hero block B: montage
fillRow(190, 560, 9, 1, { balconies: true });
fillRow(-260, 560, -30, -1, { balconies: true });
// behind garages
fillRow(62, 110, 30, 1, { floorsSet: [9, 12] });
// deeper rows: the city
for (const zr of [44, 82, 120, 160, 205, 250, 300, 350]) fillRow(-500 + rr(0, 40), 1000, zr, 1, { gap: [14, 40], roofStuff: false });
for (const zr of [-66, -104, -144, -186, -230, -280, -330]) fillRow(-500 + rr(0, 40), 1000, zr, -1, { gap: [14, 40], roofStuff: false });
for (const xr of [-560, -620]) for (let z = -350; z < 350; z += rr(50, 90)) addBlock(xr, z, 14, rr(40, 70), pick([9, 12, 16]));

// Gigakhrushch: impossible megablocks to the horizon
for (let i = 0; i < 170; i++) {
  const a = rr(-Math.PI, Math.PI), r = rr(480, 3200);
  const x = Math.cos(a) * r + 400, z = Math.sin(a) * r;
  if (Math.abs(z) < 60 && x > 0) continue; // keep the avenue open
  const w = rr(60, 280), d = rr(40, 200), floors = Math.floor(rr(40, 260));
  const h = addBlock(x, z, w, d, floors);
  if (rnd() < 0.45) { const f2 = Math.floor(rr(20, 90)); const h2 = f2 * 2.8; blocks.push(box(w * rr(0.4, 0.7), h2, d * rr(0.4, 0.8), x + rr(-20, 20), h + h2 / 2, z)); }
}
// the avenue of giants leading to the star
for (let x = 650; x < 1350; x += rr(90, 140)) {
  for (const s of [-1, 1]) addBlock(x, s * rr(90, 140), rr(60, 110), rr(60, 120), Math.floor(rr(60, 160)));
}
// skyways
for (let i = 0; i < 9; i++) blocks.push(box(rr(18, 30), rr(9, 14), rr(240, 420), rr(700, 1300), rr(140, 380), rr(-40, 40)));
// hero megablock with the star
const STAR_C = V3(1500, 905, 0);
addBlock(1500, 0, 260, 260, 250);
blocks.push(box(140, 140, 140, 1500, 700.6 + 70, 0));
blocks.push(box(30, 60, 30, 1500, 840 + 30, 0));

// ground-floor pod'ezd, garages, props
// pod'ezd at x=40
extras.push(box(3.4, 0.18, 1.7, 40, 2.75, 8.15));
extras.push(box(3.6, 0.3, 1.8, 40, 0.15, 8.1));
const benchSeat = box(2.2, 0.08, 0.45, 36.5, 0.46, 7.4); extras.push(benchSeat);
extras.push(box(0.08, 0.46, 0.4, 35.6, 0.23, 7.4), box(0.08, 0.46, 0.4, 37.4, 0.23, 7.4));
extras.push(box(0.6, 0.9, 0.6, 43.8, 0.45, 7.6)); // urn
const door = box(1.4, 2.3, 0.12, 40, 1.15, 8.95);
const doorMat = propMat('door', new B.Color3(0.2, 0.12, 0.07)); door.material = doorMat;
// second stairwell (the Obama incident)
extras.push(box(3.4, 0.18, 1.7, 55, 2.75, 8.15), box(3.6, 0.3, 1.8, 55, 0.15, 8.1));
const door2 = box(1.4, 2.3, 0.12, 55, 1.15, 8.95); door2.material = doorMat;
B.Effect.ShadersStore.puddleFragmentShader = `
precision highp float; varying vec2 vUV; uniform float time;
void main(){ vec2 q=(vUV-.5)*2.; float d=length(q*vec2(1.,1.+.25*sin(atan(q.y,q.x)*3.)));
  float a=smoothstep(1.,.75,d); gl_FragColor=vec4(vec3(.5,.42,.08)*(.6+.4*sin(d*30.-time*2.)), a*.5); }`;
const puddle = B.MeshBuilder.CreateDisc('puddle', { radius: 0.9, tessellation: 24 }, scene);
puddle.rotation.x = Math.PI / 2; puddle.position.set(55.4, 0.31, 7.8);
const puddleMat = new B.ShaderMaterial('puddleM', scene, { vertex: 'basic', fragment: 'puddle' }, { attributes: ['position', 'normal', 'uv'], uniforms: ['world', 'viewProjection', 'time'], needAlphaBlending: true });
puddleMat.disableDepthWrite = true; puddle.material = puddleMat;
// garages x 70..102
const garages = [];
for (let i = 0; i < 10; i++) garages.push(box(3.15, 2.6, 6, 70 + i * 3.25, 1.3, 10));
const garageM = merge(garages, 'garages');
garageM.material = propMat('garage', new B.Color3(0.3, 0.33, 0.3), { rust: 0.7 });
const doors = [];
for (let i = 0; i < 10; i++) { const p = B.MeshBuilder.CreatePlane('gd', { width: 2.7, height: 2.2 }, scene); p.position.set(70 + i * 3.25, 1.12, 6.97); doors.push(p); }
const doorsM = merge(doors, 'gdoors');
doorsM.material = propMat('gdoorMat', new B.Color3(0.75, 0.8, 0.74), { rust: 0.55, tex: garageDoorTex() });

const blocksM = merge(blocks, 'blocks'); blocksM.material = facadeMat;
const extrasM = merge(extras, 'extras'); extrasM.material = concreteMat;

// street lamps every 25 m on the road edge (matches lampLight() in the shader)
const poles = [], heads = [], cones = [];
for (let k = -10; k <= 22; k++) {
  const x = k * 25;
  const pole = B.MeshBuilder.CreateCylinder('p', { height: 7.6, diameterTop: 0.1, diameterBottom: 0.22, tessellation: 8 }, scene);
  pole.position.set(x, 3.8, -4.9); poles.push(pole);
  poles.push(box(0.08, 0.08, 1.0, x, 7.45, -4.45));
  heads.push(box(0.55, 0.16, 0.32, x, 7.3, -4.2));
  const c = B.MeshBuilder.CreateCylinder('cone', { height: 7.2, diameterTop: 0.4, diameterBottom: 7.5, tessellation: 24, cap: B.Mesh.NO_CAP }, scene);
  c.position.set(x, 3.6, -4.2); cones.push(c);
}
// sagging wires between poles
for (let k = -10; k < 22; k++) {
  const path = [];
  for (let i = 0; i <= 12; i++) { const t = i / 12; path.push(V3(k * 25 + t * 25, 7.55 - Math.sin(t * Math.PI) * 0.9, -5.0)); }
  poles.push(B.MeshBuilder.CreateTube('w', { path, radius: 0.018, tessellation: 4 }, scene));
}
merge(poles, 'poles').material = darkMat;
merge(heads, 'heads').material = emisMat('lampHead', new B.Color3(1, 0.6, 0.25), 9);
const coneMat = shaderMat('cone', 'cone', { uniforms: ['color', 'apexY', 'height'], alpha: true });
coneMat.setColor3('color', new B.Color3(1, 0.55, 0.2)); coneMat.setFloat('apexY', 7.2); coneMat.setFloat('height', 7.2);
coneMat.alphaMode = B.Engine.ALPHA_ADD; coneMat.backFaceCulling = false; coneMat.disableDepthWrite = true;
const conesM = merge(cones, 'cones'); conesM.material = coneMat;

// birches
const birchMat = shaderMat('birch', 'birch');
const birchParts = [];
function birch(x, z, h) {
  const root = new B.TransformNode('birch', scene);
  root.position.set(x, 0, z);
  root.rotation.set(rr(-0.06, 0.06), rr(0, 6.28), rr(-0.06, 0.06));
  const trunk = B.MeshBuilder.CreateCylinder('t', { height: h, diameterTop: 0.05, diameterBottom: rr(0.22, 0.34), tessellation: 10 }, scene);
  trunk.position.y = h / 2; trunk.parent = root; birchParts.push(trunk);
  const nb = Math.floor(rr(10, 18));
  for (let i = 0; i < nb; i++) {
    const y0 = rr(h * 0.35, h * 0.92), L = rr(1.0, 3.2) * (1.1 - y0 / h);
    const br = B.MeshBuilder.CreateCylinder('br', { height: L, diameterTop: 0.01, diameterBottom: 0.06, tessellation: 5 }, scene);
    br.setPivotPoint(V3(0, -L / 2, 0));
    br.position.set(0, y0 + L / 2, 0);
    br.rotation.set(rr(0.4, 1.0), 0, 0);
    const pivot = new B.TransformNode('pv', scene); pivot.parent = root; pivot.rotation.y = rr(0, 6.28);
    br.parent = pivot; birchParts.push(br);
    // drooping twigs
    for (let j = 0; j < 3; j++) {
      const tl = rr(0.6, 1.4);
      const tw = B.MeshBuilder.CreateCylinder('tw', { height: tl, diameterTop: 0.005, diameterBottom: 0.015, tessellation: 3 }, scene);
      tw.parent = br; tw.position.y = L * rr(0.0, 0.45); tw.rotation.set(rr(2.2, 2.9), rr(0, 6.28), 0);
      tw.setPivotPoint(V3(0, tl / 2, 0));
      birchParts.push(tw);
    }
  }
}
seed = 99;
for (let i = 0; i < 14; i++) birch(rr(-18, 30), rr(2.2, 7.2), rr(8, 13));
for (let i = 0; i < 5; i++) birch(-8 + i * 7 + rr(-1.5, 1.5), rr(-3.9, -3.2), rr(9, 13));   // foreground parallax trees
for (let i = 0; i < 10; i++) birch(rr(110, 190), rr(2.5, 7), rr(8, 12));
for (let i = 0; i < 12; i++) birch(rr(-200, 500), rr(-28, -22), rr(8, 12));
birchParts.forEach((m) => m.computeWorldMatrix(true));
merge(birchParts, 'birches').material = birchMat;

// mosaic, signs, graffiti
const mosaicTex = new B.Texture('assets/mosaic_c.jpg', scene);
const mosaic = B.MeshBuilder.CreatePlane('mosaic', { size: 7.2 }, scene);
mosaic.position.set(14, 5.0, 8.9);
mosaic.material = propMat('mosaicMat', new B.Color3(1.15, 1.1, 1.05), { tex: mosaicTex });

const signs = [];
function sign(text, color, w, h, x, y, z, { flicker = 0, rotY = 0, intensity = 4, fogMul = 0.55 } = {}) {
  const p = B.MeshBuilder.CreatePlane('sign', { width: w, height: h }, scene);
  p.position.set(x, y, z); p.rotation.y = rotY;
  p.material = emisMat('sign_' + text, new B.Color3(1, 1, 1), intensity, { flicker, tex: neonText(text, color), seedV: rnd() * 10, fogMul });
  signs.push(p);
  return p;
}

const gTex = graffiti('ЦОЙ ЖИВ');
const graf = B.MeshBuilder.CreatePlane('graf', { width: 2.6, height: 1.0 }, scene);
graf.position.set(46.5, 1.45, 8.93);
graf.material = spriteMat('grafMat', gTex, { rim: 0 });

// neon star
function starPath(R) {
  const pts = [];
  for (let i = 0; i <= 10; i++) { const a = Math.PI / 2 + i * Math.PI / 5; const r = i % 2 ? R * 0.4 : R; pts.push(V3(0, Math.sin(a) * r, Math.cos(a) * r)); }
  return pts;
}
const star = B.MeshBuilder.CreateTube('star', { path: starPath(48), radius: 2.0, tessellation: 8 }, scene);
star.position.copyFrom(STAR_C);
star.material = emisMat('starMat', new B.Color3(1, 0.08, 0.04), 18, { fogMul: 0.08 });
const starFill = B.MeshBuilder.CreateDisc('starFill', { radius: 30, tessellation: 5 }, scene);
starFill.position.copyFrom(STAR_C); starFill.rotation.y = -Math.PI / 2; starFill.rotation.z = Math.PI / 2; starFill.position.x -= 1;
starFill.material = emisMat('starFillMat', new B.Color3(1, 0.05, 0.02), 4, { fogMul: 0.08 });
starFill.material.backFaceCulling = false;
// aviation lights on giants
const blinkers = [];
for (let i = 0; i < 40; i++) { const s = B.MeshBuilder.CreateSphere('bl', { diameter: 4, segments: 4 }, scene); s.position.set(rr(500, 2500), rr(300, 760), rr(-1500, 1500)); blinkers.push(s); }
merge(blinkers, 'blinkers').material = emisMat('blink', new B.Color3(1, 0.05, 0.05), 14, { flicker: 1, seedV: 3, fogMul: 0.15 });

// pod'ezd bulb (flickering)
const bulb = B.MeshBuilder.CreateSphere('bulb', { diameter: 0.16, segments: 6 }, scene);
bulb.position.set(40, 2.55, 8.75);
bulb.material = emisMat('bulbMat', new B.Color3(1, 0.75, 0.4), 14, { flicker: 0.9, seedV: 1 });
// garage fluorescent tube
const tube = box(1.3, 0.07, 0.07, 84, 2.45, 6.85);
tube.material = emisMat('tubeMat', new B.Color3(0.45, 1, 0.55), 10, { flicker: 0.75, seedV: 5 });

// sky
const sky = B.MeshBuilder.CreateSphere('sky', { diameter: 16000, segments: 24, sideOrientation: B.Mesh.BACKSIDE }, scene);
sky.infiniteDistance = true;
const skyMat = shaderMat('sky', 'sky', { uniforms: ['moonDir'] });
skyMat.setVector3('moonDir', V3(0.55, 0.32, 0.75).normalize());
skyMat.disableDepthWrite = true;
sky.material = skyMat;

// wet ground with planar reflection
const ground = B.MeshBuilder.CreateGround('ground', { width: 9000, height: 9000 }, scene);
const mirror = new B.MirrorTexture('mirror', { ratio: 0.5 }, scene, false, B.Constants.TEXTURETYPE_HALF_FLOAT);
mirror.mirrorPlane = new B.Plane(0, -1, 0, 0);
mirror.adaptiveBlurKernel = 12;
const groundMat = shaderMat('ground', 'ground', { vertex: 'ground', samplers: ['mirror'] });
groundMat.setTexture('mirror', mirror);
ground.material = groundMat;

// ---------------- characters ----------------
function makeSprite(name, mat, w, h) {
  const p = B.MeshBuilder.CreatePlane(name, { width: 1, height: 1 }, scene);
  p.bakeTransformIntoVertices(B.Matrix.Translation(0, 0.5, 0));
  p.scaling.set(w, h, 1);
  p.billboardMode = B.Mesh.BILLBOARDMODE_Y;
  p.material = mat;
  const sh = B.MeshBuilder.CreatePlane(name + '_sh', { width: w * 1.1, height: w * 0.55 }, scene);
  sh.rotation.x = Math.PI / 2; sh.position.y = 0.012;
  const shm = new B.ShaderMaterial('sh', scene, { vertex: 'basic', fragment: 'shadow' }, { attributes: ['position', 'normal', 'uv'], uniforms: ['world', 'viewProjection'], needAlphaBlending: true });
  shm.disableDepthWrite = true;
  sh.material = shm;
  return { mesh: p, shadow: sh, w, h };
}
function loadTex(url) { const t = new B.Texture(url, scene, false, true); t.wrapU = t.wrapV = B.Texture.CLAMP_ADDRESSMODE; return t; }
// name: [textures, height (m), home {x, z, y}, hidden by default]
const CAST = {
  baba: [[0, 1, 2].map((i) => `assets/baba_${i}.png`), 1.5, { x: 0, z: 0 }, false, 0.7],
  girls: [['assets/girls_c.png'], 1.9, { x: 42.6, z: 7.5 }, false, 0.6],
  junk: [['assets/junkies_c.png'], 1.2, { x: 84.2, z: 5.3 }, false, 0.5],
  steve: [['assets/steve_0.png', 'assets/steve_1.png'], 1.82, { x: 56.6, z: 7.2 }, true, 0.6],
  dvornik: [['assets/dvornik.png'], 1.78, { x: 21.8, z: 2.0 }, false, 0.6],
  cop: [['assets/cop.png'], 1.86, { x: 106, z: -2.4 }, false, 0.6],
  cat: [['assets/cat.png'], 0.42, { x: 36.2, z: 7.35, y: 0.5 }, false, 0.4],
};
const actors = {};
for (const [name, [urls, h, home, hidden, rim]] of Object.entries(CAST)) {
  const tex = urls.map(loadTex);
  const mat = spriteMat(name + 'M', tex[0], { rim, tint: new B.Color3(0.04, 0.035, 0.03) });
  const sp = makeSprite(name, mat, h * 0.7, h);
  actors[name] = { ...sp, tex, mat, h, home, hidden };
}
const baba = actors.baba;

// neon signs
sign('САУНА 24', '#ff3ccf', 3.2, 0.8, 42.6, 3.7, 8.88, { flicker: 0.25, intensity: 5 });
sign('ПРОДУКТЫ', '#39d7ff', 5.5, 1.3, 2, 3.6, 8.88, { intensity: 4 });
sign('СЛАВА ТРУДУ', '#ff2a14', 26, 5, 27, 29.5, 9.2, { intensity: 6 });
sign('ГАСТРОНОМ', '#7dff8a', 7, 1.6, 140, 3.6, 8.88, { flicker: 0.15, intensity: 4 });
sign('МИРУ — МИР', '#ff2a14', 30, 6, 230, 37, 9.2, { intensity: 5 });
sign('ГИГАХРУЩ', '#ff2a14', 160, 32, 1365, 600, 0, { rotY: Math.PI / 2, intensity: 7, fogMul: 0.12 });

mirror.renderList = [blocksM, extrasM, garageM, doorsM, scene.getMeshByName('poles'), scene.getMeshByName('heads'), conesM,
  scene.getMeshByName('birches'), sky, ...Object.values(actors).map((a) => a.mesh), door2, puddle, mosaic, ...signs, star, starFill, bulb, tube, door];

// ---------------- particles ----------------
const flake = radialTex('flake', 'rgba(255,255,255,1)', 'rgba(255,255,255,0)');
const snow = new B.ParticleSystem('snow', 6000, scene);
snow.particleTexture = flake;
snow.emitter = V3(0, 0, 0);
snow.minEmitBox = V3(-35, -6, -35); snow.maxEmitBox = V3(35, 22, 35);
snow.color1 = new B.Color4(1.2, 1.2, 1.35, 0.9); snow.color2 = new B.Color4(0.9, 0.95, 1.1, 0.6); snow.colorDead = new B.Color4(1, 1, 1, 0);
snow.minSize = 0.03; snow.maxSize = 0.09;
snow.minLifeTime = 6; snow.maxLifeTime = 9;
snow.emitRate = 1100;
snow.direction1 = V3(-0.6, -1, -0.3); snow.direction2 = V3(0.4, -1, 0.3);
snow.minEmitPower = 1.0; snow.maxEmitPower = 2.2;
snow.updateSpeed = 0.016;
snow.blendMode = B.ParticleSystem.BLENDMODE_STANDARD;
snow.preWarmCycles = 80; snow.preWarmStepOffset = 8;
snow.start();
function reprimeSnow(pos) { snow.emitter = pos.clone(); snow.reset(); snow.start(); }

const leafTex = new B.DynamicTexture('leaf', 64, scene, true);
{ const c = leafTex.getContext(); c.clearRect(0, 0, 64, 64); c.fillStyle = '#ffc23a'; c.beginPath(); c.ellipse(32, 32, 26, 14, 0.6, 0, 6.3); c.fill(); leafTex.hasAlpha = true; leafTex.update(true); }
const leaves = new B.ParticleSystem('leaves', 400, scene);
leaves.particleTexture = leafTex;
leaves.emitter = V3(6, 9, 2);
leaves.minEmitBox = V3(-24, -2, -6); leaves.maxEmitBox = V3(24, 3, 5);
leaves.color1 = new B.Color4(0.9, 0.6, 0.15, 1); leaves.color2 = new B.Color4(0.7, 0.4, 0.08, 1); leaves.colorDead = new B.Color4(0.5, 0.3, 0.05, 0);
leaves.minSize = 0.06; leaves.maxSize = 0.13; leaves.minLifeTime = 8; leaves.maxLifeTime = 12; leaves.emitRate = 30;
leaves.direction1 = V3(-0.4, -0.6, -0.3); leaves.direction2 = V3(0.6, -0.9, 0.3); leaves.minEmitPower = 0.5; leaves.maxEmitPower = 1;
leaves.minAngularSpeed = -3; leaves.maxAngularSpeed = 3;
leaves.blendMode = B.ParticleSystem.BLENDMODE_STANDARD;
leaves.preWarmCycles = 100; leaves.preWarmStepOffset = 10;
leaves.start();

// ---------------- camera & post ----------------
const cam = new B.FreeCamera('cam', V3(0, 2, -10), scene);
cam.minZ = 0.08; cam.maxZ = 12000; cam.fov = 0.8;
cam.speed = 1.2; cam.keysUp = [87]; cam.keysDown = [83]; cam.keysLeft = [65]; cam.keysRight = [68];

const pipe = new B.DefaultRenderingPipeline('pipe', true, scene, [cam]);
pipe.samples = 4;
pipe.bloomEnabled = true; pipe.bloomThreshold = 0.75; pipe.bloomWeight = 0.65; pipe.bloomKernel = 96; pipe.bloomScale = 0.5;
pipe.imageProcessingEnabled = true;
const ip = pipe.imageProcessing;
ip.toneMappingEnabled = true; ip.toneMappingType = B.ImageProcessingConfiguration.TONEMAPPING_ACES;
ip.exposure = 1.35; ip.contrast = 1.3;
ip.vignetteEnabled = true; ip.vignetteWeight = 2.4; ip.vignetteColor = new B.Color4(0, 0, 0, 0); ip.vignetteCameraFov = 0.8;
pipe.sharpenEnabled = true; pipe.sharpen.edgeAmount = 0.25;
pipe.grainEnabled = true; pipe.grain.intensity = 9; pipe.grain.animated = true;

const post = { glitch: 1, fade: 0, rays: 0, lightPos: new B.Vector2(0.5, 0.5) };
const rays = new B.PostProcess('rays', 'rays', ['lightPos', 'weight'], null, 1, cam);
rays.onApply = (e) => { e.setVector2('lightPos', post.lightPos); e.setFloat('weight', post.rays); };
const vhs = new B.PostProcess('vhs', 'vhs', ['time', 'glitch', 'res', 'fade'], null, 1, cam);
vhs.onApply = (e) => {
  e.setFloat('time', state.time); e.setFloat('glitch', post.glitch); e.setFloat('fade', post.fade);
  e.setFloat2('res', engine.getRenderWidth(), engine.getRenderHeight());
};

// ---------------- story ----------------
// Each shot: d = duration, f(u, t) -> { pos, tgt, fov, roll, shake, rays, b: babushka, a: {actor overrides} }
// subs: [offset, duration, ru, en, cls], card: [offset, duration, html, cls]
const walk = (p0, p1, t, speed = 1.1) => {
  const d = Math.hypot(p1.x - p0.x, p1.z - p0.z), u = Math.min(1, (t * speed) / d);
  return { x: lerp(p0.x, p1.x, u), z: lerp(p0.z, p1.z, u), moving: u < 1, dir: V3(p1.x - p0.x, 0, p1.z - p0.z) };
};
const RED = new B.Color3(0.32, 0.025, 0.02);
const DOOR1 = V3(40, 0, 8.7), DOOR2 = V3(55, 0, 8.7);
const ST = 0.014; // street fog
const fogK = (v) => () => v;
const lerpC = (a, b, t) => new B.Color3(lerp(a.r, b.r, t), lerp(a.g, b.g, t), lerp(a.b, b.b, t));

// rushing to the door during samosbor: from p0 to door, starting after delay, then gone
const rush = (p0, t, delay, speed = 3.2) => {
  const w = walk(p0, DOOR1, Math.max(0, t - delay), speed);
  return { x: w.x, z: w.z, run: w.moving && t > delay, hidden: !w.moving };
};

const MONTAGE_LINES = [
  ['Цены растут — проститутки!', 'Prices going up: prostitutes!'],
  ['Снег не убрали — наркоманы!', 'Snow not cleared: junkies!'],
  ['Лифт опять сломан — проститутки!', 'Lift broken again: prostitutes!'],
  ['Кот нассал — Обама!', 'The cat peed: Obama!'],
  ['Дом не кончается — тоже они!', 'The building never ends: them too!'],
  ['При Сталине такого не было!', 'This never happened under Stalin!'],
];
const MONTAGE = MONTAGE_LINES.map((l, i) => {
  seed = 300 + i * 17;
  return { x: 118 + i * 6, z: [0.5, 2.5, -1.5, 1.5, 0, 3, -1, 1][i], a: rr(0, 6.28), r: rr(2.0, 3.2), h: rr(0.35, 2.6), roll: rr(-0.3, 0.3), l };
});

const loopShot = (k) => ({ d: k === 2 ? 5 : 4, mood: 'loop', fog: fogK(ST), glitch: 1.6, f(u, t) {
  if (k < 2) {
    const b = walk({ x: 35, z: 0 }, { x: 48, z: 0 }, t);
    return { pos: V3(b.x - 1.6, 1.05, -6.8), tgt: V3(b.x + 0.9, 1.15, 0.6), fov: 0.72, b: { ...b, pose: 'walk' } };
  }
  // dolly zoom: pull back while narrowing the lens, she stays the same size
  const e = smooth(0, 1, u), dist = lerp(3.2, 16, e), fov = 2 * Math.atan(1.25 / dist) * 1.05;
  return { pos: V3(39.4, 1.0, 0.2 - dist), tgt: V3(39.4, 1.0, 0.2), fov, b: { x: 39.4, z: 0.2, pose: 'stand', look: V3(42, 0, 8) } };
} });

const SCENES = [
  // 1. fly-in + title
  { d: 8, mood: 'title', fog: (u) => lerp(0.005, 0.012, u), card: [1.2, 5.8, '<div class="star">★</div><div class="big">ГИГАХРУЩ</div><div class="small">ЭПИЗОД 1 · КТО ВИНОВАТ</div>'], f(u, t) {
    const b = walk({ x: -12, z: 0 }, { x: 0, z: 0 }, t);
    return { pos: lerpV(V3(-300, 150, -200), V3(-40, 13, -22), smooth(0, 1, u)), tgt: lerpV(V3(120, 30, 120), V3(-6, 2, 3), smooth(0, 1, u)), fov: 0.9, b: { ...b, pose: 'walk' } };
  } },
  // 2. birches
  { d: 10, fog: fogK(ST), subs: [[1.2, 4, 'Вот раньше-то… берёзки, порядок, лампочки горели…', 'Back in the day… birches, order, the bulbs were lit…'], [5.4, 4.4, 'А теперь? Кругом одни…', 'And now? Everywhere you look, nothing but…']], f(u, t) {
    const b = walk({ x: -4, z: 0 }, { x: 30, z: 0 }, t);
    return { pos: V3(b.x - 1.6 + t * 0.12, 1.05, -6.8), tgt: V3(b.x + 0.9, 1.15, 0.6), fov: 0.72, b: { ...b, pose: 'walk' } };
  } },
  // 3. janitor
  { d: 4.5, fog: fogK(ST), subs: [[1.2, 3.2, 'Дворник! Почему снег не убран?!', 'Janitor! Why is the snow not cleared?!']], f(u, t) {
    const b = walk({ x: 15, z: 0 }, { x: 19.6, z: 0.6 }, t);
    return { pos: V3(14 + t * 0.25, 1.6, -5.5), tgt: V3(20.5, 1.2, 1.4), fov: 0.75, b: { ...b, pose: b.moving ? 'walk' : 'stand', look: actors.dvornik.home } };
  } },
  { d: 5, fog: fogK(ST), subs: [[0.3, 2.6, 'Бабуль, снег идёт с восемьдесят седьмого года.', 'Granny, it has been snowing since 1987.', 'reply'], [3, 2, 'Он не кончается.', 'It does not stop.', 'reply']], f(u, t) {
    return { pos: V3(20.4, 1.45, -0.6 - t * 0.05), tgt: V3(21.8, 1.4, 2.0), fov: 0.55, b: { x: 19.6, z: 0.6, pose: 'stand', look: actors.dvornik.home } };
  } },
  { d: 3.5, fog: fogK(ST), subs: [[0.2, 3.2, 'Это проститутки его вызывают!', 'The prostitutes are summoning it!', 'shout']], f(u, t) {
    return { pos: V3(20.6, 0.75, -0.7), tgt: V3(19.6, 1.2, 0.6), fov: 0.6, shake: 0.03, b: { x: 19.6, z: 0.6, pose: 'shout', look: actors.dvornik.home } };
  } },
  { d: 2.5, fog: fogK(ST), subs: [[0.6, 1.8, '…Логично.', '…Makes sense.', 'reply']], f(u, t) {
    return { pos: V3(20.9, 1.5, 0.1 + t * 0.15), tgt: V3(21.8, 1.45, 2.0), fov: 0.42, b: { x: 19.6, z: 0.6, pose: 'stand' } };
  } },
  // 4. the cat on the bench
  { d: 4, fog: fogK(ST), f(u, t) {
    const b = walk({ x: 31.5, z: 2.2 }, { x: 35.1, z: 5.4 }, t);
    return { pos: V3(37.6, 0.62, 5.6), tgt: V3(35.6, 0.6, 6.4), fov: 0.7, b: { ...b, pose: b.moving ? 'walk' : 'stand', look: actors.cat.home } };
  } },
  { d: 3.5, fog: fogK(ST), subs: [[0.2, 3.1, 'А ты чего уставился? Тоже наркоман?', 'And what are you staring at? A junkie too?']], f(u, t) {
    return { pos: V3(36.6, 0.85, 4.0), tgt: V3(35.1, 1.1, 5.4), fov: 0.6, b: { x: 35.1, z: 5.4, pose: 'stand', look: actors.cat.home } };
  } },
  { d: 2.5, fog: fogK(ST), subs: [[0.6, 1.8, 'Мяу.', 'Meow.', 'reply']], f(u, t) {
    return { pos: V3(35.7, 0.75, 6.4 - t * 0.05), tgt: V3(36.2, 0.7, 7.35), fov: 0.42, b: { x: 35.1, z: 5.4, pose: 'stand' } };
  } },
  // 5. the girls
  { d: 6, fog: fogK(ST), f(u, t) {
    const b = walk({ x: 35.4, z: 1.2 }, { x: 39.4, z: 4.1 }, t, 0.9);
    return { pos: V3(33.2 + t * 0.15, 2.1, -4.6), tgt: V3(40.4, 1.3, 6), fov: 0.78, b: { ...b, pose: b.moving ? 'walk' : 'stand', look: actors.girls.home } };
  } },
  { d: 4.6, fog: fogK(ST), subs: [[0.2, 2, 'ПРОСТИТУТКИ!', 'PROSTITUTES!', 'shout'], [2.3, 2.3, 'Весь подъезд заплевали, бесстыжие!', 'Spat all over the stairwell, shameless!']], f(u, t) {
    return { pos: V3(40.7 - t * 0.05, 0.72, 2.15 + t * 0.06), tgt: V3(39.4, 1.22, 4.1), fov: 0.6, shake: t < 2.2 ? 0.035 : 0.012, b: { x: 39.4, z: 4.1, pose: 'shout', look: actors.girls.home } };
  } },
  { d: 2.4, fog: fogK(ST), subs: [[0.2, 2.1, '…ну, началось.', '…here we go again.', 'reply']], f(u, t) {
    return { pos: V3(40.4, 1.55, 4.3 + t * 0.12), tgt: V3(42.6, 1.35, 7.5), fov: 0.62, b: { x: 39.4, z: 4.1, pose: 'stand', look: actors.girls.home } };
  } },
  // 6. Steve and the cat
  { d: 4.5, fog: fogK(ST), a: { steve: { show: true }, cat: { x: 53.9, z: 7.6, y: 0.3 } }, f(u, t) {
    const b = walk({ x: 49.4, z: 0.4 }, { x: 54.2, z: 4.6 }, t);
    return { pos: V3(48.4 + t * 0.2, 1.7, -3.4), tgt: V3(55.4, 1.25, 6.5), fov: 0.74, b: { ...b, pose: b.moving ? 'walk' : 'stand', look: actors.steve.home } };
  } },
  { d: 2.2, fog: fogK(ST), a: { steve: { show: true }, cat: { x: 53.9, z: 7.6, y: 0.3 } }, subs: [[0.3, 1.9, '…Чем это пахнет?', '…What is that smell?']], f(u, t) {
    return { pos: V3(55.4, 0.95, 2.9 + t * 0.08), tgt: V3(54.2, 1.25, 4.6), fov: 0.56, b: { x: 54.2, z: 4.6, pose: 'stand', look: actors.steve.home, sniff: true } };
  } },
  { d: 2.6, fog: fogK(ST), a: { steve: { show: true }, cat: { x: 53.9, z: 7.6, y: 0.3 } }, subs: [[0.1, 2.4, 'ОБАМА! Я тебя узнала!', 'OBAMA! I recognised you!', 'shout']], f(u, t) {
    return { pos: V3(52.6, 0.8, 3.2), tgt: V3(54.2, 1.2, 4.6), fov: 0.6, shake: 0.035, b: { x: 54.2, z: 4.6, pose: 'shout', look: actors.steve.home } };
  } },
  { d: 3, fog: fogK(ST), a: { steve: { show: true, frame: 1 }, cat: { x: 53.9, z: 7.6, y: 0.3 } }, subs: [[0.3, 2.6, 'Эм… Я Стив. Из Огайо. Турист.', 'Um… I am Steve. From Ohio. Tourist.', 'reply']], f(u, t) {
    return { pos: V3(55.2, 1.55, 4.6 + t * 0.1), tgt: V3(56.6, 1.45, 7.2), fov: 0.5, b: { x: 54.2, z: 4.6, pose: 'stand' } };
  } },
  { d: 2.4, fog: fogK(ST), a: { steve: { show: true, frame: 1 }, cat: { x: 53.9, z: 7.6, y: 0.3 } }, subs: [[0.2, 2.1, 'Все так говорят.', 'That is what they all say.']], f(u, t) {
    return { pos: V3(53.2, 1.1, 3.0), tgt: V3(54.2, 1.15, 4.6), fov: 0.55, b: { x: 54.2, z: 4.6, pose: 'stand', look: V3(60, 0, 0) } };
  } },
  { d: 3.2, fog: fogK(ST), a: { steve: { show: true }, cat: { x: 53.9, z: 7.6, y: 0.3 } }, f(u, t) {
    // reveal: the cat sits in the puddle, very pleased with itself
    const e = smooth(0, 1, u);
    return { pos: lerpV(V3(55.3, 1.6, 5.2), V3(54.4, 0.55, 6.4), e), tgt: lerpV(V3(56.6, 1.4, 7.2), V3(53.9, 0.45, 7.6), e), fov: lerp(0.6, 0.45, e), b: { x: 54.2, z: 4.6, pose: 'stand' } };
  } },
  // 7. junkies
  { d: 6, fog: fogK(ST), f(u, t) {
    const b = walk({ x: 75.5, z: 0 }, { x: 81.6, z: 3.0 }, t);
    return { pos: V3(78.5 + t * 0.2, 2.5, -6.5), tgt: V3(82.6, 1.0, 4), fov: 0.78, b: { ...b, pose: b.moving ? 'walk' : 'stand', look: actors.junk.home } };
  } },
  { d: 5.5, fog: fogK(ST), subs: [[0.2, 2, 'НАРКОМАНЫ!', 'JUNKIES!', 'shout'], [2.3, 3.1, 'Кто лампочку в подъезде выкрутил? Вы, ироды!', 'Who unscrewed the stairwell bulb? You did, you fiends!']], f(u, t) {
    return { pos: V3(82.9 + t * 0.04, 0.7, 1.55), tgt: V3(81.6, 1.2, 3.0), fov: 0.58, shake: t < 2.1 ? 0.035 : 0.012, b: { x: 81.6, z: 3.0, pose: 'shout', look: actors.junk.home } };
  } },
  { d: 2.6, fog: fogK(ST), subs: [[0.2, 2.3, 'Бабуль, мы вообще-то электрики.', 'Granny, we are electricians, actually.', 'reply']], f(u, t) {
    return { pos: V3(82.3, 0.85, 2.6 + t * 0.1), tgt: V3(84.2, 0.65, 5.3), fov: 0.6, b: { x: 81.6, z: 3.0, pose: 'stand', look: actors.junk.home } };
  } },
  // 8. the policeman
  { d: 4, fog: fogK(ST), subs: [[1.2, 2.8, 'Товарищ милиционер! Срочно запишите!', 'Comrade officer! Write this down, now!']], f(u, t) {
    const b = walk({ x: 99.8, z: 0.3 }, { x: 104.4, z: -1.0 }, t);
    return { pos: V3(99 + t * 0.3, 1.5, -7.5), tgt: V3(104.8, 1.1, -1.2), fov: 0.75, b: { ...b, pose: b.moving ? 'walk' : 'stand', look: actors.cop.home } };
  } },
  { d: 4, fog: fogK(ST), subs: [[0.2, 3.6, 'Проститутки, наркоманы, кот и Обама!', 'Prostitutes, junkies, the cat and Obama!', 'shout']], f(u, t) {
    return { pos: V3(103.2, 0.75, -2.6), tgt: V3(104.4, 1.2, -1.0), fov: 0.6, shake: 0.03, b: { x: 104.4, z: -1.0, pose: 'shout', look: actors.cop.home } };
  } },
  { d: 3.4, fog: fogK(ST), subs: [[0.3, 2.9, 'Записал… Подъезд какой?', 'Noted. Which stairwell?', 'reply']], f(u, t) {
    return { pos: V3(104.9, 1.6, -0.3 - t * 0.06), tgt: V3(106, 1.55, -2.4), fov: 0.5, b: { x: 104.4, z: -1.0, pose: 'stand', look: actors.cop.home } };
  } },
  { d: 2.2, fog: fogK(ST), subs: [[0.1, 2, 'ВСЕ!', 'ALL OF THEM!', 'shout']], f(u, t) {
    return { pos: V3(103.6, 1.25, -2.1), tgt: V3(104.4, 1.25, -1.0), fov: 0.38, shake: 0.05, b: { x: 104.4, z: -1.0, pose: 'shout', look: actors.cop.home } };
  } },
  // 9. the street loops (Gigakhrushch does not end)
  { ...loopShot(0), subs: [[1, 2.8, 'Так… Я тут уже проходила.', 'Hold on… I have walked past here already.']] },
  { ...loopShot(2), subs: [[0.2, 2, 'Опять этот подъезд…', 'This stairwell again…'], [2.3, 2.6, 'Наркоманы пространство скрутили!', 'The junkies have twisted space!']] },
  // 10. samosbor: red fog, everyone hides
  { d: 4.5, fog: (u) => lerp(ST, 0.055, u), fogCol: (u) => lerpC(FOG, RED, smooth(0, 1, u)), siren: true, mood: 'samosbor',
    card: [0.6, 3.6, '<div class="big">ВНИМАНИЕ</div><div class="small">САМОСБОР · ВСЕМ В ПОДЪЕЗДЫ</div>', 'blink'],
    subs: [[0.3, 3.6, 'Внимание! Самосбор. Всем жильцам пройти в подъезды.', '', 'voice']], f(u, t) {
    return { pos: V3(34, 2.6, -6.5), tgt: V3(40, 1.4, 5), fov: 0.85, shake: 0.015, b: { x: 39.4, z: 3.0, pose: 'stand', look: V3(40, 0, -10) } };
  } },
  { d: 5, fog: fogK(0.055), fogCol: () => RED, siren: true, mood: 'samosbor', f(u, t) {
    return { pos: V3(35, 1.7, -5.5), tgt: V3(40.5, 1.1, 5.5), fov: 0.82, shake: 0.02, b: { x: 39.4, z: 3.0, pose: 'stand', look: V3(40, 0, -10) },
      a: { girls: rush(V3(42.6, 0, 7.5), t, 0.2, 2.5), cat: rush(V3(36.2, 0, 7.35), t, 0.0, 4), dvornik: rush(V3(30, 0, 1.5), t, 0.5), junk: rush(V3(50, 0, 3), t, 0.9),
        steve: { ...rush(V3(52, 0, 0), t, 1.4), show: true }, cop: rush(V3(46, 0, -3), t, 1.9) } };
  } },
  { d: 4, fog: fogK(0.055), fogCol: () => RED, siren: true, mood: 'samosbor', a: { girls: { hidden: true }, cat: { hidden: true }, dvornik: { hidden: true }, junk: { hidden: true }, cop: { hidden: true } },
    subs: [[0.2, 3.6, 'Не пойду! Это всё проститутки устроили!', 'I am not going in! The prostitutes did this!', 'shout']], f(u, t) {
    return { pos: V3(38.6, 0.7, 1.6), tgt: V3(39.4, 1.2, 3.0), fov: 0.6, shake: 0.03, b: { x: 39.4, z: 3.0, pose: 'shout', look: DOOR1 } };
  } },
  { d: 3.6, fog: fogK(0.055), fogCol: () => RED, siren: true, mood: 'samosbor', a: { girls: { hidden: true }, cat: { hidden: true }, dvornik: { hidden: true }, junk: { hidden: true }, cop: { hidden: true } },
    subs: [[0.3, 3, 'Бабуль, заходи уже!', 'Granny, get inside already!', 'reply']], f(u, t) {
    return { pos: V3(39.3, 1.5, 5.0 + t * 0.15), tgt: V3(40, 1.3, 8.9), fov: 0.6, b: { x: 39.4, z: 3.0, pose: 'stand' } };
  } },
  { d: 5, fog: fogK(0.055), fogCol: () => RED, siren: true, mood: 'samosbor', a: { girls: { hidden: true }, cat: { hidden: true }, dvornik: { hidden: true }, junk: { hidden: true }, cop: { hidden: true } },
    subs: [[0.5, 4.2, 'ВСЕХ ПЕРЕЖИВУ!', 'I WILL OUTLIVE YOU ALL!', 'shout']], f(u, t) {
    const a = -1.9 + t * 0.35;
    return { pos: V3(39.4 + Math.cos(a) * 2.6, 0.4, 3.0 + Math.sin(a) * 2.6), tgt: V3(39.4, 1.35, 3.0), fov: 0.7, roll: 0.12, shake: 0.03, b: { x: 39.4, z: 3.0, pose: 'shout', look: V3(39.4 + Math.cos(a) * 2.6, 0, 3.0 + Math.sin(a) * 2.6) } };
  } },
  // 11. rant montage in the red fog
  ...MONTAGE.map((m) => ({ d: 2, mood: 'montage', fog: fogK(0.026), fogCol: () => RED, montage: true, subs: [[0.05, 1.9, m.l[0], m.l[1], 'shout']], f(u, t) {
    const a = m.a + t * 0.45;
    return { pos: V3(m.x + Math.cos(a) * m.r, m.h, m.z + Math.sin(a) * m.r), tgt: V3(m.x, 1.05, m.z), fov: 0.75, roll: m.roll, shake: 0.03,
      b: { x: m.x, z: m.z, pose: 'shout', look: V3(m.x + Math.cos(a) * m.r, 0, m.z + Math.sin(a) * m.r) } };
  } })),
  // 12. finale: the fog lifts, crane up to the star
  { d: 18, mood: 'finale', fog: (u, t) => lerp(0.016, 0.0016, Math.pow(smooth(2.5, 11, t), 0.3)), fogCol: (u, t) => lerpC(RED, FOG, smooth(0, 6, t)),
    subs: [[1.5, 4, 'Ничего… Я им всем ещё покажу.', 'Never mind… I will show them all.']],
    cards: [[9.5, 2.8, '<div class="big">КТО ВИНОВАТ?</div>'], [12.3, 5, '<div class="big">КТО ВИНОВАТ?</div><div class="small">— ОНИ.</div>']], f(u, t) {
    const b = walk({ x: 160, z: 0 }, { x: 400, z: 0 }, t, 1.0);
    const e = smooth(2.5, 15.5, t);
    const near = V3(b.x - 3.4, 1.3, -2.6), nearT = V3(b.x + 0.5, 1.0, 0);
    const far = V3(40, 300, -210), farT = V3(1400, 640, 0);
    return { pos: lerpV(near, far, e), tgt: lerpV(nearT, farT, smooth(0.15, 1, e)), fov: lerp(0.72, 0.95, e), b: { ...b, pose: 'walk' }, rays: e };
  } },
];

// absolute timing; a shot stretches to fit its voice lines (voice/clips.json, one clip per subtitle in order)
let VOICE = [];
try { VOICE = await (await fetch('voice/clips.json', { cache: 'no-store' })).json(); } catch { }
let acc = 0, clipN = 0;
const SHOTS = [], SUBS = [], CARDS = [];
for (const sc of SCENES) {
  let end = 0;
  const subs = [];
  for (const [o, d, ru, en, cls] of sc.subs || []) {
    const k = clipN++, dur = VOICE[k]?.dur || 0;
    const off = Math.max(o, end ? end + 0.12 : 0), len = Math.max(d, dur + 0.25);
    subs.push({ t: acc + off, d: len, ru, en, cls, clip: VOICE[k] ? k : -1 });
    end = off + len;
  }
  const d = Math.max(sc.d, end + 0.15);
  SHOTS.push({ ...sc, d, s: acc, e: acc + d });
  SUBS.push(...subs);
  for (const [o, dd, html, cls] of [...(sc.card ? [sc.card] : []), ...(sc.cards || [])]) CARDS.push({ t0: acc + o, t1: acc + o + dd, html, cls });
  acc += d;
}
const TOTAL = acc;
const score = new Score();
if (VOICE.length) score.loadVoice(VOICE);

// ---------------- runtime ----------------
const subsEl = document.getElementById('subs'), cardEl = document.getElementById('card');
const clockEl = document.getElementById('clock'), fpsEl = document.getElementById('fps');
let T = 0, paused = false, freeCam = false, lastShot = -1, curSub = null, curCard = null, subStart = 0;

function updateSubs() {
  const s = SUBS.find((x) => T >= x.t && T < x.t + x.d) || null;
  if (s !== curSub) {
    curSub = s; subStart = T;
    subsEl.className = s?.cls || '';
    subsEl.innerHTML = s && s.cls !== 'voice' ? '<span class="ru"></span><span class="en"></span>' : '';
    if (s && s.clip >= 0 && !paused) score.playClip(s.clip);
    if (s && s.cls === 'shout') score.boom(undefined, 0.35);
  }
  if (s && s.cls !== 'voice') {
    const ru = subsEl.querySelector('.ru'), en = subsEl.querySelector('.en');
    const n = s.cls === 'shout' ? s.ru.length : Math.floor((T - subStart) * 38);
    ru.textContent = s.ru.slice(0, n);
    en.textContent = n >= s.ru.length ? s.en : '';
  }
  const c = CARDS.find((x) => T >= x.t0 && T < x.t1) || null;
  if (c !== curCard) { curCard = c; if (c) { cardEl.innerHTML = c.html; cardEl.className = c.cls || ''; } cardEl.style.opacity = c ? 1 : 0; }
}

function setSpot(i, p, c) { state.spots.set([p.x, p.y, p.z], i * 3); state.spotCols.set([c.r, c.g, c.b], i * 3); }
const noise1 = (x) => Math.sin(x * 1.7) * 0.5 + Math.sin(x * 3.1 + 1.3) * 0.3 + Math.sin(x * 7.3 + 0.4) * 0.2;
const fogNow = FOG.clone();

function placeActor(a, o, t, camRight, face) {
  const show = o.show ?? !a.hidden;
  const on = show && !o.hidden;
  a.mesh.setEnabled(on); a.shadow.setEnabled(on && !(o.y ?? a.home.y));
  if (!on) return;
  const x = o.x ?? a.home.x, z = o.z ?? a.home.z, y = o.y ?? a.home.y ?? 0;
  const tex = a.tex[o.frame || 0];
  a.mat.setTexture('tex', tex);
  const sz = tex.getSize(), asp = sz.height ? sz.width / sz.height : 0.7;
  const run = o.run;
  a.mesh.position.set(x, y + (run ? Math.abs(Math.sin(t * 13)) * 0.07 : 0) + (o.bob || 0), z);
  a.mesh.scaling.set(a.h * asp * (face || 1) , a.h * (o.sy || 1), 1);
  a.mesh.rotation.z = o.rot ?? (run ? Math.sin(t * 13) * 0.06 : 0);
  a.shadow.position.set(x, 0.012, z);
}

function frame(dt) {
  if (!paused) T += dt;
  if (T >= TOTAL) { T = 0; lastShot = -1; score.stopClip(); }
  state.time += paused ? 0 : dt;
  const t = state.time;

  const si = SHOTS.findIndex((s) => T >= s.s && T < s.e);
  const shot = SHOTS[Math.max(0, si)];
  const st = T - shot.s, u = st / (shot.e - shot.s);
  const r = shot.f(u, st);
  if (si !== lastShot) { post.glitch = si === 0 ? 0.4 : (shot.glitch || 1.0); lastShot = si; reprimeSnow(r.pos); }
  post.glitch *= Math.exp(-dt * 5);
  score.setMood(shot.mood || 'street');
  if (!paused) score.tick();
  if (shot.siren && Math.sin(t * 6) > 0.97) post.glitch = Math.max(post.glitch, 0.22);
  state.fogDensity = shot.fog(u, st);
  fogNow.copyFrom(shot.fogCol ? shot.fogCol(u, st) : FOG);
  post.rays = r.rays || 0;
  post.fade = Math.min(smooth(0, 1.2, T), 1 - smooth(TOTAL - 1.4, TOTAL - 0.1, T));

  // camera
  if (!freeCam) {
    const sh = r.shake || 0.006;
    const tg = r.tgt.add(V3(noise1(t * 5.3) * sh, noise1(t * 4.7 + 9) * sh, noise1(t * 6.1 + 3) * sh));
    cam.position.copyFrom(r.pos.add(V3(noise1(t * 0.7) * 0.03, noise1(t * 0.9 + 2) * 0.03, 0)));
    cam.setTarget(tg);
    cam.rotation.z = r.roll || 0;
    cam.fov = r.fov || 0.8;
  }
  snow.emitter.copyFrom(cam.position);
  const camRight = cam.getDirection(B.Axis.X);

  // babushka
  const b = r.b;
  const faceDir = b.dir || (b.look ? V3(b.look.x - b.x, 0, b.look.z - b.z) : V3(1, 0, 0));
  const face = B.Vector3.Dot(faceDir, camRight) >= 0 ? 1 : -1;
  let fi = 0, bob = 0, wob = 0, sy = 1;
  if (b.pose === 'walk' && b.moving !== false) { const ph = t * 3.4; fi = Math.floor(ph) % 2; bob = Math.abs(Math.sin(ph * Math.PI)) * 0.035; wob = Math.sin(ph * Math.PI) * 0.035; }
  else if (b.pose === 'shout') { fi = 2; sy = 1 + Math.sin(t * 22) * 0.02; wob = Math.sin(t * 17) * 0.025; }
  if (b.sniff) { bob += Math.max(0, Math.sin(t * 9)) * 0.03; wob = -0.05 + Math.sin(t * 9) * 0.02; }
  placeActor(baba, { x: b.x, z: b.z, frame: fi, bob, rot: wob, sy }, t, camRight, face);

  // everyone else: home position unless the shot overrides
  const ov = { ...(shot.a || {}), ...(r.a || {}) };
  for (const [name, a] of Object.entries(actors)) {
    if (name === 'baba') continue;
    const o = ov[name] || {};
    let f = 1;
    if (o.run) { const dx = DOOR1.x - (o.x ?? a.home.x); f = (dx * camRight.x + (DOOR1.z - (o.z ?? 0)) * camRight.z) >= 0 ? 1 : -1; }
    placeActor(a, { rot: Math.sin(t * (name === 'junk' ? 1.3 : 0.8)) * (name === 'junk' ? 0.03 : 0.012), ...o }, t, camRight, f);
  }
  puddleMat.setFloat('time', t);

  // coloured lights: pink sauna, green garage tube (flicker), red rage / siren, pod'ezd bulb
  const fl = noise1(t * 13) > -0.55 ? 1 : 0.15;
  setSpot(0, V3(42.6, 3.2, 7.4), new B.Color3(2.8, 0.45, 1.7));
  setSpot(1, V3(84, 2.2, 5.6), new B.Color3(0.6, 2.6, 0.8).scale(fl));
  if (shot.siren) setSpot(2, V3(40 + Math.cos(t * 5) * 3, 3.4, 6 + Math.sin(t * 5) * 3), new B.Color3(6, 0.35, 0.2).scale(0.5 + 0.5 * Math.sin(t * 10)));
  else setSpot(2, V3(b.x + 0.4, 2.2, b.z - 1.2), new B.Color3(3.5, 0.25, 0.15).scale(shot.montage ? (0.55 + 0.45 * Math.sin(t * 9)) : 0));
  setSpot(3, V3(40, 2.4, 8.4), new B.Color3(1.3, 0.85, 0.45).scale(noise1(t * 11 + 5) > -0.3 ? 1 : 0.1));

  for (const m of LIT) {
    m.setVector3('camPos', cam.globalPosition);
    m.setFloat('fogDensity', state.fogDensity);
    m.setColor3('fogColor', fogNow);
    m.setFloat('time', t);
    m.setArray3('spotPos', state.spots);
    m.setArray3('spotCol', state.spotCols);
  }

  // god rays from the star
  if (post.rays > 0) {
    const p = B.Vector3.Project(STAR_C, B.Matrix.Identity(), scene.getTransformMatrix(), cam.viewport.toGlobal(1, 1));
    post.lightPos.set(p.x, 1 - p.y);
    if (p.z > 1 || p.z < 0) post.rays = 0;
  }

  updateSubs();
  const secs = 12 + Math.floor(T);
  clockEl.textContent = `23:${String(47 + Math.floor(secs / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`;
}

window.addEventListener('keydown', (e) => {
  if (e.code === 'Space') { paused = !paused; e.preventDefault(); if (paused) { score.stopClip(); score.ctx.suspend(); } else score.ctx.resume(); }
  if (e.code === 'KeyR') { T = 0; lastShot = -1; curSub = null; score.stopClip(); }
  if (e.code === 'KeyF') { freeCam = !freeCam; if (freeCam) cam.attachControl(canvas, true); else cam.detachControl(); }
  if (e.code === 'ArrowRight') { T = Math.min(TOTAL - 0.1, T + 5); score.stopClip(); }
  if (e.code === 'ArrowLeft') { T = Math.max(0, T - 5); score.stopClip(); }
});
// ?t=42 jumps to a moment (handy for screenshots)
const qt = parseFloat(new URLSearchParams(location.search).get('t'));
if (!Number.isNaN(qt)) T = qt;
if (new URLSearchParams(location.search).has('pause')) paused = true;
const startEl = document.getElementById('start');
if (new URLSearchParams(location.search).has('autoplay')) startEl.remove();
else {
  paused = true;
  startEl.addEventListener('click', () => { score.ctx.resume(); T = Number.isNaN(qt) ? 0 : qt; lastShot = -1; curSub = null; paused = false; startEl.remove(); });
}

let fpsAcc = 0;
scene.onBeforeRenderObservable.add(() => {
  const dt = Math.min(engine.getDeltaTime() / 1000, 0.05);
  frame(dt);
  if ((fpsAcc += dt) > 0.5) { fpsAcc = 0; fpsEl.textContent = engine.getFps().toFixed(0) + ' fps'; }
});
window.__demo = { score, SUBS, post, SHOTS, TOTAL, scene, engine, setT: (v) => { T = v; }, get T() { return T; } };

scene.executeWhenReady(() => engine.runRenderLoop(() => scene.render()));
window.addEventListener('resize', () => engine.resize());
