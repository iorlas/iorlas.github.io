// GLSL sources, registered into BABYLON.Effect.ShadersStore by registerShaders().

const COMMON = /* glsl */ `
float hash11(float p){ p = fract(p*.1031); p *= p+33.33; p *= p+p; return fract(p); }
float hash21(vec2 p){ vec3 p3 = fract(vec3(p.xyx)*.1031); p3 += dot(p3, p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); }
float hash31(vec3 p){ p = fract(p*.1031); p += dot(p, p.zyx+31.32); return fract((p.x+p.y)*p.z); }
float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash21(i),hash21(i+vec2(1,0)),f.x), mix(hash21(i+vec2(0,1)),hash21(i+vec2(1,1)),f.x), f.y); }
float fbm(vec2 p){ float a=.5, s=0.; for(int i=0;i<5;i++){ s+=a*vnoise(p); p*=2.03; a*=.5; } return s; }
`;

// fake sodium street lamps (periodic along x) + a few named coloured lights
const LIGHTING = /* glsl */ `
uniform vec3 camPos;
uniform float fogDensity;
uniform vec3 fogColor;
uniform float time;
uniform vec3 spotPos[4];
uniform vec3 spotCol[4];

vec3 lampLight(vec3 p, vec3 n){
  vec3 acc = vec3(0.);
  float k = floor(p.x/25. + .5);
  for(int i=-1;i<=1;i++){
    vec3 lp = vec3((k+float(i))*25., 7.2, -4.2);
    vec3 d = lp - p; float r2 = dot(d,d);
    float nd = max(dot(n, normalize(d)), 0.)*.8+.2;
    acc += vec3(1.,.52,.18) * nd * 26. / (1. + r2);
  }
  for(int i=0;i<4;i++){
    vec3 d = spotPos[i] - p; float r2 = dot(d,d);
    float nd = max(dot(n, normalize(d)), 0.)*.8+.2;
    acc += spotCol[i] * nd / (1. + r2*.25);
  }
  return acc;
}
vec3 applyFog(vec3 c, vec3 p, float mul){
  float d = length(p - camPos);
  float f = exp(-pow(fogDensity*mul*d, 2.));
  // a little height fog for depth layering
  float h = exp(-max(p.y,0.)*.004);
  f *= mix(1., .55, h*(1.-exp(-d*.002)));
  return mix(fogColor, c, clamp(f,0.,1.));
}
`;

const BASIC_VS = /* glsl */ `
precision highp float;
attribute vec3 position; attribute vec3 normal; attribute vec2 uv;
uniform mat4 world; uniform mat4 viewProjection;
varying vec3 vW; varying vec3 vN; varying vec2 vUV;
void main(){
  vec4 w = world*vec4(position,1.);
  vW = w.xyz; vN = normalize(mat3(world)*normal); vUV = uv;
  gl_Position = viewProjection*w;
}`;

