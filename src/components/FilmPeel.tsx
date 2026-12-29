/**
 * A strip of film that winds itself up and lifts away, once.
 *
 * Adapted from StickerPeel by React Bits (MIT + Commons Clause, see
 * licenses/react-bits.txt). Its WebGL renderer, curl shader and soft shadows are
 * kept. Hovering, dragging and springs are replaced by one timed peel, and the
 * curl keeps turning so the film rolls up like a reel.
 */
import { useEffect, useRef } from "react";

/** The whole effect, from the first frame to the last, in milliseconds. */
export const PEEL_MS = 900;

const GRID_X = 260;
const GRID_Y = 10;
const RADIUS = 9;
/** Room around the strip for the roll, its shadow and the lift. */
const MARGIN = 40;
const TILT = 0.05;
const BACK: [number, number, number] = [0.74, 0.77, 0.8];

type Program = { program: WebGLProgram; uniforms: Record<string, WebGLUniformLocation | null> };
type Target = { texture: WebGLTexture; buffer: WebGLFramebuffer };

const VERTEX = `#version 300 es
in vec2 aGrid;
uniform vec2 uCanvas;
uniform vec2 uMesh;
uniform vec2 uCenter;
uniform vec2 uDir;
uniform float uFold;
uniform float uRadius;
uniform float uAngle;
uniform float uScale;
uniform float uLift;
uniform int uPass;
uniform vec2 uShadowOffset;
uniform vec2 uShadowSlope;
out vec2 vUv;
out float vFold;
out vec3 vNormal;
out vec3 vPos;
out float vHeight;
out float vCurl;
const float PI = 3.14159265;

void main() {
  vec2 local = (aGrid - 0.5) * uMesh;
  float s = dot(local, uDir);
  float d = uFold - s;
  vec3 normal = vec3(0.0, 0.0, 1.0);
  float z = 0.0;
  vec2 p = local;
  if (d > 0.0) {
    float theta = d / uRadius;
    // Each turn sits just inside the last, so the film winds into a roll.
    float r = uRadius * max(0.35, 1.0 - 0.05 * theta / (2.0 * PI));
    float along = uFold - r * sin(theta);
    z = uRadius - r * cos(theta);
    normal = vec3(uDir * sin(theta), cos(theta));
    p += (along - s) * uDir;
  }
  float c = cos(uAngle);
  float sn = sin(uAngle);
  vec2 turned = vec2(c * p.x - sn * p.y, sn * p.x + c * p.y) * uScale;
  vNormal = vec3(c * normal.x - sn * normal.y, sn * normal.x + c * normal.y, normal.z);
  vUv = aGrid;
  vFold = d;
  vCurl = z * uScale;
  float height = z * uScale + uLift;
  vec2 screen = uCenter + turned;
  float depth = 0.0;
  if (uPass == 0 || uPass == 2) {
    vHeight = uPass == 0 ? height : z * uScale;
    screen += uShadowOffset + uShadowSlope * vHeight;
  } else {
    vHeight = height;
    depth = clamp(-height / 1000.0, -1.0, 1.0);
  }
  vPos = vec3(uCenter + turned, height);
  gl_Position = vec4(screen.x / uCanvas.x * 2.0 - 1.0, 1.0 - screen.y / uCanvas.y * 2.0, depth, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D uImage;
uniform int uPass;
uniform vec3 uBack;
uniform vec3 uLight;
uniform float uShine;
uniform float uShadow;
uniform float uTexel;
uniform float uLod;
uniform float uRadius;
in vec2 vUv;
in float vFold;
in vec3 vNormal;
in vec3 vPos;
in float vHeight;
in float vCurl;
out vec4 outColor;

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

void main() {
  if (uPass == 0) {
    float alpha;
    if (vFold > 0.0) {
      alpha = textureLod(uImage, vUv, log2(max(1.5 * uTexel, 1.0))).a * (1.0 - smoothstep(0.0, uRadius, vCurl));
    } else {
      alpha = textureLod(uImage, vUv, log2(max((1.2 + vHeight * 0.55) * uTexel, 1.0))).a;
    }
    outColor = vec4(0.0, 0.0, 0.0, alpha * uShadow / (1.0 + vHeight * 0.03));
    return;
  }
  if (uPass == 2) {
    if (vFold <= 0.0) discard;
    float alpha = textureLod(uImage, vUv, log2(max(uTexel, 1.0))).a * smoothstep(0.0, uRadius, vCurl);
    outColor = vec4(alpha);
    return;
  }
  if (uPass == 1 && vFold > 0.0) discard;
  if (uPass == 3 && vFold <= 0.0) discard;
  vec4 art = textureLod(uImage, vUv, uLod);
  if (art.a < 0.004) discard;
  bool front = vNormal.z >= 0.0;
  vec3 n = normalize(front ? vNormal : -vNormal);
  vec3 toLight = normalize(uLight - vPos);
  vec3 halfway = normalize(toLight + vec3(0.0, 0.0, 1.0));
  float diffuse = max(dot(n, toLight), 0.0);
  float nh = max(dot(n, halfway), 0.0);
  vec3 key = normalize(vec3(-0.45, -0.6, 0.66));
  float shade = clamp(0.5 + 0.25 * dot(n, key) / key.z + 0.25 * n.z, 0.5, front ? 1.0 : 1.08);
  if (uPass == 1) shade = 1.0;
  vec3 color;
  if (!front) {
    float grain = hash(floor(vUv * 700.0)) * 0.06 - 0.03;
    color = uBack * (0.7 + 0.3 * diffuse + grain) * art.a + vec3(pow(nh, 24.0) * 0.2 * uShine) * art.a;
  } else {
    color = art.rgb * (0.8 + 0.22 * diffuse) + vec3(pow(nh, 8.0) * 0.08 * uShine) * art.a;
  }
  float bend = uPass == 3 ? smoothstep(0.0, uRadius * 0.6, vCurl) : 0.0;
  float glare = pow(max(dot(n, normalize(key + vec3(0.0, 0.0, 1.0))), 0.0), 28.0) * bend * (0.18 + 0.3 * uShine);
  outColor = vec4(min(color * shade + vec3(glare) * art.a, vec3(art.a)), art.a);
}`;

