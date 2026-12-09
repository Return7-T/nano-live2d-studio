import JSZip from 'jszip';
import { readPsd, writePsd, type Layer, type Psd } from 'ag-psd';
import type { AvatarModel, PartGroup, PartRole, RigPart } from '../types/rig';

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

async function urlToBlob(url: string): Promise<Blob> {
  const res = await fetch(url);
  return res.blob();
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Unable to load image: ${src}`));
    img.src = src;
  });
}

function safeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 48) || 'avatar';
}

/**
 * Export complete runtime `.zip` asset bundle (`rig.model.json` + `source.png` + tightly cropped `parts/*.png`).
 */
export async function exportRigBundleZip(model: AvatarModel): Promise<void> {
  const zip = new JSZip();
  const partsFolder = zip.folder('parts')!;

  const manifestParts = [];
  const sorted = [...model.parts].sort((a, b) => a.zIndex - b.zIndex);

  for (const part of sorted) {
    const filename = `${String(part.zIndex).padStart(2, '0')}_${part.id}.png`;
    const blob = await urlToBlob(part.imageUrl);
    partsFolder.file(filename, blob);
    manifestParts.push({
      ...part,
      imageUrl: `parts/${filename}`,
    });
  }

  try {
    const srcBlob = await urlToBlob(model.sourceImageUrl);
    zip.file('source.png', srcBlob);
  } catch {
    // optional source preview
  }

  const manifest = {
    schema: 'nanolive2d/v1',
    id: model.id,
    name: model.name,
    version: model.version,
    width: model.width,
    height: model.height,
    createdWith: model.createdWith,
    createdAt: model.createdAt,
    modelNote: model.modelNote,
    landmarks: model.landmarks,
    parts: manifestParts,
  };
  zip.file('rig.model.json', JSON.stringify(manifest, null, 2));

  const outBlob = await zip.generateAsync({ type: 'blob' });
  triggerDownload(outBlob, `${safeFileName(model.name)}_nanolive2d.zip`);
}

/**
 * Export standard layered `.psd` file via `ag-psd` ready for Photoshop,
 * Live2D Cubism Editor, or Inochi Creator!
 */
export async function exportLayeredPsd(model: AvatarModel): Promise<void> {
  const W = model.width || 864;
  const H = model.height || 1152;
  const sorted = [...model.parts].sort((a, b) => a.zIndex - b.zIndex);

  const children: Layer[] = [];
  for (const part of sorted) {
    const img = await loadImage(part.imageUrl);
    const left = Math.round(part.bounds.x);
    const top = Math.round(part.bounds.y);
    const w = Math.max(1, Math.round(part.bounds.w || img.naturalWidth));
    const h = Math.max(1, Math.round(part.bounds.h || img.naturalHeight));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, 0, 0, w, h);

    children.push({
      name: `${part.id} | ${part.name}`,
      left,
      top,
      right: left + w,
      bottom: top + h,
      opacity: part.opacity,
      hidden: !part.visible,
      clipping: Boolean(part.clipBy),
      canvas,
    });
  }

  const psd: Psd = {
    width: W,
    height: H,
    channels: 4,
    bitsPerChannel: 8,
    children,
  };

  const buffer = writePsd(psd);
  const blob = new Blob([buffer], { type: 'application/octet-stream' });
  triggerDownload(blob, `${safeFileName(model.name)}_live2d.psd`);
}