// ---------- Panel-block facade ----------
const FACADE_FS = /* glsl */ `
#extension GL_OES_standard_derivatives : enable
precision highp float;
varying vec3 vW; varying vec3 vN; varying vec2 vUV;
${COMMON}
${LIGHTING}
uniform float windowBoost;

void main(){
  vec3 n = normalize(vN);
  vec3 p = vW;
  // roof
  if (n.y > .5) {
    vec3 c = vec3(.09,.09,.1) * (.7+.3*vnoise(p.xz*.3));
    c += vec3(.75,.8,.9)*.06 * smoothstep(.4,.8,vnoise(p.xz*.15)); // snow on roof
    gl_FragColor = vec4(applyFog(c + c*lampLight(p,n), p, 1.), 1.); return;
  }
  float face = abs(n.z) > .5 ? sign(n.z) : 2.*sign(n.x);
  float u = abs(n.z) > .5 ? p.x : p.z;
  float y = p.y;
  vec2 cellSize = vec2(3.2, 2.8);
  vec2 g = vec2(u, y) / cellSize;
  vec2 cell = floor(g); vec2 f = fract(g);
  float bh = hash31(vec3(cell, face*7.31));
  float panelH = hash21(cell*1.7 + face);

  // concrete: per-panel tint, grime, rust streaks under windows
  vec3 concrete = mix(vec3(.16,.16,.15), vec3(.22,.21,.19), panelH);
  concrete = mix(concrete, vec3(.2,.25,.28), step(.93, hash21(vec2(floor(u/16.), face)))*.6); // repaired blue-grey strip
  float grime = fbm(vec2(u*.35, y*.08));
  concrete *= .55 + .55*grime;
  float streak = smoothstep(.55,.0,f.y) * smoothstep(.45,.5,f.x)*smoothstep(.65,.6,f.x) * vnoise(vec2(u*9., y*.6));
  concrete = mix(concrete, vec3(.30,.16,.08), streak*.55*step(.6,bh));
  // panel joints
  vec2 fw = fwidth(g);
  float lod = smoothstep(.12, .45, max(fw.x, fw.y));
  vec2 jd = min(f, 1.-f);
  float joint = 1. - smoothstep(0., fw.x*1.5+.015, jd.x) * smoothstep(0., fw.y*1.5+.02, jd.y);
  concrete *= 1. - joint*.45*(1.-lod);

  // window
  bool ground = y < 2.8;
  vec2 wmin = vec2(.22,.30), wmax = vec2(.78,.82);
  vec2 aa = fw*1.2 + .004;
  float win = smoothstep(wmin.x-aa.x, wmin.x+aa.x, f.x) * smoothstep(wmax.x+aa.x, wmax.x-aa.x, f.x)
            * smoothstep(wmin.y-aa.y, wmin.y+aa.y, f.y) * smoothstep(wmax.y+aa.y, wmax.y-aa.y, f.y);
  if (ground) win *= .0;

  float lit = step(.58, bh);
  // slow switching windows
  lit = max(lit, step(.985, hash21(cell + floor(time*.07 + bh*3.))));
  vec3 wc;
  float kind = hash21(cell*3.1 + face);
  if (kind < .62) wc = vec3(1.,.62,.28);          // warm lamp
  else if (kind < .80) wc = vec3(1.,.82,.55);     // bare bulb
  else if (kind < .94) wc = vec3(.35,.55,1.)*(.55+.45*vnoise(vec2(time*7., bh*40.))); // TV flicker
  else if (kind < .98) wc = vec3(1.,.12,.08);     // red lamp
  else wc = vec3(.3,1.,.45);                       // weird green
  // interior: lamp hotspot, curtains, silhouettes
  vec2 wf = (f - wmin)/(wmax - wmin);
  float hot = exp(-pow(length((wf - vec2(.5,.85))*vec2(1.,1.6)),2.)*3.);
  float curtain = smoothstep(.2,.0,wf.x)+smoothstep(.8,1.,wf.x);
  curtain *= .6 + .4*sin(wf.y*60. + bh*20.);
  float frame = step(abs(wf.x-.5), .025) + step(abs(wf.y-.62), .02);
  vec3 interior = wc * (.35 + 1.3*hot) * (1. - .6*curtain) * (1. - frame*.9);
  interior *= mix(1., .15, step(.9, hash21(cell*5.3)) * step(.25, wf.y) * step(abs(wf.x-.45),.12)); // someone standing in window
  vec3 darkGlass = vec3(.02,.025,.035) + vec3(.05,.06,.09)*smoothstep(.0,1.,wf.y);
  vec3 glass = mix(darkGlass, interior * windowBoost, lit);

  // distant average (anti-moire)
  vec3 avgWin = vec3(1.,.66,.33) * .42 * .29 * .55 * windowBoost;
  avgWin *= .25 + 1.5*hash21(floor(g/vec2(6.,4.)) + face) * (.6+.4*vnoise(g*.05));
  vec3 lit0 = concrete*(.22 + 1.5*lampLight(p,n));
  vec3 detail = mix(lit0, glass, win);
  vec3 far = lit0*.8 + avgWin * (ground ? 0. : 1.);
  vec3 c = mix(detail, far, lod);
  c += vec3(.08,.1,.16) * .05 * max(n.y+.3, 0.); // sky bounce
  float fogMul = mix(1., .62, win*lit*(1.-lod));
  fogMul = mix(fogMul, .3, lod);
  gl_FragColor = vec4(applyFog(c, p, fogMul), 1.);
}`;

