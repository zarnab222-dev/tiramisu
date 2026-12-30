/**
 * Additive shutter-shaped grains -> refractive orbs and diffraction -> bloom
 * -> theme-aware optical composite (midnight camellia glow or frosted sakura
 * watercolor absorption over warm blossom paper).
 */

import { HEAD, SHARED } from './simulation'

const OPTICS = `
uniform vec2 uResolution;
uniform float uScale;
uniform mat3 uCamera;
uniform vec4 uLens[4];
uniform vec3 uColors[4];
uniform float uCount;
uniform float uGentle;
float unitSize() { return min(uResolution.x, uResolution.y); }
vec3 spectrum(float t) {
  vec3 a = mix(uColors[0], uColors[1], smoothstep(.05, .51, t));
  vec3 b = mix(uColors[2], uColors[3], smoothstep(.76, 1.07, t));
  return mix(a, b, smoothstep(.42, .77, t));
}
`

export const DUST = `${HEAD}${SHARED}${OPTICS}
out vec3 light;
out vec3 shape;
void main() {
  int id = gl_VertexID;
  vec4 P = texelFetch(uPos, slot(id), 0);
  vec4 V = texelFetch(uVel, slot(id), 0);
  vec3 p = uCamera * P.xyz;
  vec3 v = uCamera * V.xyz;
  float size = unitSize(), z = 4.8/max(1.2, 4.8-p.z);
  vec2 screen = p.xy*uScale*z;
  gl_Position = vec4(screen*2.*size/uResolution, 0., 1.);
  vec2 delta = (v.xy + v.z*screen/(uScale*4.8))*z;
  float move = length(delta);
  float seed = hash(uint(id)+23u);
  float nearest = 10., halo = .0, occult = 1.;
  for (int i=0;i<4;++i) {
    vec3 d = P.xyz-uBalls[i].xyz;
    float dist = dot(d,d);
    nearest = min(nearest, dist);
    halo += (.26 + uBeat[i].x*3.4)/(.54 + dist*7.5);
    vec2 offset = screen - uLens[i].xy;
    float mask = dot(offset,offset)/(uLens[i].z*uLens[i].z);
    if(p.z < uLens[i].w) occult *= smoothstep(.74, 1.18, mask);
  }
  float mixHue = .022 + .754*V.w + .184*sin(3.3*P.x + 1.7*P.z + uTime*.52)
                       + .176*cos(3.3*P.y - uTime*.43) + .047*P.w - .077*uPulse.y + .13*(seed-.5);
  vec3 col = spectrum(mixHue);
  float nearOrb = 1./(1.+nearest*6.);
  float face = .5+.5*sin(4.2*P.z-2.8*P.x+2.*sin(2.4*P.y+1.7*P.x+.71*uTime));
  float spark = step(.986, seed);
  float iris = (.052 + halo*.78 + (1.35-1.06*uGentle)*P.w + nearOrb*1.01) * (.12 + 1.62*face*face);
  float fog = smoothstep(-1.82, .62, p.z)*.72 + .28;
  float ignition = 1. + .47*uPulse.x*uPulse.x + (.32-.30*uGentle)*P.w*uPulse.y;
  float flux = iris*ignition*occult*fog*(.52+seed*.84+spark*2.45);
  col = mix(col, vec3(1., .91, .94), clamp(.005 + .10*P.w + .38*spark + .086*nearOrb + .07*uPulse.x, .0, .6));
  // Conserve energy across density settings. Keep the smallest grains under
  // a pixel optically, with a soft footprint to avoid flicker.
  float sampling = size*inversesqrt(uCount);
  float defocus = smoothstep(.62, 1.84, abs(p.z-.27));
  float width = clamp(.61 + sampling*.275, .92, 2.7) * z * (.95+.37*seed + spark*.5) + defocus*1.08;
  float streak = clamp(move*size*.0029, .15, 7.)*(.51+.52*seed + .22*uAudio.w);
  float lengthPx = width + streak;
  gl_PointSize = ceil(lengthPx);
  shape = vec3(delta/max(.0001, move), lengthPx/max(.5, width));
  float gain = pow(sampling, 1.70)*1.36 / max(.66, width * lengthPx);
  light = col * (gain * flux);
}
`