function inferRoleFromLayerName(name: string): { role: PartRole; group: PartGroup; zIndex: number; depth: number } {
  const n = name.toLowerCase();
  if (n.includes('back_hair') || n.includes('后发') || n.includes('後ろ髪'))
    return { role: 'back_hair', group: 'hair', zIndex: 10, depth: -0.55 };
  if (n.includes('twin_tail_r') || n.includes('右双马尾'))
    return { role: 'twin_tail_r', group: 'hair', zIndex: 14, depth: -0.42 };
  if (n.includes('twin_tail_l') || n.includes('左双马尾'))
    return { role: 'twin_tail_l', group: 'hair', zIndex: 15, depth: -0.42 };
  if (n.includes('neck_shadow') || n.includes('颈影'))
    return { role: 'neck_shadow', group: 'body', zIndex: 22, depth: -0.06 };
  if (n.includes('body') || n.includes('身体') || n.includes('服') || n.includes('衣'))
    return { role: 'body', group: 'body', zIndex: 20, depth: -0.1 };
  if (n.includes('ear_r') || n.includes('右耳'))
    return { role: 'ear_r', group: 'head', zIndex: 28, depth: -0.32 };
  if (n.includes('ear_l') || n.includes('左耳'))
    return { role: 'ear_l', group: 'head', zIndex: 29, depth: -0.32 };
  if (n.includes('head_base') || n.includes('face_base') || n.includes('脸') || n.includes('顔'))
    return { role: 'head_base', group: 'head', zIndex: 35, depth: 0.05 };
  if (n.includes('nose') || n.includes('鼻'))
    return { role: 'nose', group: 'face', zIndex: 38, depth: 0.88 };
  if (n.includes('eye_r_sclera') || (n.includes('右眼') && n.includes('白')))
    return { role: 'eye_r_sclera', group: 'face', zIndex: 42, depth: 0.72 };
  if (n.includes('eye_l_sclera') || (n.includes('左眼') && n.includes('白')))
    return { role: 'eye_l_sclera', group: 'face', zIndex: 43, depth: 0.72 };
  if (n.includes('eye_r_iris') || n.includes('右眼虹膜') || n.includes('右瞳'))
    return { role: 'eye_r_iris', group: 'face', zIndex: 44, depth: 0.74 };
  if (n.includes('eye_l_iris') || n.includes('左眼虹膜') || n.includes('左瞳'))
    return { role: 'eye_l_iris', group: 'face', zIndex: 45, depth: 0.74 };
  if (n.includes('eye_r_highlight_main'))
    return { role: 'eye_r_highlight_main', group: 'face', zIndex: 48, depth: 0.76 };
  if (n.includes('eye_l_highlight_main'))
    return { role: 'eye_l_highlight_main', group: 'face', zIndex: 49, depth: 0.76 };
  if (n.includes('eye_r_lashes') || (n.includes('右眼') && n.includes('睫')))
    return { role: 'eye_r_lashes_upper', group: 'face', zIndex: 52, depth: 0.75 };
  if (n.includes('eye_l_lashes') || (n.includes('左眼') && n.includes('睫')))
    return { role: 'eye_l_lashes_upper', group: 'face', zIndex: 53, depth: 0.75 };
  if (n.includes('eye_r_closed') || (n.includes('右') && n.includes('闭眼')))
    return { role: 'eye_r_closed', group: 'face', zIndex: 56, depth: 0.74 };
  if (n.includes('eye_l_closed') || (n.includes('左') && n.includes('闭眼')))
    return { role: 'eye_l_closed', group: 'face', zIndex: 57, depth: 0.74 };
  if (n.includes('mouth_cavity') || n.includes('口腔'))
    return { role: 'mouth_cavity', group: 'face', zIndex: 60, depth: 0.76 };
  if (n.includes('mouth_tongue') || n.includes('舌'))
    return { role: 'mouth_tongue', group: 'face', zIndex: 61, depth: 0.76 };
  if (n.includes('mouth_teeth') || n.includes('牙'))
    return { role: 'mouth_teeth', group: 'face', zIndex: 62, depth: 0.76 };
  if (n.includes('mouth_pout') || n.includes('嘟嘴'))
    return { role: 'mouth_pout', group: 'face', zIndex: 64, depth: 0.77 };
  if (n.includes('mouth_closed') || n.includes('闭口') || n.includes('嘴'))
    return { role: 'mouth_closed', group: 'face', zIndex: 65, depth: 0.76 };
  if (n.includes('brow_r') || n.includes('右眉'))
    return { role: 'brow_r', group: 'face', zIndex: 68, depth: 0.76 };
  if (n.includes('brow_l') || n.includes('左眉'))
    return { role: 'brow_l', group: 'face', zIndex: 69, depth: 0.76 };
  if (n.includes('hair_side_r') || n.includes('右侧发'))
    return { role: 'hair_side_r', group: 'hair', zIndex: 72, depth: 0.8 };
  if (n.includes('hair_side_l') || n.includes('左侧发'))
    return { role: 'hair_side_l', group: 'hair', zIndex: 73, depth: 0.8 };
  if (n.includes('front_hair') || n.includes('bangs') || n.includes('刘海') || n.includes('前髪'))
    return { role: 'front_hair', group: 'hair', zIndex: 76, depth: 0.88 };
  if (n.includes('ahoge') || n.includes('呆毛'))
    return { role: 'ahoge', group: 'hair', zIndex: 78, depth: 0.9 };
  return { role: 'custom', group: 'accessory', zIndex: 80, depth: 0.5 };
}

/**
 * Import either a `.zip` runtime bundle (`nanolive2d/v1` or `komarig/v1`)
 * OR a standard layered `.psd` file (auto-binding layer names to Live2D roles!).
 */
