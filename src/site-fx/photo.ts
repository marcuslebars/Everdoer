/**
 * WebGL effects on a block's background photo (docs/site-builder.md → "3D and WebGL effects"):
 * liquid, film grain, reeded glass (refracted lines) and lens rings (refracted circles). The photo
 * is drawn "cover" like the CSS one under it; if it can't be loaded for WebGL (no CORS), nothing
 * changes and the still photo stays.
 */
import { LinearFilter, Mesh, OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial, SRGBColorSpace, TextureLoader, Vector2, type Texture } from "three";

import type { FxFactory } from "./runtime";

const EFFECTS: Record<string, string> = {
  // A slow flow, plus a ripple that follows the pointer.
  liquid: `vec2 fx(vec2 uv){vec2 q=uv;float t=uT*.6;q.x+=sin(uv.y*9.+t)*.008+sin(uv.y*23.-t*1.7)*.003;q.y+=cos(uv.x*7.+t*1.3)*.008+cos(uv.x*19.+t)*.003;
vec2 m=uMouse*.5+.5;float d=distance(uv*vec2(uAspect,1.),m*vec2(uAspect,1.));q+=normalize(uv-m+1e-4)*sin(d*40.-uT*4.)*.006*exp(-d*5.)*uHover;return q;}
vec3 post(vec3 c,vec2 uv){return c;}`,
  grain: `vec2 fx(vec2 uv){return uv;}
float h(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
vec3 post(vec3 c,vec2 uv){float n=h(floor(uv*uRes/1.5)+floor(uT*18.))-.5;float v=smoothstep(1.15,.35,length(uv-.5)*1.4);return (c+n*.13)*mix(.72,1.,v);}`,
  lines: `vec2 fx(vec2 uv){float n=46.;float s=fract(uv.x*n+sin(uv.y*3.+uT*.5)*.15);vec2 q=uv;q.x+=(s-.5)*.035+sin(uT*.4)*.004;return q;}
vec3 post(vec3 c,vec2 uv){float s=fract(uv.x*46.+sin(uv.y*3.+uT*.5)*.15);return c*(.9+.16*smoothstep(0.,1.,s)*(1.-s)*2.);}`,
  circles: `vec2 fx(vec2 uv){vec2 m=mix(vec2(.5),uMouse*.5+.5,uHover*.7);vec2 p=(uv-m)*vec2(uAspect,1.);float d=length(p);float r=fract(d*14.-uT*.25);return uv+normalize(p+1e-4)/vec2(uAspect,1.)*(r-.5)*.022;}
vec3 post(vec3 c,vec2 uv){return c;}`,
};

function loadTexture(src: string): Promise<Texture | null> {
  return new Promise((resolve) => {
    new TextureLoader().setCrossOrigin("anonymous").load(
      src,
      (tex) => resolve(tex),
      undefined,
      () => resolve(null),
    );
  });
}

export const photoEffect =
  (kind: string, src: string): FxFactory =>
  async (ctx) => {
    const body = EFFECTS[kind];
    if (!body || !/^https:\/\//.test(src)) return null;
    const tex = await loadTexture(src);
    if (!tex) return null;
    tex.colorSpace = SRGBColorSpace;
    tex.minFilter = LinearFilter;
    tex.generateMipmaps = false;
    const img = tex.image as { width: number; height: number };
    const imageAspect = img.width && img.height ? img.width / img.height : 1.5;
    const mat = new ShaderMaterial({
      uniforms: {
        uTex: { value: tex },
        uT: { value: 0 },
        uMouse: { value: new Vector2() },
        uHover: { value: 0 },
        uAspect: { value: 1 },
        uScale: { value: new Vector2(1, 1) },
        uRes: { value: new Vector2(1, 1) },
      },
      vertexShader: `varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}`,
      fragmentShader: `uniform sampler2D uTex;uniform float uT;uniform vec2 uMouse;uniform float uHover;uniform float uAspect;uniform vec2 uScale;uniform vec2 uRes;varying vec2 vUv;
${body}
void main(){vec2 uv=fx(vUv);vec2 cuv=(uv-.5)*uScale+.5;cuv=clamp(cuv,0.,1.);vec3 c=texture2D(uTex,cuv).rgb;gl_FragColor=vec4(post(c,vUv),1.);
#include <colorspace_fragment>
}`,
    });
    const scene = new Scene();
    scene.add(new Mesh(new PlaneGeometry(2, 2), mat));
    const cam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
    let hover = 0;
    return {
      resize(w, h) {
        const planeAspect = w / h;
        mat.uniforms.uAspect.value = planeAspect;
        mat.uniforms.uRes.value.set(w, h);
        // "cover": scale the shorter way so the photo fills the block, like background-size:cover.
        mat.uniforms.uScale.value.set(planeAspect < imageAspect ? planeAspect / imageAspect : 1, planeAspect < imageAspect ? 1 : imageAspect / planeAspect);
      },
      frame(t, dt) {
        const near = Math.abs(ctx.pointer.x) + Math.abs(ctx.pointer.y) > 0.001 ? 1 : 0;
        hover += (near - hover) * Math.min(1, dt * 3);
        mat.uniforms.uT.value = t;
        mat.uniforms.uMouse.value.set(ctx.pointer.x, ctx.pointer.y);
        mat.uniforms.uHover.value = hover;
        ctx.renderer.render(scene, cam);
      },
    };
  };
