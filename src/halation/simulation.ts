/**
 * All particle state stays on the GPU. Float textures store world position
 * plus excitation, and velocity plus a slowly advected color coordinate.
 */

export const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
`

export const QUAD = `${HEAD}
out vec2 uv;
void main() {
  uv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(uv * 2. - 1., 0., 1.);
}
`

export const SHARED = `
uniform vec4 uBalls[4];
uniform vec4 uSpin[4];
uniform vec4 uBeat[4];
uniform vec4 uAudio;
uniform vec4 uPulse;
uniform float uTime;
uniform float uDt;
uniform int uWidth;
uniform sampler2D uPos, uVel;
vec3 safeUnit(vec3 v) { return v * inversesqrt(max(.000001, dot(v,v))); }
ivec2 slot(int id) { return ivec2(id % uWidth, id / uWidth); }
float hash(uint n) {
  n ^= n >> 16; n *= 0x7feb352du;
  n ^= n >> 15; n *= 0x846ca68bu;
  n ^= n >> 16;
  return float(n >> 8) * (1.0 / 16777216.);
}
`

export const SEED = `${HEAD}${SHARED}
layout(location=0) out vec4 pos;
layout(location=1) out vec4 vel;
void main() {
  uint id = uint(int(gl_FragCoord.y)*uWidth + int(gl_FragCoord.x)) * 37u;
  float a = hash(id) * 6.2831853;
  float b = hash(id+1u) * 6.2831853;
  float c = hash(id+2u);
  float fuzz = hash(id+3u) + hash(id+4u) + hash(id+5u) - 1.5;
  float r = .80 + .18*sin(3.*a+.32) + .14*cos(5.*a + sin(2.*a));
  float w = .33 + .14*sin(3.*a+.7) + .09*cos(5.*a);
  float ribbon = b + .67*sin(4.*a) + .32*sin(7.*a+3.*b);
  float thick = w * (.93 + .22*fuzz + .21*cos(3.*ribbon+2.*a));
  r += thick*cos(ribbon);
  vec3 p = vec3(cos(a)*r*1.14, sin(a)*r*.94, .38*sin(2.*a) + thick*sin(ribbon));
  p += .092 * sin(4.1*p.yzx + 1.57*sin(4.8*p.zxy));
  // A torn sheet through the middle and a diffuse, less populated exterior.
  if(c > .67) {
    float h = 2.*hash(id+7u)-1.;
    p = vec3(h*1.29, .43*sin(h*4.3) + .24*cos(b) + .08*fuzz, .55*cos(h*4.6) + .41*sin(b));
    p += .11*cos(5.*p.zxy + 4.*p.yzx);
  }
  if(c < .17) p *= .95 + .63*hash(id+8u);
  p += .046 * (vec3(hash(id+9u),hash(id+10u),hash(id+11u)) - .5);
  vec3 v = .61 * vec3(-p.y,p.x,.33*cos(3.*a)) + .17*sin(5.*p.zxy);
  pos = vec4(p, .065);
  vel = vec4(v, .55 + .24*sin(a) + .13*cos(4.*b));
}
`

// Flatten Z slices into eight columns. Integer scatter uses the nearest
// voxel. The solver smooths a 7-point stencil before trilinear gathering.
const GRID = `
uniform int uGrid;
uniform float uVoxelMass;
uniform sampler2D uField;
ivec2 atlas(ivec3 p) {
  return p.xy + ivec2(p.z % 8, p.z / 8) * uGrid;
}
vec3 cell(vec3 p) {
  return clamp((p*(1./4.0) + .5)*float(uGrid)-.5, vec3(.001), vec3(float(uGrid)-1.001));
}
vec2 atlasSize() { return vec2(8*uGrid, uGrid*uGrid/8); }
`

export const SCATTER = `${HEAD}${SHARED}${GRID}
out vec4 flow;
void main() {
  ivec2 index = slot(gl_VertexID);
  vec3 p = texelFetch(uPos, index, 0).xyz;
  vec3 v = texelFetch(uVel, index, 0).xyz;
  ivec2 bin = atlas(ivec3(cell(p)+.5));
  gl_Position = vec4((vec2(bin)+.5) / atlasSize() * 2. - 1., 0., 1.);
  gl_PointSize = 1.;
  flow = vec4(v, 1.) * uVoxelMass;
}
`

export const ACCUMULATE = `${HEAD}
in vec4 flow;
out vec4 moment;
void main() { moment = flow; }
`

export const RESOLVE = `${HEAD}${GRID}
out vec4 field;
vec4 fetch(ivec3 p) {
  return texelFetch(uField, atlas(clamp(p, ivec3(0), ivec3(uGrid-1))), 0);
}
void main() {
  ivec2 q = ivec2(gl_FragCoord.xy);
  ivec3 p = ivec3(q % uGrid, q.x/uGrid + 8*(q.y/uGrid));
  vec4 c = fetch(p);
  vec4 l = fetch(p-ivec3(1,0,0)), r = fetch(p+ivec3(1,0,0));
  vec4 b = fetch(p-ivec3(0,1,0)), t = fetch(p+ivec3(0,1,0));
  vec4 f = fetch(p-ivec3(0,0,1)), k = fetch(p+ivec3(0,0,1));
  vec4 local = (c*3. + l+r+b+t+f+k) / 9.;
  vec3 gradient = vec3(r.w-l.w, t.w-b.w, k.w-f.w) / (1.45 + 2.*local.w);
  // Average headings align. At the thin edges, seek neighbors. Within a
  // dense fold, let pressure turn the same gradient into separation.
  float pressure = mix(.24, -.43, smoothstep(1.15, 5.9, local.w));
  vec3 mean = local.xyz / max(.001, local.w);
  field = vec4(mean + gradient*pressure, local.w);
}
`

export const STEP = `${HEAD}${SHARED}${GRID}
layout(location=0) out vec4 nextPos;
layout(location=1) out vec4 nextVel;
vec4 localFlow(vec3 p) {
  vec3 q = cell(p);
  ivec3 bin = ivec3(q);
  vec2 xy = fract(q.xy)+.5;
  vec2 size = atlasSize();
  vec4 a = texture(uField, (vec2(atlas(bin)) + xy)/size);
  vec4 b = texture(uField, (vec2(atlas(bin+ivec3(0,0,1))) + xy)/size);
  return mix(a, b, fract(q.z));
}
void main() {
  ivec2 index = ivec2(gl_FragCoord.xy);
  vec4 P = texelFetch(uPos, index, 0);
  vec4 V = texelFetch(uVel, index, 0);
  vec3 p = P.xyz, v = V.xyz;
  float t = uTime;
  uint uid = uint(index.x+index.y*uWidth);
  vec3 seed = vec3(hash(uid*31u), hash(uid*31u+1u), hash(uid*31u+2u));
  // A coherent core with a smaller, light outer population.
  float free = smoothstep(.60, 1., hash(uid+923u));
  vec3 flockOffset = (seed-.5) * (.014 + free*.086);
  vec4 flock = localFlow(p);
  float align = smoothstep(.08, 1.55, flock.w);
  vec3 force = (flock.xyz - v) * (align * 5.3);
  // Low-frequency, divergence-free carrier current. The second octave folds
  // thin sheets back into the body of the flock.
  vec3 q = (p+flockOffset)*2.78 + vec3(.62*t, -.67*t, .85*t);
  vec3 wind = sin(q.yzx) + cos(q.zxy * 1.34);
  wind += .52 * sin(2.48*q.zxy + cos(2.97*q.yzx));
  wind += .23 * cos(5.23*q.yzx + sin(3.52*q.zxy));
  force += wind * (1.67 + uAudio.y*.74) + vec3(-p.y, p.x, .0)*1.31;
  // A small per-particle circulation prevents perfectly aligned sheets
  // collapsing into identical trajectories over a long session.
  force += (.083 + .117*seed.z + free*.72) * sin(vec3(t*2.3, -t*2.8, t*3.4)+6.28*seed);
  force += .91 * sin(14.*p.yzx + 4.2*wind.zxy + .83*t);
  float hue = 0., weight = 0., energy = 0.;
  for (int i=0;i<4;++i) {
    vec3 d = p - uBalls[i].xyz;
    float r2 = max(.0001, dot(d,d));
    float r = sqrt(r2), rad = uBalls[i].w;
    vec3 n = d/r;
    float zone = 1./(1. + 5.0*r2);
    float tug = smoothstep(rad*1.24, rad*3.4, r) * 6.3;
    float repel = 1. - smoothstep(rad*.87, rad*2.12, r);
    vec3 tang = cross(uSpin[i].xyz, n)*uSpin[i].w;
    float shock = uBeat[i].y * (1. - smoothstep(.23, 1.54, r)) * (.87 + (.15+free*.84)*(seed.y-.5));
    force += n * ((30.*repel-tug)*zone + 29.*shock);
    force += tang * (zone*(11.8 + 4.*uAudio.x + 6.*uBeat[i].z) + 9.*shock);
    // Narrower event front travels beyond the initial push.
    float edge = r - rad - uBeat[i].w * 1.14;
    force += n * (5.*uBeat[i].z * exp(-48.*edge*edge));
    energy += shock + zone*(uBeat[i].x*.26 + .16*repel);
    float w = zone * zone;
    hue += w*(.11 + .247*float(i));
    weight += w;
  }
  float extent = length(p);
  force -= p * (.53 + 11.2*smoothstep(.77, 1.83, extent));
  // Exponential drag with the constant-force solution and a midpoint
  // position step. All rates and velocities are in seconds and world units.
  float drag = 1.52 - .21*uPulse.y;
  float h = uDt*(1.14+.10*uAudio.y + .27*uPulse.y);
  float keep = exp(-drag*h);
  vec3 speed = v*keep + force*((1.-keep)/drag);
  float cap = 2.19 + 1.63*uPulse.y + uAudio.x*.3;
  speed *= min(1., cap*inversesqrt(max(.00001, dot(speed,speed))));
  vec3 next = p + (v + speed)*(.5*h);
  float heat = max(P.w*exp(-uDt*3.65), energy);
  float col = mix(V.w, hue/max(.001, weight), 1.-exp(-uDt*1.44));
  nextPos = vec4(next, heat);
  nextVel = vec4(speed, col);
}
`

export const SIMULATION_SHADERS = {
  head: HEAD,
  quad: QUAD,
  shared: SHARED,
  seed: SEED,
  scatter: SCATTER,
  accumulate: ACCUMULATE,
  resolve: RESOLVE,
  step: STEP,
} as const