// ---------- Birch bark ----------
const BIRCH_FS = /* glsl */ `
precision highp float;
varying vec3 vW; varying vec3 vN; varying vec2 vUV;
${COMMON}
${LIGHTING}
void main(){
  vec3 n = normalize(vN);
  vec2 q = vec2(vUV.x*6.2831, vW.y*6.);
  float marks = smoothstep(.62,.72, vnoise(vec2(q.x*1.3, q.y*.55)) * vnoise(vec2(q.x*.4, q.y*3.)) * 2.2);
  float lenti = step(.86, vnoise(vec2(q.x*3., q.y*1.5)));
  vec3 c = vec3(.86,.85,.8) * (.8+.2*vnoise(q*2.));
  c = mix(c, vec3(.05,.05,.05), max(marks, lenti*.7));
  c = mix(c, vec3(.15,.13,.1), smoothstep(.6,.0,vW.y)); // dark base
  vec3 l = lampLight(vW, n) + vec3(.14,.16,.22)*(.5+.5*n.y) + vec3(.06);
  gl_FragColor = vec4(applyFog(c*l, vW, 1.), 1.);
}`;

// ---------- Emissive (neon, lamp heads, signs) ----------
const EMIS_FS = /* glsl */ `
precision highp float;
varying vec3 vW; varying vec3 vN; varying vec2 vUV;
${COMMON}
${LIGHTING}
uniform vec3 color; uniform float intensity; uniform float flicker; uniform float useTex; uniform float seed; uniform float fogMul;
uniform sampler2D tex;
void main(){
  float fl = 1.;
  if (flicker > 0.) {
    float t = time*14. + seed*31.;
    fl = mix(1., step(.25, vnoise(vec2(t, seed))) * (.75+.25*vnoise(vec2(t*3., 1.))), flicker);
  }
  vec4 tc = useTex > .5 ? texture2D(tex, vUV) : vec4(1.);
  vec3 c = color * intensity * fl * tc.rgb;
  float d = length(vW - camPos);
  float f = exp(-pow(fogDensity*fogMul*d, 2.));
  gl_FragColor = vec4(mix(fogColor*(useTex>.5?0.:1.), c, f), tc.a);
}`;

// ---------- Fake volumetric light cone (additive) ----------
const CONE_FS = /* glsl */ `
precision highp float;
varying vec3 vW; varying vec3 vN; varying vec2 vUV;
${COMMON}
uniform vec3 camPos; uniform vec3 color; uniform float apexY; uniform float height; uniform float time; uniform float fogDensity;
void main(){
  vec3 v = normalize(camPos - vW);
  float edge = pow(abs(dot(normalize(vN), v)), 1.6);
  float t = clamp((apexY - vW.y)/height, 0., 1.);
  float a = edge * pow(1.-t, 1.4) * (.75 + .25*vnoise(vec2(vW.x*.5 + time*.3, vW.y*.8 - time*.4)));
  float d = length(vW - camPos);
  a *= exp(-pow(fogDensity*.8*d,2.)) * smoothstep(.0,2.,d);
  gl_FragColor = vec4(color*a*.32, 1.);
}`;

// ---------- Sky ----------
const SKY_FS = /* glsl */ `
precision highp float;
varying vec3 vW; varying vec3 vN; varying vec2 vUV;
${COMMON}
uniform vec3 camPos; uniform vec3 fogColor; uniform float time; uniform vec3 moonDir;
void main(){
  vec3 d = normalize(vW - camPos);
  float h = clamp(d.y, -1., 1.);
  vec3 zen = vec3(.008,.01,.025);
  vec3 hor = fogColor*1.0;
  vec3 c = mix(hor, zen, pow(smoothstep(-.02, .55, h), .7));
  // sodium glow of the city on the low clouds
  c += vec3(.35,.14,.05) * .10 * exp(-max(h,0.)*9.);
  // clouds
  vec2 cp = d.xz/(max(h,.03)) * 1.4 + vec2(time*.01, 0.);
  float cl = smoothstep(.45,.85, fbm(cp*.6));
  c = mix(c, vec3(.05,.045,.06) + vec3(.28,.12,.05)*.12*exp(-h*3.), cl*smoothstep(.0,.25,h)*.85);
  // moon
  float m = dot(d, normalize(moonDir));
  float disc = smoothstep(.9994, .9997, m);
  c += vec3(.95,.9,.8) * disc * 2.4 * (1.-cl*.7);
  c += vec3(.5,.55,.7) * pow(max(m,0.), 300.) * .5 + vec3(.2,.22,.3)*pow(max(m,0.),18.)*.12;
  gl_FragColor = vec4(c, 1.);
}`;