export const GRAIN = `${HEAD}
in vec3 light;
in vec3 shape;
out vec4 hdr;
void main() {
  vec2 d = gl_PointCoord * 2. - 1.;
  d.y *= -1.;
  float along = dot(d, shape.xy);
  float across = dot(d, vec2(shape.y, -shape.x))*shape.z;
  float value = exp(-3.1*(along*along+across*across)) * (1.+.47*along);
  hdr = vec4(light*value, 0.);
}
`

export const STREAKS = `${HEAD}${SHARED}${OPTICS}
out vec3 radiance;
void main() {
  int index = gl_VertexID/2;
  float edge = float(gl_VertexID & 1);
  int id = index / 6;
  float t = (float(index%6) + edge) / 6.;
  vec4 P = texelFetch(uPos, slot(id), 0);
  vec4 V = texelFetch(uVel, slot(id), 0);
  float seed = hash(uint(id)+777u);
  float dt = (.014+.087*seed + .065*uPulse.y)*t;
  vec3 w = P.xyz - V.xyz*dt;
  w += 3.*dt*dt*cross(safeUnit(P.xyz), V.xyz);
  vec3 p = uCamera*w;
  vec2 coord = p.xy*uScale*4.8/max(1.2, 4.8-p.z);
  gl_Position = vec4(2.*coord*unitSize()/uResolution, 0., 1.);
  float level = (.048+.16*uPulse.y+.14*P.w)*seed*seed*(1.-t);
  radiance = spectrum(.36+.44*V.w)*level;
}
`

export const FILAMENT = `${HEAD}
in vec3 radiance;
out vec4 color;
void main() { color = vec4(radiance, 0.); }
`

export const WISPS = `${HEAD}${SHARED}${OPTICS}
out vec3 glow;
out float sparkle;
void main() {
  uint id = uint(gl_VertexID)*17u;
  float a = hash(id)*6.2831853 + uTime*.053;
  float angle = hash(id+1u)*6.2831853;
  float z = 2.*hash(id+2u)-1.;
  float r = sqrt(max(.00001, 1.-z*z));
  vec3 p = vec3(cos(a)*r, sin(a)*r, z)*(1.06+2.12*hash(id+3u));
  p += .053*sin(p.yzx*2.+uTime*.31);
  p = uCamera*p;
  float f = 4.8/max(1.2, 4.8-p.z);
  vec2 screen = p.xy*uScale*f;
  gl_Position = vec4(screen*2.*unitSize()/uResolution, 0., 1.);
  sparkle = pow(hash(id+4u), 3.);
  float pulse = .55 + .45*sin(angle+uTime*.71);
  gl_PointSize = max(1.7, unitSize()*.0027 + sparkle*1.54 + 1.1*f);
  vec3 color = spectrum(.23+.48*hash(id+5u));
  glow = color * (.0023+.086*sparkle*pulse*pulse)*(.58+.42*min(1.,f))*(1.+.6*uPulse.w);
}
`

export const SPECK = `${HEAD}
in vec3 glow;
in float sparkle;
out vec4 color;
void main() {
  vec2 p = gl_PointCoord*2.-1.;
  vec2 aberration = vec2(.22, -.055)*sparkle;
  vec2 r = p+aberration, b = p-aberration;
  color = vec4(glow*exp(-9.*vec3(dot(r,r), dot(p,p), dot(b,b))), 0.);
}
`

export const EJECTA = `${HEAD}${SHARED}${OPTICS}
out vec3 radiance;
void main() {
  int bolt = gl_VertexID/12;
  int o = bolt/72;
  float along = float((gl_VertexID%12)/2 + (gl_VertexID&1))/6.;
  uint id = uint(bolt*31);
  float life = uBeat[o].w;
  float seed = hash(id);
  float heat = uBeat[o].z;
  float start = hash(id+1u)*6.2831853 + .14*uTime;
  float angle = start + (hash(id+2u)-.5)*life*life*(1.+along*.65);
  float radius = uLens[o].z * (.9 + (3.+2.2*seed)*life + (.23+1.24*seed)*along);
  vec2 coord = uLens[o].xy + vec2(cos(angle), sin(angle))*radius;
  gl_Position = vec4(2.*coord*unitSize()/uResolution, 0., 1.);
  float level = smoothstep(.13, .9, heat)*sin(3.141592*along)*(.022+.32*seed*seed);
  radiance = spectrum(.47+.28*hash(id+3u))*level*(1.-.7*uGentle);
}
`

