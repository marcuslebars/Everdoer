/**
 * The 3D background scenes (docs/site-builder.md → "3D and WebGL effects"). Each draws in the
 * block's three art colours: c1 is the base (the still layer behind the canvas), c2 and c3 the
 * shapes. Counts drop on narrow screens.
 */
import {
  AdditiveBlending,
  AmbientLight,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  DirectionalLight,
  Group,
  IcosahedronGeometry,
  LineBasicMaterial,
  LineSegments,
  NormalBlending,
  Mesh,
  MeshStandardMaterial,
  OctahedronGeometry,
  PerspectiveCamera,
  PointLight,
  Points,
  Scene,
  ShaderMaterial,
  TorusGeometry,
  TorusKnotGeometry,
  WireframeGeometry,
  type BufferGeometry as Geometry,
} from "three";

import { srgb, type FxContext, type FxFactory, type FxInstance } from "./runtime";

/** 3D simplex noise (Ashima Arts / Stefan Gustavson, MIT licence), for the liquid blob. */
export const SIMPLEX_GLSL = `
vec3 mod289(vec3 x){return x-floor(x*(1./289.))*289.;}vec4 mod289(vec4 x){return x-floor(x*(1./289.))*289.;}
vec4 permute(vec4 x){return mod289(((x*34.)+1.)*x);}vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-0.85373472095314*r;}
float snoise(vec3 v){const vec2 C=vec2(1./6.,1./3.);const vec4 D=vec4(0.,.5,1.,2.);vec3 i=floor(v+dot(v,C.yyy));vec3 x0=v-i+dot(i,C.xxx);
vec3 g=step(x0.yzx,x0.xyz);vec3 l=1.-g;vec3 i1=min(g.xyz,l.zxy);vec3 i2=max(g.xyz,l.zxy);vec3 x1=x0-i1+C.xxx;vec3 x2=x0-i2+C.yyy;vec3 x3=x0-D.yyy;
i=mod289(i);vec4 p=permute(permute(permute(i.z+vec4(0.,i1.z,i2.z,1.))+i.y+vec4(0.,i1.y,i2.y,1.))+i.x+vec4(0.,i1.x,i2.x,1.));
float n_=.142857142857;vec3 ns=n_*D.wyz-D.xzx;vec4 j=p-49.*floor(p*ns.z*ns.z);vec4 x_=floor(j*ns.z);vec4 y_=floor(j-7.*x_);
vec4 x=x_*ns.x+ns.yyyy;vec4 y=y_*ns.x+ns.yyyy;vec4 h=1.-abs(x)-abs(y);vec4 b0=vec4(x.xy,y.xy);vec4 b1=vec4(x.zw,y.zw);
vec4 s0=floor(b0)*2.+1.;vec4 s1=floor(b1)*2.+1.;vec4 sh=-step(h,vec4(0.));vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy;vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
vec3 p0=vec3(a0.xy,h.x);vec3 p1=vec3(a0.zw,h.y);vec3 p2=vec3(a1.xy,h.z);vec3 p3=vec3(a1.zw,h.w);
vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));p0*=norm.x;p1*=norm.y;p2*=norm.z;p3*=norm.w;
vec4 m=max(.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.);m=m*m;return 42.*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));}
`;

function camera(ctx: FxContext, fov = 50): PerspectiveCamera {
  return new PerspectiveCamera(fov, ctx.width / ctx.height, 0.1, 100);
}

/** Standard resize: keep the aspect, and pull back on narrow (portrait) blocks so things fit. */
function fit(cam: PerspectiveCamera, w: number, h: number, baseZ: number): void {
  cam.aspect = w / h;
  cam.position.z = baseZ * Math.max(1, 1.2 / cam.aspect);
  cam.updateProjectionMatrix();
}