const POST_VERTEX = `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const POST_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uSource;
uniform vec2 uStep;
uniform float uSigma;
uniform float uStrength;
uniform int uMode;
in vec2 vUv;
out vec4 outColor;

void main() {
  if (uMode == 1) {
    outColor = vec4(0.0, 0.0, 0.0, texture(uSource, vUv).a * uStrength);
    return;
  }
  vec4 sum = vec4(0.0);
  float total = 0.0;
  for (int i = -8; i <= 8; i++) {
    float offset = float(i);
    float weight = exp(-0.5 * offset * offset / (uSigma * uSigma));
    sum += texture(uSource, vUv + uStep * offset) * weight;
    total += weight;
  }
  outColor = sum / total;
}`;

const compile = (gl: WebGL2RenderingContext, type: number, source: string) => {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
  gl.deleteShader(shader);
  return null;
};

const link = (gl: WebGL2RenderingContext, vertexSource: string, fragmentSource: string): Program | null => {
  const vertex = compile(gl, gl.VERTEX_SHADER, vertexSource);
  const fragment = compile(gl, gl.FRAGMENT_SHADER, fragmentSource);
  const program = gl.createProgram();
  if (!vertex || !fragment || !program) return null;
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.bindAttribLocation(program, 0, 'aGrid');
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  const uniforms: Record<string, WebGLUniformLocation | null> = {};
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < count; i++) {
    const info = gl.getActiveUniform(program, i);
    if (info) uniforms[info.name] = gl.getUniformLocation(program, info.name);
  }
  return { program, uniforms };
};

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const easeInOut = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);

type Renderer = { draw: (roll: number, lift: number) => void; dispose: () => void };

