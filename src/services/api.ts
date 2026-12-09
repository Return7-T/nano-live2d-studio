import type { AvatarLandmarks, DecomposeProgressEvent, PartRole, RigPart } from '../types/rig';

export interface StoredApiConfig {
  apiKey: string;
  imageModel: string;
  visionModel: string;
}

const STORAGE_KEY = 'nano_live2d_studio_gemini_cfg_v1';

export const DEFAULT_API_CONFIG: StoredApiConfig = {
  apiKey: '',
  imageModel: 'gemini-nano-banana-3',
  visionModel: 'gemini-4-hydrogen',
};

export function loadApiConfig(): StoredApiConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_API_CONFIG };
    const parsed = JSON.parse(raw);
    return {
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
      imageModel: typeof parsed.imageModel === 'string' && parsed.imageModel.trim()
        ? parsed.imageModel.trim()
        : DEFAULT_API_CONFIG.imageModel,
      visionModel: typeof parsed.visionModel === 'string' && parsed.visionModel.trim()
        ? parsed.visionModel.trim()
        : DEFAULT_API_CONFIG.visionModel,
    };
  } catch {
    return { ...DEFAULT_API_CONFIG };
  }
}

export function saveApiConfig(cfg: StoredApiConfig): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
}

function buildHeaders(cfg: StoredApiConfig): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (cfg.apiKey.trim()) headers['x-gemini-api-key'] = cfg.apiKey.trim();
  if (cfg.imageModel.trim()) headers['x-image-model'] = cfg.imageModel.trim();
  if (cfg.visionModel.trim()) headers['x-vision-model'] = cfg.visionModel.trim();
  return headers;
}

export async function checkApiHealth(): Promise<{
  ok: boolean;
  hasServerKey: boolean;
  hasKey: boolean;
  imageModel: string;
  visionModel: string;
}> {
  const local = loadApiConfig();
  const res = await fetch('/api/health');
  const json = await res.json();
  return {
    ok: Boolean(json.ok),
    hasServerKey: Boolean(json.hasServerKey),
    hasKey: Boolean(local.apiKey.trim() || json.hasServerKey),
    imageModel: local.imageModel || json.imageModel || DEFAULT_API_CONFIG.imageModel,
    visionModel: local.visionModel || json.visionModel || DEFAULT_API_CONFIG.visionModel,
  };
}

export async function testConnectionApi(cfg: StoredApiConfig): Promise<{
  ok: boolean;
  latencyMs?: number;
  message?: string;
  error?: string;
}> {
  const res = await fetch('/api/test-connection', {
    method: 'POST',
    headers: buildHeaders(cfg),
    body: JSON.stringify(cfg),
  });
  return res.json();
}

export async function generateCharacterApi(params: {
  prompt: string;
  referenceImage?: string;
  aspectRatio?: '3:4' | '1:1' | '2:3';
  imageSize?: '1K' | '2K';
}): Promise<{ imageUrl: string; model: string }> {
  const cfg = loadApiConfig();
  const res = await fetch('/api/generate-character', {
    method: 'POST',
    headers: buildHeaders(cfg),
    body: JSON.stringify(params),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
  return json;
}

export async function decomposeCharacterStreamApi(
  params: {
    imageUrl: string;
    mode: 'precision-face' | 'fast-layered';
    imageSize: '1K' | '2K';
    removeBgFirst: boolean;
    width: number;
    height: number;
  },
  onEvent: (ev: DecomposeProgressEvent) => void,
  signal?: AbortSignal
): Promise<{ parts: RigPart[]; landmarks: AvatarLandmarks; cleanSourceUrl: string }> {
  const cfg = loadApiConfig();
  const res = await fetch('/api/decompose', {
    method: 'POST',
    headers: buildHeaders(cfg),
    body: JSON.stringify(params),
    signal,
  });

  if (!res.ok) {
    const errJson = await res.json().catch(() => ({}));
    throw new Error(errJson.error || `拆件请求失败 (HTTP ${res.status})`);
  }

  const reader = res.body?.getReader();
  if (!reader) throw new Error('浏览器不支持 SSE 流式读取');

  const decoder = new TextDecoder();
  let buffer = '';
  let finalResult: { parts: RigPart[]; landmarks: AvatarLandmarks; cleanSourceUrl: string } | null = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const chunks = buffer.split('\n\n');
    buffer = chunks.pop() || '';

    for (const chunk of chunks) {
      const line = chunk
        .split('\n')
        .find((l) => l.startsWith('data: '));
      if (!line) continue;
      const payload = JSON.parse(line.slice(6));
      if (payload.stage === 'error' || payload.error) {
        throw new Error(payload.error || 'Nano Banana 3 拆件异常中断');
      }
      if (payload.stage === 'complete') {
        finalResult = {
          parts: payload.parts,
          landmarks: payload.landmarks,
          cleanSourceUrl: payload.cleanSourceUrl,
        };
      } else {
        onEvent(payload as DecomposeProgressEvent);
      }
    }
  }

  if (!finalResult) {
    throw new Error('服务端未返回完整拆件结果');
  }
  return finalResult;
}

export async function regeneratePartApi(params: {
  sourceImageUrl: string;
  role: PartRole;
  landmarks: AvatarLandmarks;
  width: number;
  height: number;
  customInstruction?: string;
}): Promise<{ part: RigPart }> {
  const cfg = loadApiConfig();
  const res = await fetch('/api/regenerate-part', {
    method: 'POST',
    headers: buildHeaders(cfg),
    body: JSON.stringify(params),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
  return json;
}
