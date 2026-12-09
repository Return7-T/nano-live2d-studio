import {
  DEFAULT_IMAGE_MODEL,
  DEFAULT_VISION_MODEL,
  decomposeCharacterPipeline,
  formatGeminiError,
  generateCharacterWithNB3,
  inferAspectRatio,
  isolateCharacterBackground,
  regenerateSinglePart,
  resolveModels,
  testGeminiConnection,
  type DecomposeMode,
  type GeminiConfig,
} from '../server/nanoBanana';

interface Env {
  ASSETS: { fetch: (request: Request) => Promise<Response> };
  GEMINI_API_KEY?: string;
  IMAGE_MODEL?: string;
  VISION_MODEL?: string;
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, x-gemini-api-key, x-image-model, x-vision-model',
};

function jsonResp(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS },
  });
}

function resolveCfg(req: Request, body: any, env: Env): GeminiConfig {
  const headerKey = req.headers.get('x-gemini-api-key') || '';
  return {
    apiKey: (body?.apiKey || headerKey || env.GEMINI_API_KEY || '').trim(),
    imageModel: (body?.imageModel || req.headers.get('x-image-model') || env.IMAGE_MODEL || '').trim(),
    visionModel: (body?.visionModel || req.headers.get('x-vision-model') || env.VISION_MODEL || '').trim(),
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) {
      return env.ASSETS.fetch(request);
    }

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (url.pathname === '/api/health' && request.method === 'GET') {
      return jsonResp({
        ok: true,
        provider: 'google-gemini-v1beta',
        cloud: true,
        hasServerKey: Boolean(env.GEMINI_API_KEY?.trim()),
        imageModel: env.IMAGE_MODEL?.trim() || DEFAULT_IMAGE_MODEL,
        visionModel: env.VISION_MODEL?.trim() || DEFAULT_VISION_MODEL,
      });
    }

    if (url.pathname === '/api/desktop/status' && request.method === 'GET') {
      return jsonResp({ running: false, cloud: true, overlayClients: 0 });
    }

    if (url.pathname === '/api/desktop/launch' && request.method === 'POST') {
      return jsonResp(
        {
          ok: false,
          error: '在线版不支持直接拉起本地桌宠，请下载开源仓库运行 npm run desktop，或直接使用下方「网页画中画 / OBS 透明源」。',
        },
        400
      );
    }

    if (url.pathname === '/api/desktop/close' && request.method === 'POST') {
      return jsonResp({ ok: true, running: false });
    }

    if (url.pathname === '/api/sync/push' && request.method === 'POST') {
      return jsonResp({ ok: true, clients: 0, cloud: true });
    }

    if (request.method !== 'POST') {
      return jsonResp({ error: 'Method not allowed' }, 405);
    }

    const body: any = await request.json().catch(() => ({}));
    const cfg = resolveCfg(request, body, env);

    if (!cfg.apiKey) {
      return jsonResp({ error: '请先配置 Google Gemini API Key (gemini-nano-banana-3)' }, 400);
    }

    try {
      if (url.pathname === '/api/test-connection') {
        return jsonResp(await testGeminiConnection(cfg));
      }

      if (url.pathname === '/api/generate-character') {
        const res = await generateCharacterWithNB3(cfg, {
          prompt: body.prompt,
          referenceImage: body.referenceImage,
          aspectRatio: body.aspectRatio,
          imageSize: body.imageSize,
        });
        return jsonResp(res);
      }

      if (url.pathname === '/api/regenerate-part') {
        const part = await regenerateSinglePart(cfg, body.sourceImageUrl, body.role, body.landmarks, {
          width: body.width,
          height: body.height,
          imageSize: body.imageSize,
          customInstruction: body.customInstruction,
        });
        return jsonResp({ part });
      }

      if (url.pathname === '/api/decompose') {
        const encoder = new TextEncoder();
        const stream = new ReadableStream({
          async start(controller) {
            const send = (payload: Record<string, unknown>) => {
              controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
            };
            try {
              let workingImage = body.imageUrl;
              const aspectRatio = inferAspectRatio(body.width, body.height);
              const { imageModel } = resolveModels(cfg);
              if (body.removeBgFirst) {
                send({
                  step: 0,
                  totalSteps: body.mode === 'fast-layered' ? 10 : 22,
                  stage: 'isolate',
                  message: `正在调用 ${imageModel} 进行原生透明 Alpha 抠图...`,
                });
                workingImage = await isolateCharacterBackground(cfg, body.imageUrl, aspectRatio, body.imageSize || '1K');
              }
              const result = await decomposeCharacterPipeline(
                cfg,
                workingImage,
                {
                  mode: (body.mode as DecomposeMode) || 'precision-face',
                  imageSize: body.imageSize || '1K',
                  aspectRatio,
                  width: Number(body.width) || 864,
                  height: Number(body.height) || 1152,
                },
                (ev) => send(ev)
              );
              send({
                stage: 'complete',
                done: true,
                parts: result.parts,
                landmarks: result.landmarks,
                cleanSourceUrl: result.cleanSourceUrl,
              });
            } catch (err) {
              send({ stage: 'error', error: formatGeminiError(err), done: true });
            } finally {
              controller.close();
            }
          },
        });

        return new Response(stream, {
          headers: {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            ...CORS_HEADERS,
          },
        });
      }

      return jsonResp({ error: 'Unknown API route' }, 404);
    } catch (err) {
      return jsonResp({ error: formatGeminiError(err) }, 500);
    }
  },
};