// ---------- Sprite (cut-out characters with fake scene lighting) ----------
const SPRITE_FS = /* glsl */ `
precision highp float;
varying vec3 vW; varying vec3 vN; varying vec2 vUV;
${COMMON}
${LIGHTING}
uniform sampler2D tex; uniform float rim; uniform vec3 tint; uniform float keyGreen;
void main(){
  vec4 t = texture2D(tex, vUV);
  if (keyGreen > .5) {
    float g = t.g - max(t.r, t.b);
    t.a *= 1. - smoothstep(.12, .3, g);
    t.g = min(t.g, max(t.r, t.b)*1.1); // despill
  }
  if (t.a < .5) discard;
  vec3 n = normalize(camPos - vW); n.y = 0.; n = normalize(n);
  vec3 l = lampLight(vW, n) + vec3(.16,.18,.25) + tint;
  vec3 c = t.rgb * l;
  // rim from edges of alpha (fake back light)
  float e = 0.;
  vec2 px = vec2(.004);
  e += 1. - texture2D(tex, vUV + vec2(px.x,0.)).a;
  e += 1. - texture2D(tex, vUV - vec2(px.x,0.)).a;
  e += 1. - texture2D(tex, vUV + vec2(0.,px.y)).a;
  c += rim * clamp(e,0.,1.) * vec3(.9,.55,.3);
  gl_FragColor = vec4(applyFog(c, vW, 1.), 1.);
}`;

// ---------- VHS / CRT post ----------
const VHS_FS = /* glsl */ `
precision highp float;
varying vec2 vUV;
uniform sampler2D textureSampler;
uniform float time; uniform float glitch; uniform vec2 res; uniform float fade;
${COMMON}
void main(){
  vec2 uv = vUV;
  // barrel
  vec2 cc = uv - .5; float r2 = dot(cc,cc);
  uv = .5 + cc*(1. + .045*r2);
  // tape wobble & tracking tear
  float line = floor(uv.y*res.y/2.);
  float wob = (vnoise(vec2(time*2.5, uv.y*8.)) - .5) * .0016;
  float tear = step(.985 - glitch*.25, hash21(vec2(line*.02, floor(time*20.)))) * (hash11(line+time)-.5)*.06*(.25+glitch);
  float band = smoothstep(.03,.0,abs(uv.y - fract(time*.07))) * .004;
  uv.x += wob + tear + band + glitch*.02*sin(uv.y*90.+time*40.);
  float ca = .0018 + glitch*.012;
  vec3 c;
  c.r = texture2D(textureSampler, uv + vec2(ca,0.)).r;
  c.g = texture2D(textureSampler, uv).g;
  c.b = texture2D(textureSampler, uv - vec2(ca,0.)).b;
  // chroma bleed
  vec3 bl = (texture2D(textureSampler, uv + vec2(.003,0.)).rgb + texture2D(textureSampler, uv - vec2(.003,0.)).rgb)*.5;
  float Y = dot(c, vec3(.299,.587,.114));
  c = mix(c, vec3(Y) + (bl - vec3(dot(bl, vec3(.299,.587,.114)))), .35);
  // grade: teal shadows, sodium highlights
  float L = dot(c, vec3(.333));
  c = mix(c*vec3(.82,1.02,1.12), c*vec3(1.1,.98,.85), smoothstep(.05,.6,L));
  c = (c - .5)*1.06 + .5;
  // scanlines + noise
  float sl = .9 + .1*sin(vUV.y*res.y*3.14159);
  c *= sl;
  c += (hash21(vUV*res + time*60.) - .5) * (.05 + glitch*.25);
  // edge darkening outside barrel
  float inb = step(0., uv.x)*step(uv.x,1.)*step(0.,uv.y)*step(uv.y,1.);
  c *= inb * smoothstep(.75, .25, r2*1.6+.0);
  c *= fade;
  gl_FragColor = vec4(max(c,0.), 1.);
}`;

// ---------- Generic lit prop ----------
const PROP_FS = /* glsl */ `
precision highp float;
varying vec3 vW; varying vec3 vN; varying vec2 vUV;
${COMMON}
${LIGHTING}
uniform vec3 albedo; uniform float useTex; uniform sampler2D tex; uniform float rust;
void main(){
  vec3 n = normalize(vN);
  vec3 c = albedo;
  if (useTex > .5) c *= texture2D(tex, vUV).rgb;
  float g = fbm(vW.xy*.7 + vW.zy*.7);
  c *= .7 + .5*g;
  c = mix(c, vec3(.32,.14,.06), rust*smoothstep(.45,.8,fbm(vW.xz*1.3+vW.y*2.)));
  vec3 l = lampLight(vW, n) + vec3(.13,.15,.21)*(.6+.4*n.y) + vec3(.05);
  if (n.y > .6) c = mix(c, vec3(.75,.78,.85), smoothstep(.4,.6,vnoise(vW.xz*2.))*.8); // snow on top
  gl_FragColor = vec4(applyFog(c*l, vW, 1.), 1.);
}`;