/** Round, soft-edged points in one colour per vertex (sRGB in, written out as is). */
function pointsMaterial(size: number, additive: boolean): ShaderMaterial {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: additive ? AdditiveBlending : NormalBlending,
    uniforms: { uSize: { value: size }, uPixel: { value: 1 } },
    vertexShader: `attribute vec3 color;varying vec3 vColor;uniform float uSize;uniform float uPixel;
void main(){vColor=color;vec4 mv=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*mv;gl_PointSize=uSize*uPixel*(10./-mv.z);}`,
    fragmentShader: `varying vec3 vColor;void main(){float d=length(gl_PointCoord-.5);if(d>.5)discard;gl_FragColor=vec4(vColor,smoothstep(.5,.15,d));}`,
  });
}

const shapes: FxFactory = (ctx) => {
  const scene = new Scene();
  const cam = camera(ctx);
  scene.add(new AmbientLight(0xffffff, 0.9));
  const sun = new DirectionalLight(0xffffff, 2.2);
  sun.position.set(4, 6, 5);
  scene.add(sun);
  const glow = new PointLight(ctx.colors[2], 30, 30);
  glow.position.set(-5, -2, 4);
  scene.add(glow);
  const geos: Geometry[] = [new IcosahedronGeometry(0.9, 0), new TorusGeometry(0.65, 0.26, 16, 48), new OctahedronGeometry(0.9), new TorusKnotGeometry(0.55, 0.18, 96, 12), new BoxGeometry(1.1, 1.1, 1.1)];
  const mats = [ctx.colors[1], ctx.colors[2]].map((c) => new MeshStandardMaterial({ color: c, roughness: 0.32, metalness: 0.25, flatShading: true }));
  const count = ctx.small ? 7 : 12;
  const items: Array<{ mesh: Mesh; spin: [number, number]; phase: number; base: number }> = [];
  for (let i = 0; i < count; i++) {
    const mesh = new Mesh(geos[i % geos.length], mats[i % 2]);
    // Left and right of the middle, where the block's text usually is, at a few depths.
    const side = i % 2 ? 1 : -1;
    mesh.position.set(side * (3.4 + ((i * 1.7) % 4.6)), (((i * 0.37) % 1) - 0.5) * 5, -1 - (i % 4) * 1.3);
    mesh.scale.setScalar(0.6 + ((i * 37) % 10) / 14);
    items.push({ mesh, spin: [0.2 + (i % 5) * 0.08, 0.15 + (i % 3) * 0.1], phase: i * 1.3, base: mesh.position.y });
    scene.add(mesh);
  }
  return {
    resize: (w, h) => fit(cam, w, h, 8),
    frame(t) {
      for (const it of items) {
        it.mesh.rotation.x = t * it.spin[0] + it.phase;
        it.mesh.rotation.y = t * it.spin[1];
        it.mesh.position.y = it.base + Math.sin(t * 0.6 + it.phase) * 0.35;
      }
      cam.position.x = ctx.pointer.x * 0.8;
      cam.position.y = ctx.pointer.y * 0.5;
      cam.lookAt(0, 0, -2);
      ctx.renderer.render(scene, cam);
    },
  };
};

