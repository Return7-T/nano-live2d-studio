import type {
  AvatarLandmarks,
  AvatarModel,
  PhysicsOutputs,
  PixelBounds,
  RigParams,
  RigPart,
} from '../types/rig';

export interface CameraTransform {
  panX: number; // Clip-space offset (-1..1)
  panY: number;
  zoom: number; // 0.45 .. 2.8
}

export interface RenderOptions {
  showMesh: boolean;
  highlightedPartId: string | null;
  bangsShadow: boolean;
  eyeThroughBangs: boolean;
}

interface LoadedPartGPU {
  key: string;
  meta: RigPart;
  texture: WebGLTexture;
  bounds: PixelBounds;
  cols: number;
  rows: number;
  basePositions: Float32Array;
  deformedPositions: Float32Array;
  uvs: Float32Array;
  vertexBuffer: WebGLBuffer;
  uvBuffer: WebGLBuffer;
  indexBuffer: WebGLBuffer;
  wireIndexBuffer: WebGLBuffer;
  indexCount: number;
  wireIndexCount: number;
}

const VERT_SRC = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_pos;
layout(location = 1) in vec2 a_uv;

uniform vec2 u_canvasSize;
uniform vec2 u_viewportSize;
uniform float u_zoom;
uniform vec2 u_pan;
uniform vec2 u_offsetPx;

out vec2 v_uv;