export async function importAvatarFile(file: File): Promise<AvatarModel> {
  const lower = file.name.toLowerCase();

  if (lower.endsWith('.psd')) {
    const ab = await file.arrayBuffer();
    const psd = readPsd(ab);
    const W = psd.width || 864;
    const H = psd.height || 1152;
    const flatLayers: Layer[] = [];

    const walk = (layers?: Layer[]) => {
      if (!layers) return;
      for (const l of layers) {
        if (l.children && l.children.length > 0) walk(l.children);
        else if (l.canvas) flatLayers.push(l);
      }
    };
    walk(psd.children);

    const parts: RigPart[] = [];
    const compositeCanvas = document.createElement('canvas');
    compositeCanvas.width = W;
    compositeCanvas.height = H;
    const compCtx = compositeCanvas.getContext('2d')!;

    flatLayers.forEach((layer, idx) => {
      if (!layer.canvas) return;
      const left = layer.left ?? 0;
      const top = layer.top ?? 0;
      const w = layer.canvas.width;
      const h = layer.canvas.height;
      if (!layer.hidden) {
        compCtx.globalAlpha = layer.opacity ?? 1;
        compCtx.drawImage(layer.canvas, left, top);
        compCtx.globalAlpha = 1;
      }

      const cleanName = (layer.name || `layer_${idx}`).trim();
      const guessed = inferRoleFromLayerName(cleanName);
      const id = cleanName.includes('|')
        ? cleanName.split('|')[0].trim()
        : `psd_${idx}_${guessed.role}`;

      parts.push({
        id,
        name: cleanName.includes('|') ? cleanName.split('|')[1].trim() : cleanName,
        role: guessed.role,
        group: guessed.group,
        imageUrl: layer.canvas.toDataURL('image/png'),
        zIndex: idx,
        visible: !layer.hidden,
        opacity: layer.opacity ?? 1,
        depth: guessed.depth,
        pivot: { x: (left + w * 0.5) / W, y: (top + h * 0.5) / H },
        bounds: { x: left, y: top, w, h },
        meshCols: guessed.group === 'face' ? 8 : 14,
        meshRows: guessed.group === 'face' ? 6 : 14,
        physicsWeight: guessed.group === 'hair' ? 0.75 : 0,
        followHead: guessed.group === 'body' ? 0.08 : 1,
        clipBy:
          guessed.role === 'eye_l_iris' || guessed.role === 'eye_l_highlight_main'
            ? 'eye_l_sclera'
            : guessed.role === 'eye_r_iris' || guessed.role === 'eye_r_highlight_main'
            ? 'eye_r_sclera'
            : guessed.role === 'mouth_teeth' || guessed.role === 'mouth_tongue'
            ? 'mouth_cavity'
            : undefined,
        fullCanvas: false,
        source: 'psd-import',
      });
    });

    return {
      id: `psd-${Date.now()}`,
      name: file.name.replace(/\.psd$/i, ''),
      version: '1.0.0-psd',
      sourceImageUrl: compositeCanvas.toDataURL('image/png'),
      width: W,
      height: H,
      parts,
      landmarks: {
        headPivot: { x: 0.5, y: 0.48 },
        neckPivot: { x: 0.5, y: 0.55 },
        headCenter: { x: 0.5, y: 0.34 },
        faceRadius: { rx: 0.16, ry: 0.18 },
        eyeR: { x: 0.42, y: 0.345, w: 0.085, h: 0.055 },
        eyeL: { x: 0.58, y: 0.345, w: 0.085, h: 0.055 },
        nose: { x: 0.5, y: 0.388 },
        mouth: { x: 0.5, y: 0.435, w: 0.06, h: 0.03 },
        browR: { x: 0.42, y: 0.295, w: 0.08 },
        browL: { x: 0.58, y: 0.295, w: 0.08 },
        earR: { x: 0.345, y: 0.365 },
        earL: { x: 0.655, y: 0.365 },
        cheekR: { x: 0.39, y: 0.395 },
        cheekL: { x: 0.61, y: 0.395 },
        bustCenter: { x: 0.5, y: 0.72, w: 0.32, h: 0.22 },
        hairRootR: { x: 0.28, y: 0.18 },
        hairRootL: { x: 0.72, y: 0.18 },
        bangsRoot: { x: 0.5, y: 0.14 },
      },
      createdWith: 'psd-import',
      createdAt: Date.now(),
      modelNote: `从分层 PSD 自动导入并绑定（共 ${parts.length} 层）`,
    };
  }

  // .zip bundle import
  const zip = await JSZip.loadAsync(file);
  const manifestFile = zip.file('rig.model.json') || zip.file('rig.json');
  if (!manifestFile) {
    throw new Error('压缩包内未找到 rig.model.json，请确认是否为有效的 Live2D 资产包。');
  }
  const manifest = JSON.parse(await manifestFile.async('string'));

  let sourceImageUrl = '';
  const srcEntry = zip.file('source.png');
  if (srcEntry) {
    const b64 = await srcEntry.async('base64');
    sourceImageUrl = `data:image/png;base64,${b64}`;
  }

  const parts: RigPart[] = [];
  for (const p of manifest.parts || []) {
    const pathInZip = String(p.imageUrl || p.src || '').replace(/^\.\//, '');
    const entry = zip.file(pathInZip);
    if (!entry) continue;
    const b64 = await entry.async('base64');
    parts.push({
      ...p,
      imageUrl: `data:image/png;base64,${b64}`,
    });
  }

  return {
    id: manifest.id || `zip-${Date.now()}`,
    name: manifest.name || file.name.replace(/\.zip$/i, ''),
    version: manifest.version || '1.0.0',
    sourceImageUrl: sourceImageUrl || parts[0]?.imageUrl || '',
    width: manifest.width || 864,
    height: manifest.height || 1152,
    parts,
    landmarks: manifest.landmarks,
    createdWith: manifest.createdWith || 'nano-banana-3',
    createdAt: manifest.createdAt || Date.now(),
    modelNote: manifest.modelNote,
  };
}