const wavegrid: FxFactory = (ctx) => {
  const scene = new Scene();
  const cam = camera(ctx, 55);
  const cols = ctx.small ? 60 : 110;
  const rows = ctx.small ? 34 : 56;
  const pos = new Float32Array(cols * rows * 3);
  for (let r = 0, k = 0; r < rows; r++)
    for (let c = 0; c < cols; c++, k += 3) {
      pos[k] = (c / (cols - 1) - 0.5) * 22;
      pos[k + 2] = (r / (rows - 1) - 0.5) * 14;
    }
  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(pos, 3));
  const c2 = srgb(ctx.colors[1]);
  const c3 = srgb(ctx.colors[2]);
  const mat = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uT: { value: 0 }, uC2: { value: c2 }, uC3: { value: c3 }, uPixel: { value: ctx.renderer.getPixelRatio() }, uMouse: { value: [0, 0] } },
    vertexShader: `uniform float uT;uniform float uPixel;uniform vec2 uMouse;varying float vH;varying float vFar;
void main(){vec3 p=position;float h=sin(p.x*.35+uT)*.55+cos(p.z*.5+uT*.8)*.45+sin((p.x+p.z)*.18-uT*.6)*.4;
h+=exp(-dot(p.xz-vec2(uMouse.x*9.,-uMouse.y*5.),p.xz-vec2(uMouse.x*9.,-uMouse.y*5.))*.08)*.9;p.y=h;vH=h;
vec4 mv=modelViewMatrix*vec4(p,1.);vFar=clamp((-mv.z-4.)/18.,0.,1.);gl_Position=projectionMatrix*mv;gl_PointSize=2.6*uPixel*(9./-mv.z);}`,
    fragmentShader: `uniform vec3 uC2;uniform vec3 uC3;varying float vH;varying float vFar;
void main(){float d=length(gl_PointCoord-.5);if(d>.5)discard;vec3 c=mix(uC2,uC3,clamp(vH*.6+.5,0.,1.));gl_FragColor=vec4(c,smoothstep(.5,.1,d)*(1.-vFar*.85));}`,
  });
  scene.add(new Points(geo, mat));
  cam.position.set(0, 3.2, 9);
  return {
    resize: (w, h) => {
      cam.aspect = w / h;
      cam.updateProjectionMatrix();
    },
    frame(t) {
      mat.uniforms.uT.value = t * 0.9;
      mat.uniforms.uMouse.value = [ctx.pointer.x, ctx.pointer.y];
      cam.position.x = ctx.pointer.x * 0.6;
      cam.lookAt(0, -0.4, 0);
      ctx.renderer.render(scene, cam);
    },
  };
};

const galaxy: FxFactory = (ctx) => {
  const scene = new Scene();
  const cam = camera(ctx, 55);
  const n = ctx.small ? 2600 : 6500;
  const pos = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  const inner = srgb(ctx.colors[1]);
  const outer = srgb(ctx.colors[2]);
  const arms = 4;
  for (let i = 0; i < n; i++) {
    const r = Math.pow(Math.random(), 1.6) * 6.5;
    const a = ((i % arms) / arms) * Math.PI * 2 + r * 0.9;
    const spread = (Math.random() - 0.5) * (0.35 + r * 0.12);
    pos[i * 3] = Math.cos(a) * r + spread;
    pos[i * 3 + 1] = (Math.random() - 0.5) * (0.6 - r * 0.06);
    pos[i * 3 + 2] = Math.sin(a) * r + (Math.random() - 0.5) * (0.35 + r * 0.12);
    const k = Math.min(1, r / 6.5);
    col[i * 3] = inner.x + (outer.x - inner.x) * k;
    col[i * 3 + 1] = inner.y + (outer.y - inner.y) * k;
    col[i * 3 + 2] = inner.z + (outer.z - inner.z) * k;
  }
  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(pos, 3));
  geo.setAttribute("color", new BufferAttribute(col, 3));
  const mat = pointsMaterial(1.5, true);
  mat.uniforms.uPixel.value = ctx.renderer.getPixelRatio();
  const pts = new Points(geo, mat);
  const tilt = new Group();
  tilt.rotation.x = 0.55;
  tilt.scale.setScalar(1.35);
  tilt.add(pts);
  scene.add(tilt);
  return {
    resize: (w, h) => {
      fit(cam, w, h, 9);
      // On wide blocks the bright middle sits to the right, away from the text.
      tilt.position.x = w / h > 1.4 ? 3.2 : 0;
    },
    frame(t) {
      pts.rotation.y = t * 0.07;
      tilt.rotation.x = 0.55 + ctx.pointer.y * 0.15;
      tilt.rotation.z = ctx.pointer.x * 0.12;
      ctx.renderer.render(scene, cam);
    },
  };
};