export const LENS = `${HEAD}${SHARED}${OPTICS}
uniform sampler2D uImage;
in vec2 uv;
out vec4 luminous;
float rand1(float n) { return fract(sin(mod(n, 8192.)*36.19)*197.28); }
float noise1(float t) {
  float n = floor(t);
  float f = smoothstep(0., 1., fract(t));
  return mix(rand1(n), rand1(n+1.), f);
}
void main() {
  float size = unitSize();
  vec2 q = (uv-.5)*uResolution / size;
  vec2 lookup = q, shift = vec2(0.);
  vec3 corona = vec3(0.);
  float transmission = 1.;
  for (int i=0;i<4;++i) {
    vec2 delta = q-uLens[i].xy;
    float d = length(delta);
    float radius = uLens[i].z;
    float r = max(.0001, d/radius);
    if(r > 7.6) continue;
    vec2 dir = delta/max(d, .00001);
    float a = d > .000001 ? atan(dir.y, dir.x) : 0.;
    vec4 beat = uBeat[i];
    vec3 axis = uCamera*uSpin[i].xyz;
    float rotation = (.62 + .13*float(i))*uTime*uSpin[i].w + 2.7*float(i);
    vec2 lightDir = axis.xy + .58*vec2(cos(rotation), sin(rotation));
    lightDir = dot(lightDir, lightDir) > 1.e-10 ? normalize(lightDir) : vec2(1., 0.);
    // Guard pow() base against floating-point roundoff below zero.
    float facing = clamp(dot(dir, lightDir)*.5+.5, 0., 1.);
    float bright = pow(facing, 3.2) * .97 + .03;
    float edge = r - 1.;
    float ring = exp(-abs(edge)*12.);
    float pass = smoothstep(.0, 1.3, uLens[i].w+.69);
    float glass = (1.-smoothstep(.68, 1.07, r))*(.37+.62*pass);
    float near = 1./(1.+r*r);
    float wave = exp(-5.4*pow(abs(r-1.-beat.w*4.8), 2.))*beat.z;
    float fade = 1.-smoothstep(4.2, 7.6, r);
    float warp = (.74 + .46*beat.x) * r * near * near * 2.05 - .34*wave;
    lookup += (dir*warp + vec2(-dir.y, dir.x)*.21*ring*uSpin[i].w)*radius*fade;
    shift += dir*(.75*ring+beat.x*.0091*size*near + .91*wave)*fade/uResolution;
    transmission *= 1.-glass*.89;
    vec3 hue = spectrum(.16+.35*facing + .194*sin(rotation*.73 + 1.7*float(i)) + beat.x*.128 + .15*mod(float(i), 2.));
    vec3 pearl = mix(hue, vec3(1., .82, .90), .28);
    float angle = (a+rotation*.34);
    float fine = noise1(angle*109. + sin(angle*8.+uTime)*2.);
    float coarse = noise1(angle*19. + .73*cos(angle*4.+uTime));
    float fleck = pow(fine, 6.) + pow(coarse, 3.)*.41 + .21;
    float ray = max(0., r-.95);
    float stream = exp(-ray*(2.25-.55*fine)/(1.+.94*beat.x))*smoothstep(.82, 1., r);
    float arc = exp(-abs(edge)*50.) + .19*ring;
    float caustic = r - (1.32+.22*sin(rotation*1.6)+beat.z*.13);
    float sliver = exp(-abs(caustic)*36.) * pow(facing, 7.);
    float crescent = sliver*(.18+pass*.7+beat.x*.64)*(.4+.6*coarse);
    corona += pearl*crescent;
    float ember = (.136+.53*uAudio[i]+1.86*beat.x)*(.088+bright)*(.57+.82*pass);
    corona += pearl * arc * ember * (1.1+fleck);
    corona += hue * stream*fleck*bright*(.13 + 2.14*beat.x)*(.62+.8*pass) * fade;
    corona += hue * exp(-abs(edge)*3.8) * (.32+.47*coarse) * ember;
    corona += hue * near * fade * (.007 + .77*beat.x*beat.x)*(.27+bright);
    corona += pearl * exp(-.55*r*r) * beat.x*beat.x*beat.x * .73;
    float flare = beat.x*beat.x;
    vec3 ion = mix(spectrum(.45+.12*float(i)), vec3(.98, .88, .92), .45);
    float fan = .64 + .36*coarse + .65*bright + .18*fleck;
    corona += ion * (exp(-.131*r*r)*fan*flare*flare*.235) * fade;
    corona += hue * smoothstep(.72, 1., r) * exp(-abs(edge)*2.6) * beat.z * (.24+bright)*.19;
  }
  vec2 source = .5 + lookup*size/uResolution;
  vec3 color = texture(uImage, source).rgb;
  color.r = texture(uImage, source+shift).r;
  color.b = texture(uImage, source-shift).b;
  luminous = vec4(transmission*color + corona*(1.-.28*(1.-transmission)), 1.);
}
`