function createRenderer(canvas: HTMLCanvasElement, image: HTMLImageElement): Renderer | null {
  const gl = canvas.getContext("webgl2", {
    alpha: true,
    premultipliedAlpha: true,
    antialias: true,
    depth: true,
    stencil: false,
  });
  if (!gl) return null;
  const program = link(gl, VERTEX, FRAGMENT);
  const post = link(gl, POST_VERTEX, POST_FRAGMENT);
  if (!program || !post) return null;

  const { width, height } = image;
  const viewW = width + MARGIN * 2;
  const viewH = height + MARGIN * 2;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(viewW * ratio);
  canvas.height = Math.round(viewH * ratio);

  const vertices = new Float32Array((GRID_X + 1) * (GRID_Y + 1) * 2);
  const indices = new Uint16Array(GRID_X * GRID_Y * 6);
  for (let y = 0; y <= GRID_Y; y++) {
    for (let x = 0; x <= GRID_X; x++) {
      const i = y * (GRID_X + 1) + x;
      vertices.set([x / GRID_X, y / GRID_Y], i * 2);
      if (x < GRID_X && y < GRID_Y) {
        const below = i + GRID_X + 1;
        indices.set([i, i + 1, below + 1, i, below + 1, below], (y * GRID_X + x) * 6);
      }
    }
  }
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const vertexBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const indexBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);

  // The art, at twice its size so it stays sharp.
  const art = document.createElement("canvas");
  art.width = width * 2;
  art.height = height * 2;
  art.getContext("2d")?.drawImage(image, 0, 0, art.width, art.height);
  const clampEdges = (filter: number) => {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  };
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, art);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.generateMipmap(gl.TEXTURE_2D);
  clampEdges(gl.LINEAR_MIPMAP_LINEAR);

  const halfW = Math.max(1, Math.round(viewW / 2));
  const halfH = Math.max(1, Math.round(viewH / 2));
  const makeTarget = (): Target => {
    const target = { texture: gl.createTexture(), buffer: gl.createFramebuffer() };
    gl.bindTexture(gl.TEXTURE_2D, target.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, halfW, halfH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    clampEdges(gl.LINEAR);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.buffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.texture, 0);
    return target;
  };
  const first = makeTarget();
  const second = makeTarget();
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);

  const u = program.uniforms;
  const pu = post.uniforms;
  const dx = Math.cos(TILT);
  const dy = Math.sin(TILT);
  const reach = (Math.abs(dx) * width + Math.abs(dy) * height) / 2;
  const count = indices.length;
  const triangles = (pass: number) => {
    gl.uniform1i(u.uPass, pass);
    gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, 0);
  };

  const draw = (roll: number, lift: number) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clearDepth(1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(program.program);
    gl.bindVertexArray(vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(u.uImage, 0);
    gl.uniform2f(u.uCanvas, viewW, viewH);
    gl.uniform2f(u.uMesh, width, height);
    gl.uniform2f(u.uCenter, viewW / 2, viewH / 2 - lift * 14);
    gl.uniform2f(u.uDir, dx, dy);
    // Stops just short, so the finished roll rests on the end of the strip.
    gl.uniform1f(u.uFold, -reach + roll * (reach * 2 - RADIUS));
    gl.uniform1f(u.uRadius, RADIUS);
    gl.uniform1f(u.uAngle, 0);
    gl.uniform1f(u.uScale, 1 + lift * 0.08);
    gl.uniform1f(u.uLift, lift * 22);
    gl.uniform2f(u.uShadowOffset, 1, 2);
    gl.uniform2f(u.uShadowSlope, 0.28, 0.55);
    gl.uniform3fv(u.uBack, BACK);
    gl.uniform3f(u.uLight, viewW * 0.4, -60, 300);
    gl.uniform1f(u.uShine, 0.6);
    gl.uniform1f(u.uShadow, 0.5);
    gl.uniform1f(u.uTexel, 2);
    gl.uniform1f(u.uLod, Math.max(0, Math.log2(2 / ratio)));

    // The roll's soft shadow on the film it hasn't reached yet.
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, first.buffer);
    gl.viewport(0, 0, halfW, halfH);
    gl.clear(gl.COLOR_BUFFER_BIT);
    triangles(2);
    gl.useProgram(post.program);
    gl.uniform1i(pu.uSource, 1);
    gl.uniform1i(pu.uMode, 0);
    gl.uniform1f(pu.uSigma, 2);
    gl.activeTexture(gl.TEXTURE1);
    for (const [from, to, x, y] of [
      [first, second, 1 / halfW, 0],
      [second, first, 0, 1 / halfH],
    ] as const) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, to.buffer);
      gl.bindTexture(gl.TEXTURE_2D, from.texture);
      gl.uniform2f(pu.uStep, x, y);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(program.program);
    gl.activeTexture(gl.TEXTURE0);
    triangles(0);
    triangles(1);
    gl.useProgram(post.program);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, first.texture);
    gl.uniform1i(pu.uMode, 1);
    gl.uniform1f(pu.uStrength, 0.4);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.useProgram(program.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    triangles(3);
  };

  const dispose = () => {
    gl.deleteTexture(texture);
    for (const target of [first, second]) {
      gl.deleteTexture(target.texture);
      gl.deleteFramebuffer(target.buffer);
    }
    gl.deleteBuffer(vertexBuffer);
    gl.deleteBuffer(indexBuffer);
    gl.deleteVertexArray(vao);
    gl.deleteProgram(program.program);
    gl.deleteProgram(post.program);
    // Browsers allow only a few contexts, so give this one back at once.
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  };
  return { draw, dispose };
}

export type FilmPeelProps = {
  /** The strip's art. It must have a width and height of its own. */
  image: string;
  /** The first frame is on screen, so the still strip can go. */
  onStart: () => void;
  onDone: () => void;
  /** WebGL isn't available. */
  onUnavailable: () => void;
};

/** Covers its parent, which must be positioned and the same size as the art. */
export function FilmPeel(props: FilmPeelProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });

  useEffect(() => {
    let renderer: Renderer | null = null;
    let frame = 0;
    let stopped = false;
    // A fresh canvas each time: a canvas can't be used again once its context is given back.
    const host = canvasRef.current;
    if (!host) return;
    const image = new Image();
    image.onload = () => {
      if (stopped) return;
      renderer = createRenderer(host, image);
      if (!renderer) {
        latest.current.onUnavailable();
        return;
      }
      renderer.draw(0, 0);
      let began = 0;
      const step = (now: number) => {
        if (began === 0) {
          began = now;
          latest.current.onStart();
        }
        const t = clamp01((now - began) / PEEL_MS);
        const lift = clamp01((t - 0.72) / 0.28);
        renderer?.draw(easeInOut(clamp01(t / 0.86)), lift ** 2);
        host.style.opacity = String(1 - lift ** 2);
        if (t < 1) frame = requestAnimationFrame(step);
        else latest.current.onDone();
      };
      frame = requestAnimationFrame(step);
    };
    image.onerror = () => {
      if (!stopped) latest.current.onUnavailable();
    };
    image.src = latest.current.image;
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      renderer?.dispose();
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute z-20 max-w-none"
      style={{
        left: -MARGIN,
        top: -MARGIN,
        width: `calc(100% + ${MARGIN * 2}px)`,
        height: `calc(100% + ${MARGIN * 2}px)`,
      }}
    />
  );
}