const globe: FxFactory = (ctx) => {
  const scene = new Scene();
  const cam = camera(ctx, 45);
  const n = ctx.small ? 1100 : 2200;
  const pos = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  const c2 = srgb(ctx.colors[1]);
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - (i / (n - 1)) * 2;
    const r = Math.sqrt(1 - y * y);
    pos[i * 3] = Math.cos(golden * i) * r * 2.4;
    pos[i * 3 + 1] = y * 2.4;
    pos[i * 3 + 2] = Math.sin(golden * i) * r * 2.4;
    col.set([c2.x, c2.y, c2.z], i * 3);
  }
  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(pos, 3));
  geo.setAttribute("color", new BufferAttribute(col, 3));
  const mat = pointsMaterial(1.3, false);
  mat.uniforms.uPixel.value = ctx.renderer.getPixelRatio();
  const group = new Group();
  group.add(new Points(geo, mat));
  const wire = new LineSegments(new WireframeGeometry(new IcosahedronGeometry(2.36, 2)), new LineBasicMaterial({ color: ctx.colors[2], transparent: true, opacity: 0.22 }));
  group.add(wire);
  const ring = new Mesh(new TorusGeometry(3.3, 0.012, 8, 160), new MeshStandardMaterial({ color: ctx.colors[2], emissive: ctx.colors[2], emissiveIntensity: 0.8 }));
  ring.rotation.x = Math.PI / 2.4;
  scene.add(group, ring, new AmbientLight(0xffffff, 1));
  return {
    resize: (w, h) => {
      fit(cam, w, h, 8.5);
      // On wide blocks the globe sits to the right, leaving the text room.
      const side = w / h > 1.4 ? 2.6 : 0;
      group.position.x = side;
      ring.position.x = side;
    },
    frame(t) {
      group.rotation.y = t * 0.12 + ctx.pointer.x * 0.3;
      group.rotation.x = 0.3 + ctx.pointer.y * 0.15;
      ring.rotation.z = t * 0.05;
      ctx.renderer.render(scene, cam);
    },
  };
};

const blob: FxFactory = (ctx) => {
  const scene = new Scene();
  const cam = camera(ctx, 45);
  const geo = new IcosahedronGeometry(1.7, ctx.small ? 28 : 56);
  const mat = new ShaderMaterial({
    uniforms: { uT: { value: 0 }, uC2: { value: srgb(ctx.colors[1]) }, uC3: { value: srgb(ctx.colors[2]) }, uMouse: { value: [0, 0] } },
    vertexShader: `${SIMPLEX_GLSL}uniform float uT;uniform vec2 uMouse;varying vec3 vN;varying vec3 vView;varying float vD;
void main(){vec3 p=position;float d=snoise(normal*1.1+vec3(uT*.35,uT*.25,0.))*.32+snoise(normal*2.6-uT*.4)*.08+length(uMouse)*.06*snoise(normal*4.+uT);
p+=normal*d;vD=d;vec4 mv=modelViewMatrix*vec4(p,1.);vView=-mv.xyz;vN=normalize(normalMatrix*normal);gl_Position=projectionMatrix*mv;}`,
    fragmentShader: `uniform vec3 uC2;uniform vec3 uC3;varying vec3 vN;varying vec3 vView;varying float vD;
void main(){vec3 n=normalize(vN);vec3 v=normalize(vView);float fr=pow(1.-max(dot(n,v),0.),2.2);float l=max(dot(n,normalize(vec3(.5,.8,.6))),0.);
vec3 c=mix(uC2,uC3,clamp(vD*1.6+.5,0.,1.));c=c*(.55+.55*l)+fr*mix(uC3,vec3(1.),.4)*.9;float spec=pow(max(dot(reflect(-normalize(vec3(.5,.8,.6)),n),v),0.),24.)*.5;gl_FragColor=vec4(c+spec,1.);}`,
  });
  const mesh = new Mesh(geo, mat);
  scene.add(mesh);
  return {
    resize: (w, h) => {
      fit(cam, w, h, 7);
      mesh.position.x = w / h > 1.4 ? 2.4 : 0;
    },
    frame(t) {
      mat.uniforms.uT.value = t;
      mat.uniforms.uMouse.value = [ctx.pointer.x, ctx.pointer.y];
      mesh.rotation.y = t * 0.15 + ctx.pointer.x * 0.4;
      mesh.rotation.x = ctx.pointer.y * 0.3;
      ctx.renderer.render(scene, cam);
    },
  };
};

export const SCENES: Record<string, FxFactory> = { shapes3d: shapes, wavegrid3d: wavegrid, galaxy3d: galaxy, globe3d: globe, blob3d: blob };
export type { FxInstance };