void main() {
  v_uv = a_uv;
  float modelAspect = u_canvasSize.x / max(1.0, u_canvasSize.y);
  float viewAspect = u_viewportSize.x / max(1.0, u_viewportSize.y);

  float scaleX = 0.94;
  float scaleY = 0.94;
  if (viewAspect > modelAspect) {
    scaleX *= modelAspect / viewAspect;
  } else {
    scaleY *= viewAspect / modelAspect;
  }

  vec2 norm = ((a_pos + u_offsetPx) / u_canvasSize) * 2.0 - 1.0;
  norm.y = -norm.y;

  vec2 fitted = vec2(norm.x * scaleX, norm.y * scaleY) * u_zoom + u_pan;
  gl_Position = vec4(fitted, 0.0, 1.0);
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;
in vec2 v_uv;

uniform sampler2D u_tex;
uniform float u_opacity;
uniform float u_alphaCutoff;
uniform float u_cheekBlush;
uniform vec2 u_cheekL;
uniform vec2 u_cheekR;
uniform float u_sparkleBoost;
uniform vec4 u_wireColor;
uniform int u_mode; // 0 = normal, 1 = wireframe, 2 = stencil mask, 3 = dynamic bangs cast shadow

out vec4 outColor;

void main() {
  if (u_mode == 1) {
    outColor = u_wireColor;
    return;
  }

  vec4 c = texture(u_tex, v_uv);

  if (u_mode == 2) {
    if (c.a < u_alphaCutoff) discard;
    outColor = vec4(1.0);
    return;
  }

  if (c.a <= 0.003) discard;

  // Dynamic anime bangs cast shadow onto face_base (soft warm-lavender tint)
  if (u_mode == 3) {
    float sa = c.a * u_opacity;
    vec3 shadowCol = vec3(0.32, 0.22, 0.36);
    outColor = vec4(shadowCol * sa, sa);
    return;
  }

  // Glossy eye jelly & specular highlight boost
  if (u_sparkleBoost > 0.001) {
    c.rgb = min(vec3(1.0), c.rgb * (1.0 + u_sparkleBoost * 0.28));
  }

  // Dynamic rosy cheek blush directly on face_base UVs (zero extra draw calls / zero GC)
  if (u_cheekBlush > 0.001) {
    float dL = length((v_uv - u_cheekL) * vec2(1.0, 1.55));
    float dR = length((v_uv - u_cheekR) * vec2(1.0, 1.55));
    float blush = (smoothstep(0.24, 0.02, dL) + smoothstep(0.24, 0.02, dR)) * u_cheekBlush * 0.42;
    c.rgb = mix(c.rgb, vec3(1.0, 0.42, 0.52), clamp(blush, 0.0, 0.50));
  }

  float finalA = c.a * u_opacity;
  outColor = vec4(c.rgb * finalA, finalA);
}
`;

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type);
  if (!sh) throw new Error('Unable to create WebGL2 shader');
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error(`WebGL2 shader compile error: ${info}`);
  }
  return sh;
}

function cubicBasis(t: number): [number, number, number, number] {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  return [mt2 * mt, 3 * mt2 * t, 3 * mt * t2, t2 * t];
}

function evalBezier1D(t: number, p0: number, p1: number, p2: number, p3: number): number {
  const [b0, b1, b2, b3] = cubicBasis(t);
  return b0 * p0 + b1 * p1 + b2 * p2 + b3 * p3;
}

function evalBezier4x4(
  u: number,
  v: number,
  dx: Float32Array,
  dy: Float32Array
): [number, number] {
  const bu = cubicBasis(u);
  const bv = cubicBasis(v);
  let ox = 0;
  let oy = 0;
  for (let r = 0; r < 4; r++) {
    const wv = bv[r];
    const rowIdx = r * 4;
    for (let c = 0; c < 4; c++) {
      const w = wv * bu[c];
      ox += w * dx[rowIdx + c];
      oy += w * dy[rowIdx + c];
    }
  }
  return [ox, oy];
}

function rotate2D(x: number, y: number, px: number, py: number, rad: number): [number, number] {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const dx = x - px;
  const dy = y - py;
  return [px + dx * c - dy * s, py + dx * s + dy * c];
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * If a part arrived as a full-canvas PNG (fullCanvas: true), automatically compute
 * its tight alpha bounding box (alpha >= 16) and crop it into an offscreen canvas so
 * 100% of mesh vertices hug actual painted pixels.
 */
function prepareTextureSource(
  img: HTMLImageElement,
  part: RigPart,
  canvasW: number,
  canvasH: number
): { source: HTMLImageElement | HTMLCanvasElement; bounds: PixelBounds } {
  if (!part.fullCanvas && part.bounds.w > 0 && part.bounds.h > 0) {
    return { source: img, bounds: part.bounds };
  }

  const w = img.naturalWidth || canvasW;
  const h = img.naturalHeight || canvasH;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return { source: img, bounds: { x: 0, y: 0, w: canvasW, h: canvasH } };
  }
  ctx.drawImage(img, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;

  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (d[(y * w + x) * 4 + 3] >= 16) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) {
    return { source: img, bounds: { x: 0, y: 0, w: canvasW, h: canvasH } };
  }

  const pad = 4;
  const x0 = Math.max(0, minX - pad);
  const y0 = Math.max(0, minY - pad);
  const x1 = Math.min(w - 1, maxX + pad);
  const y1 = Math.min(h - 1, maxY + pad);
  const cw = x1 - x0 + 1;
  const ch = y1 - y0 + 1;

  const crop = document.createElement('canvas');
  crop.width = cw;
  crop.height = ch;
  const cctx = crop.getContext('2d')!;
  cctx.drawImage(c, x0, y0, cw, ch, 0, 0, cw, ch);

  const sx = canvasW / Math.max(1, w);
  const sy = canvasH / Math.max(1, h);
  return {
    source: crop,
    bounds: {
      x: x0 * sx,
      y: y0 * sy,
      w: cw * sx,
      h: ch * sy,
    },
  };
}

export class Live2DWebGL2Renderer {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram;

  private uCanvasSize: WebGLUniformLocation | null;
  private uViewportSize: WebGLUniformLocation | null;
  private uZoom: WebGLUniformLocation | null;
  private uPan: WebGLUniformLocation | null;
  private uOffsetPx: WebGLUniformLocation | null;
  private uTex: WebGLUniformLocation | null;
  private uOpacity: WebGLUniformLocation | null;
  private uAlphaCutoff: WebGLUniformLocation | null;
  private uCheekBlush: WebGLUniformLocation | null;
  private uCheekL: WebGLUniformLocation | null;
  private uCheekR: WebGLUniformLocation | null;
  private uSparkleBoost: WebGLUniformLocation | null;
  private uWireColor: WebGLUniformLocation | null;
  private uMode: WebGLUniformLocation | null;

  private partCache = new Map<string, LoadedPartGPU>();
  private loadingKeys = new Set<string>();
  private cachedPartsRef: RigPart[] | null = null;
  private cachedSortedParts: RigPart[] = [];
  private loadedById = new Map<string, LoadedPartGPU>();
  private loadedByRole = new Map<string, LoadedPartGPU>();
  private activeOrdered: LoadedPartGPU[] = [];
  private stateMap = new Map<
    string,
    { opacity: number; cheekBlush: number; sparkleBoost: number; cheekL: [number, number]; cheekR: [number, number] }
  >();
  private lastRenderSnapshot: {
    model: AvatarModel;
    params: RigParams;
    phys: PhysicsOutputs;
    camera: CameraTransform;
    options: RenderOptions;
  } | null = null;
  private warpDx = new Float32Array(16);
  private warpDy = new Float32Array(16);
  private disposed = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
      stencil: true,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    });
    if (!gl) {
      throw new Error('当前浏览器不支持 WebGL2（需要硬件加速与 Stencil 缓冲）。');
    }
    this.gl = gl;

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
    const prog = gl.createProgram()!;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(`WebGL2 program link error: ${gl.getProgramInfoLog(prog)}`);
    }
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    this.program = prog;
    gl.useProgram(prog);

    this.uCanvasSize = gl.getUniformLocation(prog, 'u_canvasSize');
    this.uViewportSize = gl.getUniformLocation(prog, 'u_viewportSize');
    this.uZoom = gl.getUniformLocation(prog, 'u_zoom');
    this.uPan = gl.getUniformLocation(prog, 'u_pan');
    this.uOffsetPx = gl.getUniformLocation(prog, 'u_offsetPx');
    this.uTex = gl.getUniformLocation(prog, 'u_tex');
    this.uOpacity = gl.getUniformLocation(prog, 'u_opacity');
    this.uAlphaCutoff = gl.getUniformLocation(prog, 'u_alphaCutoff');
    this.uCheekBlush = gl.getUniformLocation(prog, 'u_cheekBlush');
    this.uCheekL = gl.getUniformLocation(prog, 'u_cheekL');
    this.uCheekR = gl.getUniformLocation(prog, 'u_cheekR');
    this.uSparkleBoost = gl.getUniformLocation(prog, 'u_sparkleBoost');
    this.uWireColor = gl.getUniformLocation(prog, 'u_wireColor');
    this.uMode = gl.getUniformLocation(prog, 'u_mode');
  }

  public syncModel(model: AvatarModel): void {
    const needed = new Set(model.parts.map((p) => `${p.id}::${p.imageUrl}`));
    for (const [key, gpu] of this.partCache.entries()) {
      if (!needed.has(key)) {
        this.disposePart(gpu);
        this.partCache.delete(key);
      }
    }

    for (const part of model.parts) {
      const key = `${part.id}::${part.imageUrl}`;
      const existing = this.partCache.get(key);
      if (existing) {
        existing.meta = part;
        continue;
      }
      if (this.loadingKeys.has(key)) continue;
      this.loadingKeys.add(key);

      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        this.loadingKeys.delete(key);
        if (this.disposed) return;
        const gpu = this.createPartGPU(key, part, img, model.width || 864, model.height || 1152);
        this.partCache.set(key, gpu);
      };
      img.onerror = () => {
        this.loadingKeys.delete(key);
      };
      img.src = part.imageUrl;
    }
  }

  private createPartGPU(
    key: string,
    part: RigPart,
    img: HTMLImageElement,
    canvasW: number,
    canvasH: number
  ): LoadedPartGPU {
    const gl = this.gl;
    const { source, bounds } = prepareTextureSource(img, part, canvasW, canvasH);

    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.generateMipmap(gl.TEXTURE_2D);

    const cols = Math.max(2, Math.min(32, part.meshCols || 10));
    const rows = Math.max(2, Math.min(32, part.meshRows || 10));
    const numVerts = (cols + 1) * (rows + 1);
    const basePositions = new Float32Array(numVerts * 2);
    const deformedPositions = new Float32Array(numVerts * 2);
    const uvs = new Float32Array(numVerts * 2);

    let k = 0;
    for (let r = 0; r <= rows; r++) {
      const v = r / rows;
      const py = bounds.y + v * bounds.h;
      for (let c = 0; c <= cols; c++) {
        const u = c / cols;
        const px = bounds.x + u * bounds.w;
        basePositions[k] = px;
        basePositions[k + 1] = py;
        deformedPositions[k] = px;
        deformedPositions[k + 1] = py;
        uvs[k] = u;
        uvs[k + 1] = v;
        k += 2;
      }
    }

    const triIndices: number[] = [];
    const wireIndices: number[] = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const tl = r * (cols + 1) + c;
        const tr = tl + 1;
        const bl = tl + (cols + 1);
        const br = bl + 1;
        triIndices.push(tl, bl, tr, tr, bl, br);
        wireIndices.push(tl, tr, tr, br, br, bl, bl, tl, tl, br);
      }
    }

    const vertexBuffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, deformedPositions, gl.DYNAMIC_DRAW);

    const uvBuffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, uvBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, uvs, gl.STATIC_DRAW);

    const indexBuffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(triIndices), gl.STATIC_DRAW);

    const wireIndexBuffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, wireIndexBuffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(wireIndices), gl.STATIC_DRAW);

    return {
      key,
      meta: part,
      texture,
      bounds,
      cols,
      rows,
      basePositions,
      deformedPositions,
      uvs,
      vertexBuffer,
      uvBuffer,
      indexBuffer,
      wireIndexBuffer,
      indexCount: triIndices.length,
      wireIndexCount: wireIndices.length,
    };
  }

  private disposePart(gpu: LoadedPartGPU): void {
    const gl = this.gl;
    gl.deleteTexture(gpu.texture);
    gl.deleteBuffer(gpu.vertexBuffer);
    gl.deleteBuffer(gpu.uvBuffer);
    gl.deleteBuffer(gpu.indexBuffer);
    gl.deleteBuffer(gpu.wireIndexBuffer);
  }

  public resize(width: number, height: number, dpr: number): void {
    const w = Math.max(1, Math.floor(width * dpr));
    const h = Math.max(1, Math.floor(height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.gl.viewport(0, 0, w, h);
  }

  public captureSnapshot(): string {
    if (this.lastRenderSnapshot) {
      const s = this.lastRenderSnapshot;
      this.render(s.model, s.params, s.phys, s.camera, s.options);
    }
    return this.canvas.toDataURL('image/png');
  }

  public render(
    model: AvatarModel,
    params: RigParams,
    phys: PhysicsOutputs,
    camera: CameraTransform,
    options: RenderOptions
  ): void {
    const gl = this.gl;
    const W = model.width || 864;
    const H = model.height || 1152;
    const vw = this.canvas.width;
    const vh = this.canvas.height;
    if (vw === 0 || vh === 0) return;

    this.lastRenderSnapshot = { model, params, phys, camera, options };

    gl.viewport(0, 0, vw, vh);
    gl.clearStencil(0);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    gl.useProgram(this.program);

    gl.uniform2f(this.uCanvasSize, W, H);
    gl.uniform2f(this.uViewportSize, vw, vh);
    gl.uniform1f(this.uZoom, camera.zoom);
    gl.uniform2f(this.uPan, camera.panX, camera.panY);
    gl.uniform1i(this.uTex, 0);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    if (this.cachedPartsRef !== model.parts) {
      this.cachedPartsRef = model.parts;
      this.cachedSortedParts = [...model.parts].sort((a, b) => a.zIndex - b.zIndex);
    }

    const loadedById = this.loadedById;
    const loadedByRole = this.loadedByRole;
    const activeOrdered = this.activeOrdered;
    loadedById.clear();
    loadedByRole.clear();
    activeOrdered.length = 0;

    for (let i = 0; i < this.cachedSortedParts.length; i++) {
      const part = this.cachedSortedParts[i];
      const gpu = this.partCache.get(`${part.id}::${part.imageUrl}`);
      if (!gpu) continue;
      gpu.meta = part;
      loadedById.set(part.id, gpu);
      loadedByRole.set(part.role, gpu);
      activeOrdered.push(gpu);
    }

    if (activeOrdered.length === 0) return;

    const nowSec = performance.now() * 0.001;
    const hasPoutLayer = loadedByRole.has('mouth_pout');
    const hasScleraL = loadedByRole.has('eye_l_sclera');
    const hasScleraR = loadedByRole.has('eye_r_sclera');
    const hasClosedL = loadedByRole.has('eye_l_closed');
    const hasClosedR = loadedByRole.has('eye_r_closed');
    const hasArms = loadedByRole.has('arm_l') || loadedByRole.has('arm_r');

    // Step 1: Deform visible meshes once & upload VBO ONCE per frame (eliminates redundant GPU uploads on stencil/shadow passes!)
    const stateMap = this.stateMap;
    stateMap.clear();

    const deformFlags = {
      hasPoutLayer,
      hasScleraL,
      hasScleraR,
      hasClosedL,
      hasClosedR,
      hasArms,
    };

    for (let i = 0; i < activeOrdered.length; i++) {
      const gpu = activeOrdered[i];
      if (!gpu.meta.visible) continue;
      const st = this.deformPart(gpu, model.landmarks, W, H, params, phys, nowSec, deformFlags);
      stateMap.set(gpu.meta.id, st);
      if (st.opacity > 0.004) {
        gl.bindBuffer(gl.ARRAY_BUFFER, gpu.vertexBuffer);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, gpu.deformedPositions);
      }
    }

    const yawNorm = params.angleX / 30;
    const frontHairGpu = loadedByRole.get('front_hair');

    // Step 2: Render in z-order with 3-pass WebGL2 Stencil Buffer magic
    for (const gpu of activeOrdered) {
      const meta = gpu.meta;
      if (!meta.visible) continue;
      const st = stateMap.get(meta.id);
      if (!st || st.opacity <= 0.004) continue;

      if (meta.clipBy) {
        const maskGpu = loadedById.get(meta.clipBy) || loadedByRole.get(meta.clipBy);
        const maskSt = maskGpu ? stateMap.get(maskGpu.meta.id) : null;
        if (maskGpu && maskGpu.meta.visible && maskSt && maskSt.opacity > 0.01) {
          gl.enable(gl.STENCIL_TEST);
          gl.clear(gl.STENCIL_BUFFER_BIT);
          gl.colorMask(false, false, false, false);
          gl.stencilFunc(gl.ALWAYS, 1, 0xff);
          gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
          this.drawMesh(maskGpu, 1, 0, 0, st.cheekL, st.cheekR, 2);

          gl.colorMask(true, true, true, true);
          gl.stencilFunc(gl.EQUAL, 1, 0xff);
          gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
          this.drawMesh(gpu, st.opacity, st.cheekBlush, st.sparkleBoost, st.cheekL, st.cheekR, 0);
          gl.disable(gl.STENCIL_TEST);
        } else {
          this.drawMesh(gpu, st.opacity, st.cheekBlush, st.sparkleBoost, st.cheekL, st.cheekR, 0);
        }
      } else {
        this.drawMesh(gpu, st.opacity, st.cheekBlush, st.sparkleBoost, st.cheekL, st.cheekR, 0);
      }

      // Pass A: Dynamic anime bangs cast shadow onto head_base (clipped strictly inside face skin!)
      if (
        options.bangsShadow &&
        meta.role === 'head_base' &&
        frontHairGpu &&
        frontHairGpu.meta.visible
      ) {
        const fhSt = stateMap.get(frontHairGpu.meta.id);
        if (fhSt && fhSt.opacity > 0.02) {
          gl.enable(gl.STENCIL_TEST);
          gl.clear(gl.STENCIL_BUFFER_BIT);
          gl.colorMask(false, false, false, false);
          gl.stencilFunc(gl.ALWAYS, 1, 0xff);
          gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
          this.drawMesh(gpu, 1, 0, 0, st.cheekL, st.cheekR, 2);

          gl.colorMask(true, true, true, true);
          gl.stencilFunc(gl.EQUAL, 1, 0xff);
          gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
          this.drawMesh(
            frontHairGpu,
            0.13 * fhSt.opacity,
            0,
            0,
            st.cheekL,
            st.cheekR,
            3,
            -yawNorm * (W * 0.0046),
            H * 0.0085
          );
          gl.disable(gl.STENCIL_TEST);
        }
      }

      // Pass B: Classic anime "Eye Lashes & Brows Through Bangs" semi-transparent overlay
      if (options.eyeThroughBangs && meta.role === 'front_hair') {
        gl.enable(gl.STENCIL_TEST);
        gl.clear(gl.STENCIL_BUFFER_BIT);
        gl.colorMask(false, false, false, false);
        gl.stencilFunc(gl.ALWAYS, 1, 0xff);
        gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
        this.drawMesh(gpu, 1, 0, 0, st.cheekL, st.cheekR, 2);

        gl.colorMask(true, true, true, true);
        gl.stencilFunc(gl.EQUAL, 1, 0xff);
        gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);

        const lashRoles = [
          'eye_r_lashes_upper',
          'eye_l_lashes_upper',
          'eye_r_crease',
          'eye_l_crease',
          'eye_r_closed',
          'eye_l_closed',
        ];
        for (const r of lashRoles) {
          const target = loadedByRole.get(r);
          const tSt = target ? stateMap.get(target.meta.id) : null;
          if (target && target.meta.visible && tSt && tSt.opacity > 0.02) {
            this.drawMesh(target, tSt.opacity * 0.18, 0, 0, st.cheekL, st.cheekR, 0);
          }
        }
        for (const r of ['brow_r', 'brow_l']) {
          const target = loadedByRole.get(r);
          const tSt = target ? stateMap.get(target.meta.id) : null;
          if (target && target.meta.visible && tSt && tSt.opacity > 0.02) {
            this.drawMesh(target, tSt.opacity * 0.52, 0, 0, st.cheekL, st.cheekR, 0);
          }
        }
        gl.disable(gl.STENCIL_TEST);
      }
    }

    // Step 3: Wireframe overlay & selected-part highlight
    if (options.showMesh || options.highlightedPartId) {
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      for (const gpu of activeOrdered) {
        const isHi = options.highlightedPartId === gpu.meta.id;
        if (!options.showMesh && !isHi) continue;
        if (!gpu.meta.visible) continue;
        const st = stateMap.get(gpu.meta.id);
        if (!st || st.opacity <= 0.04) continue;
        if (isHi) {
          gl.uniform4f(this.uWireColor, 0.96, 0.42, 0.14, 0.88);
        } else if (gpu.meta.group === 'face') {
          gl.uniform4f(this.uWireColor, 0.22, 0.68, 0.98, 0.44);
        } else if (gpu.meta.group === 'hair') {
          gl.uniform4f(this.uWireColor, 0.38, 0.48, 0.96, 0.36);
        } else {
          gl.uniform4f(this.uWireColor, 0.16, 0.72, 0.56, 0.32);
        }
        this.drawMesh(gpu, 1, 0, 0, st.cheekL, st.cheekR, 1);
      }
    }
  }

  private drawMesh(
    gpu: LoadedPartGPU,
    opacity: number,
    cheekBlush: number,
    sparkleBoost: number,
    cheekL: [number, number],
    cheekR: [number, number],
    mode: number,
    offsetX = 0,
    offsetY = 0
  ): void {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, gpu.vertexBuffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, gpu.uvBuffer);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, gpu.texture);

    gl.uniform2f(this.uOffsetPx, offsetX, offsetY);
    gl.uniform1f(this.uOpacity, opacity);
    gl.uniform1f(this.uAlphaCutoff, 0.28);
    gl.uniform1f(this.uCheekBlush, cheekBlush);
    gl.uniform2f(this.uCheekL, cheekL[0], cheekL[1]);
    gl.uniform2f(this.uCheekR, cheekR[0], cheekR[1]);
    gl.uniform1f(this.uSparkleBoost, sparkleBoost);
    gl.uniform1i(this.uMode, mode);

    if (mode === 1) {
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gpu.wireIndexBuffer);
      gl.drawElements(gl.LINES, gpu.wireIndexCount, gl.UNSIGNED_SHORT, 0);
    } else {
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gpu.indexBuffer);
      gl.drawElements(gl.TRIANGLES, gpu.indexCount, gl.UNSIGNED_SHORT, 0);
    }
  }

  private deformPart(
    gpu: LoadedPartGPU,
    lm: AvatarLandmarks,
    W: number,
    H: number,
    p: RigParams,
    phys: PhysicsOutputs,
    nowSec: number,
    flags: {
      hasPoutLayer: boolean;
      hasScleraL: boolean;
      hasScleraR: boolean;
      hasClosedL: boolean;
      hasClosedR: boolean;
      hasArms: boolean;
    }
  ): {
    opacity: number;
    cheekBlush: number;
    sparkleBoost: number;
    cheekL: [number, number];
    cheekR: [number, number];
  } {
    const role = gpu.meta.role;
    const B = gpu.bounds;
    const base = gpu.basePositions;
    const out = gpu.deformedPositions;
    const uvs = gpu.uvs;

    const ax = p.angleX / 30;
    const ay = p.angleY / 30;
    const azRad = (p.angleZ * Math.PI) / 180;
    const bodyX = p.bodyAngleX / 15;
    const bodyY = p.bodyAngleY / 10;
    const bodyZRad = (p.bodyAngleZ * Math.PI) / 180;
    const breath = p.breath;

    const scale = W / 864; // Scale pixel displacements proportionally to canvas width

    const spineX = lm.headPivot.x * W;
    const spineY = H * 0.92;
    const neckX = lm.neckPivot.x * W;
    const neckY = lm.neckPivot.y * H;
    const headPivotX = lm.headPivot.x * W;
    const headPivotY = lm.headPivot.y * H;
    const faceRxPx = Math.max(40, lm.faceRadius.rx * W);

    const torsoWeightFn = (py: number) => clamp((spineY - py) / Math.max(40, spineY - headPivotY), 0, 1.08);

    const transformBodyPoint = (x: number, y: number, amp = 1, applyBreath = true): [number, number] => {
      const tw = torsoWeightFn(y);
      let nx = x + bodyX * 16.5 * scale * tw * amp;
      let ny = y - bodyY * 9.5 * scale * tw * amp - (applyBreath ? breath * 10.5 * scale * tw : 0);
      nx = spineX + (nx - spineX) * (1 - Math.abs(bodyX) * 0.048 * tw);
      const rot = bodyZRad * 0.54 * Math.min(1, 0.32 + 0.68 * tw);
      return rotate2D(nx, ny, spineX, spineY, rot);
    };

    // Compute deformed neck & head pivot anchors
    const [deformedNeckX, deformedNeckY] = transformBodyPoint(neckX, neckY, 1, true);
    const neckTw = torsoWeightFn(neckY);
    const neckBodyRot = bodyZRad * 0.52 * Math.min(1, 0.32 + 0.68 * neckTw);
    const neckHeadRot = azRad * 0.3;
    const headShiftX = ax * 6.5 * scale;
    const headScaleY = 1 + ay * 0.12;
    const [deformedHeadX, deformedHeadY] = rotate2D(
      deformedNeckX + (headPivotX - neckX) + headShiftX,
      deformedNeckY + (headPivotY - neckY) * headScaleY,
      deformedNeckX,
      deformedNeckY,
      neckBodyRot + neckHeadRot
    );
    const totalHeadRot = neckBodyRot + azRad * 0.78;

    // 2.5D Head Projection transform with depth parallax & subtle spherical perspective curvature
    const transformHeadPoint = (
      x: number,
      y: number,
      depthX: number,
      depthY: number,
      foreshorten = 0.055
    ): [number, number] => {
      let lx = x - headPivotX + ax * 15.5 * scale * depthX;
      let ly = y - headPivotY - ay * 11.2 * scale * depthY;
      const fx = 1 - Math.abs(ax) * foreshorten;
      const curveY = -Math.pow(lx / Math.max(80, faceRxPx * 1.15), 2) * ay * 2.4 * scale * depthX;
      lx *= fx;
      ly += curveY;
      const [rx, ry] = rotate2D(lx, ly, 0, 0, totalHeadRot);
      return [deformedHeadX + rx, deformedHeadY + ry];
    };

    // Smooth neck spline blend (upper body follows neck without tearing jaw or stretching chest!)
    const transformNeckPoint = (x: number, y: number): [number, number] => {
      const neckZoneBottom = neckY + (neckY - headPivotY) * 0.55;
      const t = clamp((neckZoneBottom - y) / Math.max(24, neckZoneBottom - headPivotY), 0, 1.35);
      if (t <= 1e-4) return transformBodyPoint(x, y, 1, true);
      const t01 = Math.min(1, t);
      const smooth = t01 * t01 * (3 - 2 * t01);
      const over = Math.max(0, t - 1);
      let lx = x - neckX;
      let ly = y - neckY;
      lx *= 1 - over * (0.14 + Math.abs(ax) * 0.16);
      ly *= 1 + ay * 0.12 * t01;
      lx += headShiftX * smooth;
      const rot = neckHeadRot * smooth + azRad * 0.34 * over;
      const [rx, ry] = rotate2D(lx, ly, 0, 0, rot);
      const [bx, by] = rotate2D(rx, ry, 0, 0, neckBodyRot);
      return [deformedNeckX + bx, deformedNeckY + by];
    };

    // Eye & Mouth crossfade states
    const eyeLOpen = clamp(p.eyeLOpen, 0, 1.25);
    const eyeROpen = clamp(p.eyeROpen, 0, 1.25);
    const eyeLSmile = clamp(p.eyeLSmile, 0, 1);
    const eyeRSmile = clamp(p.eyeRSmile, 0, 1);
    const mouthOpenY = clamp(p.mouthOpenY, 0, 1);
    const mouthForm = clamp(p.mouthForm, -1, 1);
    const mouthFunnel = clamp(p.mouthFunnel, 0, 1);
    const mouthPucker = clamp(p.mouthPucker, 0, 1);
    const mouthX = clamp(p.mouthX, -1, 1);
    const cheekPuff = clamp(p.cheekPuff, 0, 1);

    // Crisp zero-grey eye-close handoff: open eye stays 100% opaque all the way down to 0.11,
    // then eye_closed fades IN fully (0.11 -> 0.05) BEFORE open lashes fade OUT (0.07 -> 0.02)
    // so total black lash alpha NEVER dips to grey during handoff!
    const closeAmtL = Math.max(
      eyeLOpen < 0.11 ? clamp((0.11 - eyeLOpen) / 0.06, 0, 1) : 0,
      eyeLSmile > 0.82 && eyeLOpen < 0.28 ? clamp((eyeLSmile - 0.82) / 0.18, 0, 1) : 0
    );
    const closeAmtR = Math.max(
      eyeROpen < 0.11 ? clamp((0.11 - eyeROpen) / 0.06, 0, 1) : 0,
      eyeRSmile > 0.82 && eyeROpen < 0.28 ? clamp((eyeRSmile - 0.82) / 0.18, 0, 1) : 0
    );
    const openKeepL = flags.hasClosedL ? clamp(1 - Math.max(0, (closeAmtL - 0.55) / 0.45), 0, 1) : 1;
    const openKeepR = flags.hasClosedR ? clamp(1 - Math.max(0, (closeAmtR - 0.55) / 0.45), 0, 1) : 1;

    let opacity = gpu.meta.opacity;
    let cheekBlush = 0;
    let sparkleBoost = 0;

    if (role === 'eye_l_closed') opacity *= clamp(closeAmtL, 0, 1);
    else if (role === 'eye_r_closed') opacity *= clamp(closeAmtR, 0, 1);
    else if (
      role === 'eye_l_sclera' ||
      role === 'eye_l_iris' ||
      role === 'eye_l_highlight_main' ||
      role === 'eye_l_highlight_sub'
    ) {
      opacity *= flags.hasClosedL ? Math.max(0, 1 - closeAmtL * 1.15) : 1;
    } else if (role === 'eye_l_lashes_upper' || role === 'eye_l_lashes_lower') {
      opacity *= openKeepL;
    } else if (
      role === 'eye_r_sclera' ||
      role === 'eye_r_iris' ||
      role === 'eye_r_highlight_main' ||
      role === 'eye_r_highlight_sub'
    ) {
      opacity *= flags.hasClosedR ? Math.max(0, 1 - closeAmtR * 1.15) : 1;
    } else if (role === 'eye_r_lashes_upper' || role === 'eye_r_lashes_lower') {
      opacity *= openKeepR;
    } else if (role === 'eye_l_crease') {
      opacity *= Math.max(0.22, 1 - closeAmtL * 0.75);
    } else if (role === 'eye_r_crease') {
      opacity *= Math.max(0.22, 1 - closeAmtR * 0.75);
    }

    // Mutually exclusive, razor-clean mouth layer transitions (ZERO double-mouth ghosting EVER!)
    const poutScore = Math.max(mouthPucker, mouthFunnel * 0.88);
    const poutRaw = flags.hasPoutLayer ? clamp((poutScore - 0.46) / 0.12, 0, 1) : 0;
    const poutBlend = poutRaw * poutRaw * (3 - 2 * poutRaw);

    const openRaw = mouthOpenY <= 0.025 ? 0 : clamp((mouthOpenY - 0.025) / 0.055, 0, 1);
    const openAlpha = openRaw * openRaw * (3 - 2 * openRaw);
    const closedRaw = clamp((mouthOpenY - 0.015) / 0.042, 0, 1);
    const closedAlpha = 1 - closedRaw * closedRaw * (3 - 2 * closedRaw);

    if (role === 'mouth_closed') opacity *= closedAlpha;
    else if (role === 'mouth_pout') opacity *= openAlpha * poutBlend;
    else if (
      role === 'mouth_cavity' ||
      role === 'mouth_tongue' ||
      role === 'mouth_teeth' ||
      role === 'mouth_lip_open'
    ) {
      // Goes ALL the way to 0.0 when poutBlend = 1 (zero faint cavity ghost behind O/U/Surprised mouth!)
      opacity *= openAlpha * (1 - poutBlend);
      if (role === 'mouth_teeth') {
        opacity *= clamp((mouthOpenY - 0.12) / 0.2, 0.18, 1) * Math.max(0.2, 1 - mouthPucker * 0.65 - mouthFunnel * 0.35);
      }
    } else if (role === 'neck_shadow') {
      opacity *= clamp(0.75 - ay * 0.35, 0.3, 1);
    }

    if (role === 'head_base') {
      cheekBlush = clamp(p.cheekBlush, 0, 1);
    }
    if (role === 'eye_l_highlight_main' || role === 'eye_r_highlight_main' || role === 'eye_l_highlight_sub' || role === 'eye_r_highlight_sub') {
      sparkleBoost = 0.55 + (eyeLSmile + eyeRSmile) * 0.35 + p.eyeSparkle * 0.6;
    }

    // Compute cheek UV coordinates inside head_base tight bounds for shader blush
    const cheekL: [number, number] = [
      clamp((lm.cheekL.x * W - B.x) / Math.max(1, B.w), 0.05, 0.95),
      clamp((lm.cheekL.y * H - B.y) / Math.max(1, B.h), 0.05, 0.95),
    ];
    const cheekR: [number, number] = [
      clamp((lm.cheekR.x * W - B.x) / Math.max(1, B.w), 0.05, 0.95),
      clamp((lm.cheekR.y * H - B.y) / Math.max(1, B.h), 0.05, 0.95),
    ];

    if (opacity <= 0.004) {
      return { opacity: 0, cheekBlush, sparkleBoost, cheekL, cheekR };
    }

    // Populate 4x4 Cubic Bezier control grid for volumetric warping
    if (role === 'head_base') {
      this.warpDx.fill(0);
      this.warpDy.fill(0);
      const puffPx = cheekPuff * 13 * scale;
      const jawDropPx = mouthOpenY * 6.5 * scale;
      const yawCurvePx = ax * 6.8 * scale;
      // Row 2 (cheeks)
      this.warpDx[8] = -puffPx + yawCurvePx * 0.65;
      this.warpDx[9] = -puffPx * 0.3 + yawCurvePx;
      this.warpDx[10] = puffPx * 0.3 + yawCurvePx;
      this.warpDx[11] = puffPx + yawCurvePx * 0.65;
      this.warpDy[8] = cheekPuff * 2.5 * scale;
      this.warpDy[11] = cheekPuff * 2.5 * scale;
      // Row 3 (chin & jaw drop)
      this.warpDx[12] = -puffPx * 0.4 + yawCurvePx * 0.22;
      this.warpDx[13] = yawCurvePx * 0.18;
      this.warpDx[14] = yawCurvePx * 0.18;
      this.warpDx[15] = puffPx * 0.4 + yawCurvePx * 0.22;
      this.warpDy[13] = jawDropPx;
      this.warpDy[14] = jawDropPx;
    } else if (role === 'back_hair') {
      this.warpDx.fill(0);
      this.warpDy.fill(0);
      const s1 = phys.hairBack1 * 22 * scale;
      const s2 = phys.hairBack2 * 40 * scale;
      const breathFlare = breath * 5.2 * scale;
      for (let c = 0; c < 4; c++) {
        const cn = (c - 1.5) / 1.5;
        this.warpDx[4 + c] = s1 * 0.5;
        this.warpDx[8 + c] = s1 * 0.95 + cn * breathFlare * 0.5;
        this.warpDx[12 + c] = s2 + cn * breathFlare;
        this.warpDy[8 + c] = -Math.abs(s1) * 0.14;
        this.warpDy[12 + c] = -Math.abs(s2) * 0.2;
      }
    }

    // Mouth vowel shape scaling: starts from a crisp parted slit anchored on the upper lip
    const mouthScaleX = Math.max(0.52, 0.86 + mouthForm * 0.22 - mouthFunnel * 0.22 - mouthPucker * 0.28);
    const mouthScaleY = 0.12 + Math.pow(mouthOpenY, 0.86) * 0.96 + mouthFunnel * 0.12 - mouthPucker * 0.08;
    const mouthShiftX = mouthX * 7.5 * scale;

    // Click-to-bounce ("ぴょん") global hop & subtle vertical float (bodyPosY: gentle ±1.5% canvas height)
    const bounceY = phys.bounceOffsetY * H * 0.042;
    const bounceSquash = 1 + phys.bounceOffsetY * 0.032;
    const subtleFloatY = -clamp(p.bodyPosY ?? 0, -1, 1) * H * 0.015;

    const bustCx = lm.bustCenter.x * W;
    const bustCy = lm.bustCenter.y * H;
    const bustRx = Math.max(40, lm.bustCenter.w * W * 0.65);
    const bustRy = Math.max(40, lm.bustCenter.h * H * 0.65);

    const neckZoneBottom = neckY + (neckY - headPivotY) * 0.55;

    // Optional user fine-tune micro-adjustment (Hair Fit Adjuster: X/Y px offset + pivot-anchored scale)
    const adjOx = (gpu.meta.offsetX ?? 0) * scale;
    const adjOy = (gpu.meta.offsetY ?? 0) * scale;
    const adjScale = gpu.meta.scale ?? 1;
    const adjPivX = gpu.meta.pivot.x * W;
    const adjPivY = gpu.meta.pivot.y * H;
    const hasPartAdj = Math.abs(adjOx) > 0.001 || Math.abs(adjOy) > 0.001 || Math.abs(adjScale - 1) > 0.0005;

    for (let i = 0; i < base.length; i += 2) {
      let bx = base[i];
      let by = base[i + 1];
      if (hasPartAdj) {
        bx = adjPivX + (bx - adjPivX) * adjScale + adjOx;
        by = adjPivY + (by - adjPivY) * adjScale + adjOy;
      }
      const u = uvs[i];
      const v = uvs[i + 1];
      let x = bx;
      let y = by;

      if (role === 'body') {
        if (by < neckZoneBottom) {
          [x, y] = transformNeckPoint(x, y);
        } else {
          // Breathing chest expansion + subtle shoulder buoyancy + bust secondary spring bounce
          const chestBand = Math.sin(clamp((by - neckZoneBottom) / (H * 0.26), 0, 1) * Math.PI);
          x += (u - 0.5) * chestBand * breath * 9.8 * scale;
          y -= chestBand * breath * 2.4 * scale;
          // Graceful fallback arm-breathing sway for legacy single-layer body models without split arm_l/arm_r
          if (!flags.hasArms) {
            const sideDist = Math.abs(u - 0.5);
            if (sideDist > 0.24 && v > 0.14 && v < 0.82) {
              const armW = clamp((sideDist - 0.24) / 0.24, 0, 1);
              const armV = Math.pow(clamp((v - 0.14) / 0.58, 0, 1), 1.35);
              const isLeftSide = u > 0.5;
              const paramSwing = isLeftSide ? (p.armL ?? 0) : (p.armR ?? 0);
              const dir = isLeftSide ? 1 : -1;
              x += dir * ((breath - 0.46) * 5.2 + paramSwing * 14.0) * scale * armW * armV;
              y -= ((breath - 0.46) * 2.8 + paramSwing * 5.5) * scale * armW * armV;
            }
          }
          const dbx = (bx - bustCx) / bustRx;
          const dby = (by - bustCy) / bustRy;
          const d2 = dbx * dbx + dby * dby;
          if (d2 < 2.8) {
            const inf = Math.exp(-d2 * 1.45);
            x += phys.bustOffsetX * 36 * scale * inf;
            y += phys.bustOffsetY * 42 * scale * inf;
          }
          [x, y] = transformBodyPoint(x, y, 1, true);
        }
      } else if (role === 'arm_l' || role === 'arm_r') {
        const isL = role === 'arm_l'; // Character's Left (viewer's RIGHT)
        const sign = isL ? -1 : 1; // Outward lift: arm_l rotates CCW (-rad), arm_r rotates CW (+rad)
        const pivX = gpu.meta.pivot.x * W;
        const pivY = gpu.meta.pivot.y * H;

        // 1) Organic breathing buoyancy + active arm swing + subtle gravity/pendulum inertia
        const breathRot = (breath - 0.46) * 0.068 * sign;
        const paramArm = clamp(isL ? (p.armL ?? 0) : (p.armR ?? 0), -1, 1);
        const armPend = isL ? phys.armL : phys.armR;
        const swingRot = breathRot + paramArm * 0.185 * sign + armPend * 0.095 - bodyZRad * 0.12;

        // 2) Supple sleeve/wrist follow-through bend down the arm length (0 at shoulder -> smooth at cuff/hand)
        const distT = Math.pow(clamp((v - 0.08) / 0.92, 0, 1), 1.75);
        x += armPend * 7.8 * scale * distT;
        y -= (breath - 0.46) * 2.2 * scale * Math.pow(v, 0.85);

        [x, y] = rotate2D(x, y, pivX, pivY, swingRot);

        // 3) Pin shoulder socket to exact breathing-expanded torso shoulder point (zero raglan seam slip!)
        const chestBandPiv = Math.sin(clamp((pivY - neckZoneBottom) / (H * 0.26), 0, 1) * Math.PI);
        const shoulderExpandX = (isL ? 1 : -1) * chestBandPiv * breath * 3.1 * scale;
        const shoulderLiftY = -chestBandPiv * breath * 2.4 * scale;
        const [deformedShoulderX, deformedShoulderY] = transformBodyPoint(
          pivX + shoulderExpandX,
          pivY + shoulderLiftY,
          1,
          true
        );
        const shoulderBodyRot = bodyZRad * 0.54 * Math.min(1, 0.32 + 0.68 * torsoWeightFn(pivY));
        const [rx, ry] = rotate2D(x - pivX, y - pivY, 0, 0, shoulderBodyRot);
        x = deformedShoulderX + rx;
        y = deformedShoulderY + ry;
      } else if (role === 'neck_shadow') {
        [x, y] = transformNeckPoint(x + ax * 4.8 * scale, y - ay * 4.8 * scale);
      } else if (role === 'back_hair') {
        const [wx, wy] = evalBezier4x4(u, v, this.warpDx, this.warpDy);
        x += wx;
        y += wy;
        [x, y] = transformHeadPoint(x, y, -0.45, -0.32, 0.04);
      } else if (role === 'twin_tail_l' || role === 'twin_tail_r') {
        const isL = role === 'twin_tail_l';
        const pivX = gpu.meta.pivot.x * W + adjOx;
        const pivY = gpu.meta.pivot.y * H + adjOy;
        const s1 = isL ? phys.twinTailL1 : phys.twinTailR1;
        const s2 = isL ? phys.twinTailL2 : phys.twinTailR2;
        // Pin the ribbon tie knot (v < 0.13) strictly to the skull crown so big head turns/tilts NEVER open a gap!
        const rootPin = Math.pow(clamp((v - 0.12) / 0.88, 0, 1), 1.38);
        const midCurve = Math.sin(v * Math.PI * 0.85) * rootPin;
        const tipCurve = Math.pow(v, 1.75) * rootPin;
        const windFlutter =
          p.wind > 0.04
            ? Math.sin(phys.windPhase * 2.1 + v * 6.5 + (isL ? 0 : 1.1)) * 4.5 * scale * p.wind * tipCurve
            : 0;
        x += (s1 * 22 * midCurve + s2 * 44 * tipCurve) * scale + windFlutter + (isL ? 1 : -1) * breath * 4.8 * scale * tipCurve;
        y -= Math.abs(s2) * 8.5 * scale * tipCurve;
        [x, y] = rotate2D(x, y, pivX, pivY, s1 * 0.13 * rootPin);
        // Ribbon knot stays locked at exact skull-crown depth (+0.40, +0.36) matching front_hair crown,
        // then smoothly drapes behind shoulders (-0.36, -0.22) down the hanging tail!
        const tailNorm = clamp((v - 0.14) / 0.28, 0, 1);
        const tailBlend = tailNorm * tailNorm * (3 - 2 * tailNorm);
        const tailDepthX = 0.40 * (1 - tailBlend) + -0.36 * tailBlend;
        const tailDepthY = 0.36 * (1 - tailBlend) + -0.22 * tailBlend;
        [x, y] = transformHeadPoint(x, y, tailDepthX, tailDepthY, 0.048);
      } else if (role === 'ear_l' || role === 'ear_r') {
        const side = role === 'ear_l' ? 1 : -1;
        const pivX = gpu.meta.pivot.x * W;
        // Reverse parallax + near/far ear foreshortening!
        x = pivX + (x - pivX) * Math.max(0.58, 1 + ax * side * 0.24);
        [x, y] = transformHeadPoint(x, y, -0.32, -0.18, 0.04);
      } else if (role === 'head_base') {
        const [wx, wy] = evalBezier4x4(u, v, this.warpDx, this.warpDy);
        x += wx;
        y += wy;
        // Taper chin depth slightly so jawline stays locked over neck plug
        const depthTaper = 1 - Math.pow(Math.max(0, (v - 0.58) / 0.42), 1.5) * 0.65;
        [x, y] = transformHeadPoint(x, y, 0.42 * depthTaper, 0.36 * depthTaper, 0.055);
      } else if (role === 'nose') {
        // Highest positive foreground parallax for crisp 2.5D head turn
        [x, y] = transformHeadPoint(x, y, 0.88, 0.78, 0.04);
      } else if (role === 'eye_l_sclera' || role === 'eye_r_sclera') {
        const isL = role === 'eye_l_sclera';
        const openVal = isL ? eyeLOpen : eyeROpen;
        const smileVal = isL ? eyeLSmile : eyeRSmile;
        const cx = B.x + B.w * 0.5;
        // Anatomical eyelid close: upper lid sweeps down toward the STATIONARY lower lid (68% height)!
        const closeLineY = B.y + B.h * 0.68;
        const openScale = 0.04 + Math.max(0.02, openVal) * 0.96;
        y = closeLineY + (y - closeLineY) * openScale;
        if (smileVal > 0.01 && v > 0.5) {
          const arch = evalBezier1D(u, 0, 1, 1, 0);
          y -= smileVal * 4.5 * scale * arch * ((v - 0.5) / 0.5);
        }
        const side = isL ? 1 : -1;
        x = cx + (x - cx) * (1 - Math.max(0, -ax * side) * 0.11);
        [x, y] = transformHeadPoint(x, y, 0.72, 0.68, 0.05);
      } else if (role === 'eye_l_iris' || role === 'eye_r_iris') {
        const isL = role === 'eye_l_iris';
        const openVal = isL ? eyeLOpen : eyeROpen;
        const hasSclera = isL ? flags.hasScleraL : flags.hasScleraR;
        const cx = B.x + B.w * 0.5;
        const cy = B.y + B.h * 0.5;
        const gazeX = p.eyeBallX * Math.max(7, B.w * 0.19) + phys.eyeJellyX * 1.5 * scale;
        const gazeY = -p.eyeBallY * Math.max(5, B.h * 0.14) + phys.eyeJellyY * 1.2 * scale;
        const wideShrink = openVal > 1.02 ? 1 - (openVal - 1.02) * 0.18 : 1;
        const jellySX = 1 + phys.eyeJellyX * 0.04 - phys.eyeJellyY * 0.028;
        const jellySY = 1 - phys.eyeJellyX * 0.028 + phys.eyeJellyY * 0.045;
        x = cx + (x - cx) * wideShrink * jellySX + gazeX;
        y = cy + (y - cy) * wideShrink * jellySY + gazeY;
        // If no separate sclera mask exists (fallback mode), gently squash iris during blink
        if (!hasSclera) {
          const blinkCy = B.y + B.h * 0.56;
          y = blinkCy + (y - blinkCy) * (0.08 + 0.92 * Math.min(1, openVal));
        }
        const side = isL ? 1 : -1;
        x = cx + (x - cx) * (1 - Math.max(0, -ax * side) * 0.09);
        [x, y] = transformHeadPoint(x, y, 0.74, 0.69, 0.05);
      } else if (role === 'eye_l_highlight_main' || role === 'eye_r_highlight_main') {
        const isL = role === 'eye_l_highlight_main';
        const openVal = isL ? eyeLOpen : eyeROpen;
        const cx = B.x + B.w * 0.5;
        const cy = B.y + B.h * 0.5;
        const gx = p.eyeBallX * Math.max(7.5, B.w * 0.21) + phys.eyeJellyX * 4.2 * scale;
        const gy = -p.eyeBallY * Math.max(5.5, B.h * 0.15) + phys.eyeJellyY * 3.4 * scale;
        const pulse = 1 + Math.sin(nowSec * 4.2 + (isL ? 0.6 : 0)) * 0.03 * p.eyeSparkle;
        const sy = (0.68 + Math.min(1, openVal) * 0.32) * pulse;
        const sx = (1 + (1 - Math.min(1, openVal)) * 0.18) * pulse;
        x = cx + (x - cx) * sx + gx;
        y = cy + (y - cy) * sy + gy;
        const side = isL ? 1 : -1;
        x = cx + (x - cx) * (1 - Math.max(0, -ax * side) * 0.09);
        [x, y] = transformHeadPoint(x, y, 0.76, 0.7, 0.05);
      } else if (role === 'eye_l_highlight_sub' || role === 'eye_r_highlight_sub') {
        const isL = role === 'eye_l_highlight_sub';
        const cx = B.x + B.w * 0.5;
        x += p.eyeBallX * Math.max(6.5, B.w * 0.18) - phys.eyeJellyX * 2.1 * scale;
        y += -p.eyeBallY * Math.max(4.8, B.h * 0.13) + phys.eyeJellyY * 2.5 * scale;
        const side = isL ? 1 : -1;
        x = cx + (x - cx) * (1 - Math.max(0, -ax * side) * 0.09);
        [x, y] = transformHeadPoint(x, y, 0.75, 0.7, 0.05);
      } else if (role === 'eye_l_lashes_upper' || role === 'eye_r_lashes_upper') {
        const isL = role === 'eye_l_lashes_upper';
        const openVal = isL ? eyeLOpen : eyeROpen;
        const smileVal = isL ? eyeLSmile : eyeRSmile;
        const cx = B.x + B.w * 0.5;
        const eyeH = (isL ? lm.eyeL.h : lm.eyeR.h) * H;
        const closeT = Math.max(0, 1 - openVal);
        const wideT = Math.max(0, openVal - 1);
        // Upper lash arch sweeps cleanly down to meet the STATIONARY lower lash at 68% lower-lid line,
        // and lifts fully with wide-open surprised eyes so sclera never pokes above the upper lash!
        const arch = evalBezier1D(u, 0.48, 1.12, 1.12, 0.48);
        y += closeT * Math.max(12 * scale, eyeH * 0.58) * arch - wideT * Math.max(9.2 * scale, eyeH * 0.34) * arch;
        if (smileVal > 0.01) {
          const smileArch = evalBezier1D(u, 0.15, -0.45, -0.45, 0.15);
          y += smileVal * 3.0 * scale * smileArch;
        }
        const outerTip = Math.pow(isL ? u : 1 - u, 2.2);
        y += phys.lashWiggle * 2.8 * scale * outerTip;
        x += phys.lashWiggle * 1.0 * scale * outerTip * (isL ? 1 : -1);
        const side = isL ? 1 : -1;
        x = cx + (x - cx) * (1 - Math.max(0, -ax * side) * 0.1);
        [x, y] = transformHeadPoint(x, y, 0.73, 0.69, 0.05);
      } else if (role === 'eye_l_lashes_lower' || role === 'eye_r_lashes_lower') {
        const isL = role === 'eye_l_lashes_lower';
        const smileVal = isL ? eyeLSmile : eyeRSmile;
        const cx = B.x + B.w * 0.5;
        const arch = evalBezier1D(u, 0.1, 1.0, 1.0, 0.1);
        // Anatomically accurate: lower eyelashes stay 100% STATIONARY during normal blink
        // and ONLY curve gently upward when smiling (never moves down or up with upper lid)!
        y -= smileVal * 4.2 * scale * arch;
        const side = isL ? 1 : -1;
        x = cx + (x - cx) * (1 - Math.max(0, -ax * side) * 0.1);
        [x, y] = transformHeadPoint(x, y, 0.72, 0.68, 0.05);
      } else if (role === 'eye_l_crease' || role === 'eye_r_crease') {
        const isL = role === 'eye_l_crease';
        const openVal = isL ? eyeLOpen : eyeROpen;
        const smileVal = isL ? eyeLSmile : eyeRSmile;
        const cx = B.x + B.w * 0.5;
        const arch = evalBezier1D(u, 0.45, 1.05, 1.05, 0.45);
        y += Math.max(0, 1 - openVal) * 10.5 * scale * arch - Math.max(0, openVal - 1) * 8.5 * scale * arch - smileVal * 1.8 * scale * arch;
        const side = isL ? 1 : -1;
        x = cx + (x - cx) * (1 - Math.max(0, -ax * side) * 0.1);
        [x, y] = transformHeadPoint(x, y, 0.74, 0.7, 0.05);
      } else if (role === 'eye_l_closed' || role === 'eye_r_closed') {
        const isL = role === 'eye_l_closed';
        const smileVal = isL ? eyeLSmile : eyeRSmile;
        const cx = B.x + B.w * 0.5;
        const arch = evalBezier1D(u, 0.25, 1.08, 1.08, 0.25);
        // Align neutral closed lash right on the 68% stationary lower-lid meeting line, lifting into "^ ^" arc on smile!
        y += (1.38 - smileVal * 1.48) * 9.5 * scale * arch;
        const side = isL ? 1 : -1;
        x = cx + (x - cx) * (1 - Math.max(0, -ax * side) * 0.1);
        [x, y] = transformHeadPoint(x, y, 0.73, 0.69, 0.05);
      } else if (role === 'brow_l' || role === 'brow_r') {
        const isL = role === 'brow_l';
        const byVal = isL ? p.browLY : p.browRY;
        const baVal = isL ? p.browLAngle : p.browRAngle;
        const bfVal = isL ? p.browLForm : p.browRForm;
        const cx = B.x + B.w * 0.5;
        const cy = B.y + B.h * 0.5;
        const arch = evalBezier1D(u, -0.3, 1.0, 1.0, -0.3);
        y -= bfVal * 4.2 * scale * arch;
        const tiltRad = baVal * 0.24 * (isL ? -1 : 1);
        [x, y] = rotate2D(x, y, cx, cy, tiltRad);
        y -= byVal * 11 * scale;
        [x, y] = transformHeadPoint(x, y, 0.76, 0.74, 0.05);
      } else if (role === 'mouth_closed') {
        const cx = B.x + B.w * 0.5;
        const cy = B.y + B.h * 0.5;
        const cornerCurve = evalBezier1D(u, 1.0, -0.22, -0.22, 1.0);
        const sx = Math.max(0.55, 0.94 + mouthForm * 0.18 - mouthPucker * 0.30);
        x = cx + (x - cx) * sx + mouthShiftX;
        y = cy + (y - cy) * (1 + Math.min(0.08, mouthOpenY) * 1.2) - mouthForm * 4.8 * scale * cornerCurve;
        y -= mouthX * (u - 0.5) * 5.2 * scale;
        [x, y] = transformHeadPoint(x, y, 0.76, 0.7, 0.05);
      } else if (role === 'mouth_pout') {
        const cx = B.x + B.w * 0.5;
        const cy = B.y + B.h * 0.48;
        const sx = 0.72 + mouthFunnel * 0.32 - mouthPucker * 0.16;
        const sy = 0.34 + Math.pow(mouthOpenY, 0.82) * 0.60 + mouthFunnel * 0.14 - mouthPucker * 0.12;
        x = cx + (x - cx) * sx + mouthShiftX * 0.8;
        y = cy + (y - cy) * sy;
        [x, y] = transformHeadPoint(x, y, 0.77, 0.71, 0.05);
      } else if (role === 'mouth_cavity' || role === 'mouth_lip_open') {
        const cx = B.x + B.w * 0.5;
        // Anchor opening cleanly along the upper lip (B.y + B.h * 0.24, matching LangCore)
        // so upper lip stays rock-steady under the nose while lower jaw opens downward!
        const cy = B.y + B.h * 0.24;
        const cornerCurve = evalBezier1D(u, 1.0, -0.1, -0.1, 1.0) * (1 - v * 0.65);
        x = cx + (x - cx) * mouthScaleX + mouthShiftX;
        y = cy + (y - cy) * mouthScaleY - mouthForm * 4.4 * scale * cornerCurve;
        y -= mouthX * (u - 0.5) * 4.5 * scale;
        [x, y] = transformHeadPoint(x, y, 0.76, 0.7, 0.05);
      } else if (role === 'mouth_teeth') {
        const cx = B.x + B.w * 0.5;
        const cy = B.y + B.h * 0.22;
        x = cx + (x - cx) * Math.max(0.58, mouthScaleX * 0.94) + mouthShiftX * 0.85;
        y = cy + (y - cy) * (0.45 + mouthOpenY * 0.55) - mouthForm * 1.4 * scale;
        [x, y] = transformHeadPoint(x, y, 0.76, 0.7, 0.05);
      } else if (role === 'mouth_tongue') {
        const cx = B.x + B.w * 0.5;
        const cy = B.y + B.h * 0.28;
        x = cx + (x - cx) * Math.max(0.54, mouthScaleX * 0.94) + mouthShiftX * 0.8;
        y = cy + (y - cy) * (0.24 + mouthOpenY * 0.88) + mouthOpenY * 2.5 * scale;
        [x, y] = transformHeadPoint(x, y, 0.76, 0.7, 0.05);
      } else if (role === 'hair_side_l' || role === 'hair_side_r') {
        const isL = role === 'hair_side_l';
        const pivX = gpu.meta.pivot.x * W;
        const pivY = gpu.meta.pivot.y * H;
        const rootPin = Math.pow(clamp(v, 0, 1), 0.9);
        const midCurve = Math.sin(v * Math.PI * 0.85) * rootPin;
        const tipCurve = Math.pow(v, 1.75);
        const asym = isL ? 1.05 : 0.95;
        x += (phys.hairSide1 * 16 * midCurve + phys.hairSide2 * 32 * tipCurve) * scale * asym;
        y -= Math.abs(phys.hairSide2) * 6.2 * scale * tipCurve;
        [x, y] = rotate2D(x, y, pivX, pivY, phys.hairSide1 * 0.075 * rootPin);
        const depthT = clamp((v - 0.1) / 0.55, 0, 1);
        const sideDepthX = 0.44 + depthT * (0.34 + ax * (isL ? 1 : -1) * 0.12);
        const sideDepthY = 0.38 + depthT * 0.38;
        [x, y] = transformHeadPoint(x, y, sideDepthX, sideDepthY, 0.05);
      } else if (role === 'front_hair') {
        const bend = Math.pow(Math.max(0, (v - 0.2) / 0.8), 1.65);
        x += phys.hairFront * 16 * scale * bend;
        y -= Math.abs(phys.hairFront) * 3.0 * scale * bend;
        // Top crown hugs skull depth (+0.40, +0.36) so it NEVER separates from twin-tails or ears;
        // front bang tips smoothly project forward (+0.84, +0.78) for lush 2.5D parallax!
        const bangNorm = clamp((v - 0.22) / 0.55, 0, 1);
        const bangT = bangNorm * bangNorm * (3 - 2 * bangNorm);
        const fhDepthX = 0.40 + bangT * 0.44;
        const fhDepthY = 0.36 + bangT * 0.42;
        [x, y] = transformHeadPoint(x, y, fhDepthX, fhDepthY, 0.05);
      } else if (role === 'ahoge') {
        const pivX = gpu.meta.pivot.x * W;
        const pivY = gpu.meta.pivot.y * H;
        const tip = 1 - v;
        x += phys.ahoge * 14 * scale * tip * tip;
        [x, y] = rotate2D(x, y, pivX, pivY, phys.ahoge * 0.42 * tip);
        // Root at v=1 locks directly to skull crown (+0.40, +0.36)
        [x, y] = transformHeadPoint(x, y, 0.40 + tip * 0.16, 0.36 + tip * 0.24, 0.045);
      } else {
        // Generic accessory or imported custom PSD layer
        if (gpu.meta.physicsWeight > 0.05) {
          const tip = Math.pow(v, 1.5);
          x += phys.accessory * 22 * scale * tip * gpu.meta.physicsWeight;
        }
        if (gpu.meta.followHead >= 0.5) {
          [x, y] = transformHeadPoint(x, y, gpu.meta.depth, gpu.meta.depth * 0.85, 0.05);
        } else {
          [x, y] = transformBodyPoint(x, y, 1, true);
        }
      }

      // Global click bounce elastic hop + subtle vertical body float (idle breathing & webcam mocap Y)
      y = H * 0.95 + (y - H * 0.95) * bounceSquash + bounceY + subtleFloatY;

      out[i] = x;
      out[i + 1] = y;
    }

    return { opacity, cheekBlush, sparkleBoost, cheekL, cheekR };
  }

  public dispose(): void {
    this.disposed = true;
    for (const gpu of this.partCache.values()) {
      this.disposePart(gpu);
    }
    this.partCache.clear();
    this.gl.deleteProgram(this.program);
  }
}