export const SOFTEN = `${HEAD}
uniform sampler2D uImage;
uniform vec2 uPixel;
in vec2 uv;
out vec4 color;
void main() {
  vec3 c = texture(uImage, uv+uPixel*vec2(-1., 1.)).rgb;
  c += texture(uImage, uv+uPixel*vec2( 1., 1.)).rgb;
  c += texture(uImage, uv+uPixel*vec2(-1., -1.)).rgb;
  c += texture(uImage, uv+uPixel*vec2( 1., -1.)).rgb;
  color = vec4(c*.25, 0.);
}
`

export const COMPOSITE = `${HEAD}
in vec2 uv;
uniform sampler2D uImage, uHalo;
uniform vec2 uResolution;
uniform float uExposure, uBloom;
uniform vec3 uBgColor;
uniform float uLightMode;
out vec4 result;
float rand(vec2 v) {
  vec3 p = fract(v.xyx * vec3(.1031, .1030, .0973));
  p += dot(p, p.yzx + 33.33);
  return fract((p.x+p.y)*p.z);
}
void main() {
  vec2 q = uv - .5;
  vec3 direct = max(vec3(0.), texture(uImage, uv).rgb);
  vec3 bloom = max(vec3(0.), texture(uHalo, uv).rgb);
  vec3 raw = (direct + bloom * (.34 * uBloom)) * uExposure;
  float r2 = dot(q, q);
  float grain = rand(gl_FragCoord.xy) - .5;

  // Somber (midnight camellia #140d12): luminous additive glow + soft vignette.
  float darkVignette = 1. - .58 * smoothstep(.06, .54, r2);
  vec3 darkGlow = pow(1. - exp(-raw * darkVignette), vec3(.69));
  vec3 darkColor = uBgColor * (.84 + .26 * darkVignette) + darkGlow;
  darkColor += grain * (.011 + .014 * smoothstep(.0, .42, darkColor.r));

  // Light (warm blossom paper #fbf4f6): Beer-Lambert botanical watercolor
  // absorption so orbs and folds read as translucent sakura silk & plum ink
  // without muddiness or harsh contrast over light paper.
  float peak = max(raw.r, max(raw.g, raw.b));
  float energy = dot(raw, vec3(.30, .42, .28));
  float body = mix(energy, peak, .45);
  vec3 normHue = peak > 1.e-4 ? raw / peak : vec3(.92, .48, .66);
  // Nudge very pale highlights gently toward camellia-rose / warm-gold tint so
  // dense orb edges show clear petal washes instead of washing to grey.
  vec3 washTint = mix(vec3(.92, .56, .70), clamp(normHue, 0., 1.), .76);
  float opticalDepth = min(.66, (1. - exp(-body * .92)) * .78);
  vec3 absorbed = uBgColor * exp(-(vec3(1.) - washTint) * opticalDepth * 1.18);
  // Gentle frosted silk bloom lift inside the brightest caustics.
  float sheen = smoothstep(.55, 1.35, body) * .10;
  vec3 paperVignette = mix(uBgColor, uBgColor * vec3(.97, .945, .955), smoothstep(.10, .58, r2));
  vec3 lightColor = mix(paperVignette, absorbed, smoothstep(.003, .06, body));
  lightColor = mix(lightColor, vec3(1., .95, .97), sheen);
  lightColor += grain * .007;

  result = vec4(clamp(mix(darkColor, lightColor, uLightMode), 0., 1.), 1.);
}
`

export const OPTICS_SHADERS = {
  dust: DUST,
  grain: GRAIN,
  streaks: STREAKS,
  filament: FILAMENT,
  wisps: WISPS,
  speck: SPECK,
  ejecta: EJECTA,
  lens: LENS,
  soften: SOFTEN,
  composite: COMPOSITE,
} as const