// ---------- Wet ground with planar reflection ----------
const GROUND_VS = /* glsl */ `
precision highp float;
attribute vec3 position; attribute vec3 normal; attribute vec2 uv;
uniform mat4 world; uniform mat4 viewProjection;
varying vec3 vW; varying vec4 vClip;
void main(){
  vec4 w = world*vec4(position,1.);
  vW = w.xyz;
  gl_Position = viewProjection*w;
  vClip = gl_Position;
}`;
const GROUND_FS = /* glsl */ `
precision highp float;
varying vec3 vW; varying vec4 vClip;
${COMMON}
${LIGHTING}
uniform sampler2D mirror;
void main(){
  vec3 p = vW; vec3 n = vec3(0.,1.,0.);
  float road = step(-12.5, p.z) * step(p.z, -4.);
  float walk = step(-4., p.z) * step(p.z, 4.5);
  // asphalt
  vec3 c = vec3(.07,.07,.075) * (.6 + .6*fbm(p.xz*.8));
  float crack = smoothstep(.012, .0, abs(fbm(p.xz*.35) - .5)) * .8;
  c *= 1. - crack*.6;
  // sidewalk slabs
  vec2 s = fract(p.xz/1.5);
  float slab = step(.04, s.x)*step(.04, s.y);
  vec3 cw = vec3(.16,.16,.16) * (.7 + .5*hash21(floor(p.xz/1.5))) * mix(.4, 1., slab);
  c = mix(c, cw, walk);
  // curb
  c = mix(c, vec3(.35,.35,.33), smoothstep(.12,.0,abs(p.z+4.))*1.);
  // faded centre line
  float dash = step(.5, fract(p.x/6.)) * smoothstep(.12,.0,abs(p.z+8.25)) * road;
  c = mix(c, vec3(.55,.5,.35), dash*.5*(.4+.6*vnoise(p.xz*3.)));
  // snow and puddles
  float snowN = fbm(p.xz*.18 + 7.);
  float edgeSnow = 1. - road*.7;
  float snow = smoothstep(.55, .68, snowN*edgeSnow + (1.-road-walk)*.12);
  float puddle = smoothstep(.48, .56, fbm(p.xz*.09 + 3.)) * (1. - snow);
  vec3 cs = vec3(.62,.66,.74) * (.8 + .2*vnoise(p.xz*4.));
  c = mix(c, cs, snow);
  // reflection
  vec2 suv = vClip.xy / vClip.w * .5 + .5;
  vec2 rip = vec2(vnoise(p.xz*2.3 + time*.3) - .5, vnoise(p.xz*2.1 - time*.25 + 9.) - .5);
  vec2 off = rip * mix(.018, .004, puddle);
  vec3 refl = texture2D(mirror, suv + off).rgb;
  vec3 V = normalize(camPos - p);
  float fres = .05 + .95*pow(1. - max(V.y, 0.), 5.);
  float refAmt = mix(.22, .95, puddle) * (1. - snow*.92) * mix(.35, 1., fres);
  vec3 lit = c * (lampLight(p, n)*.9 + vec3(.06,.07,.1));
  vec3 col = lit*(1.-refAmt*.6) + refl*refAmt;
  gl_FragColor = vec4(applyFog(col, p, 1.), 1.);
}`;

export function registerShaders(BABYLON) {
  S_extra(BABYLON);
  const S = BABYLON.Effect.ShadersStore;
  S.basicVertexShader = BASIC_VS;
  S.facadeFragmentShader = FACADE_FS;
  S.birchFragmentShader = BIRCH_FS;
  S.emisFragmentShader = EMIS_FS;
  S.coneFragmentShader = CONE_FS;
  S.skyFragmentShader = SKY_FS;
  S.spriteFragmentShader = SPRITE_FS;
  S.vhsFragmentShader = VHS_FS;
}

function S_extra(BABYLON) {
  const S = BABYLON.Effect.ShadersStore;
  S.propFragmentShader = PROP_FS;
  S.groundVertexShader = GROUND_VS;
  S.groundFragmentShader = GROUND_FS;
}
