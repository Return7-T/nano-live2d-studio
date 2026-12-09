import React from 'react';
import {
  Camera,
  CameraSlash,
  Crosshair,
  Eye,
  EyeSlash,
  FlipHorizontal,
  Microphone,
  MicrophoneSlash,
  SpinnerGap,
  VideoCamera,
  X,
} from '@phosphor-icons/react';
import type { MocapSettings, MocapTelemetry } from '../types/rig';

interface MocapPodProps {
  open: boolean;
  darkUi: boolean;
  mocapSettings: MocapSettings;
  telemetry: MocapTelemetry;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  overlayCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  onClose: () => void;
  onToggleWebcam: () => void;
  onToggleAudio: () => void;
  onCalibrateNeutral: () => void;
  onUpdateMocapSettings: (patch: Partial<MocapSettings>) => void;
}

/**
 * Floating Picture-in-Picture Mocap Studio Pod anchored cleanly above the bottom dock.
 * Keeps the <video> node mounted even when collapsed so an active webcam stream never drops.
 */
export const MocapPod: React.FC<MocapPodProps> = ({
  open,
  darkUi,
  mocapSettings,
  telemetry,
  videoRef,
  overlayCanvasRef,
  onClose,
  onToggleWebcam,
  onToggleAudio,
  onCalibrateNeutral,
  onUpdateMocapSettings,
}) => {
  const panelCls = darkUi ? 'studio-panel-dark text-zinc-100' : 'studio-panel-light text-zinc-900';
  const subCls = darkUi ? 'text-zinc-400' : 'text-zinc-500';
  const chipIdle = darkUi
    ? 'bg-white/[0.06] border-white/10 text-zinc-200 hover:bg-white/12'
    : 'bg-zinc-900/[0.04] border-zinc-900/10 text-zinc-700 hover:bg-zinc-900/8';
  const chipActive = 'bg-orange-600 border-orange-600 text-white';

  return (
    <div
      className={`fixed bottom-[106px] left-4 z-30 w-[288px] rounded-2xl border p-3.5 transition-all duration-200 ${panelCls} ${
        open
          ? 'opacity-100 translate-y-0 pointer-events-auto'
          : 'opacity-0 translate-y-3 pointer-events-none'
      }`}
    >
      <div className="flex items-center justify-between mb-2.5">
        <div className="flex items-center gap-1.5 text-xs font-semibold">
          <VideoCamera className="w-4 h-4 text-orange-600" weight="fill" />
          <span>本地 52-ARKit 实时面捕</span>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`font-mono-num text-[10px] font-semibold ${
              telemetry.active
                ? telemetry.faceDetected
                  ? 'text-emerald-500'
                  : 'text-orange-500'
                : subCls
            }`}
          >
            {telemetry.loading
              ? '载入中'
              : telemetry.active
              ? telemetry.faceDetected
                ? `${telemetry.fps} FPS`
                : '寻找人脸'
              : '待机'}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="收起面捕窗口"
            className={`p-1 rounded-lg cursor-pointer ${
              darkUi ? 'text-zinc-400 hover:bg-white/10' : 'text-zinc-500 hover:bg-zinc-900/8'
            }`}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Video & Landmark Point Cloud */}
      <div className="relative w-full aspect-[4/3] rounded-xl overflow-hidden bg-zinc-950 border border-white/10">
        <video
          ref={videoRef}
          playsInline
          muted
          className={`w-full h-full object-cover ${mocapSettings.mirror ? '-scale-x-100' : ''} ${
            mocapSettings.privacyMode || !telemetry.active ? 'opacity-0' : 'opacity-100'
          }`}
        />
        <canvas
          ref={overlayCanvasRef}
          className={`absolute inset-0 w-full h-full pointer-events-none ${
            telemetry.active ? 'opacity-100' : 'opacity-0'
          }`}
        />
        {!telemetry.active && (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-zinc-400 text-[11px] gap-1.5 px-4 text-center">
            <CameraSlash className="w-6 h-6 opacity-60" />
            <span>100% 浏览器本地推理，视频永不上传</span>
          </div>
        )}
      </div>

      {telemetry.error && (
        <div className="mt-2 rounded-lg border border-orange-500/35 bg-orange-500/12 px-2.5 py-1.5 text-[11px] text-orange-600 dark:text-orange-300">
          {telemetry.error}
        </div>
      )}

      {/* Primary Webcam CTA */}
      <button
        type="button"
        onClick={onToggleWebcam}
        disabled={telemetry.loading}
        className={`mt-2.5 w-full inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold transition active:scale-[0.98] cursor-pointer whitespace-nowrap ${
          telemetry.active
            ? 'bg-zinc-800 hover:bg-zinc-700 text-white'
            : 'bg-orange-600 hover:bg-orange-700 text-white shadow-xs'
        }`}
      >
        {telemetry.loading ? (
          <>
            <SpinnerGap className="w-3.5 h-3.5 animate-spin" />
            正在加载 MediaPipe...
          </>
        ) : telemetry.active ? (
          <>
            <CameraSlash className="w-3.5 h-3.5" />
            停止面捕
          </>
        ) : (
          <>
            <Camera className="w-3.5 h-3.5" weight="fill" />
            开启摄像头面捕
          </>
        )}
      </button>

      {/* Quick Toggle Strip */}
      <div className="mt-2 grid grid-cols-4 gap-1.5">
        <button
          type="button"
          onClick={() => onUpdateMocapSettings({ privacyMode: !mocapSettings.privacyMode })}
          className={`flex flex-col items-center justify-center gap-0.5 rounded-lg border py-1.5 text-[10px] font-medium transition cursor-pointer ${
            mocapSettings.privacyMode ? chipActive : chipIdle
          }`}
        >
          {mocapSettings.privacyMode ? <EyeSlash className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          隐私
        </button>
        <button
          type="button"
          onClick={onCalibrateNeutral}
          className={`flex flex-col items-center justify-center gap-0.5 rounded-lg border py-1.5 text-[10px] font-medium transition cursor-pointer ${chipIdle}`}
        >
          <Crosshair className="w-3.5 h-3.5" />
          校准
        </button>
        <button
          type="button"
          onClick={() => onUpdateMocapSettings({ mirror: !mocapSettings.mirror })}
          className={`flex flex-col items-center justify-center gap-0.5 rounded-lg border py-1.5 text-[10px] font-medium transition cursor-pointer ${
            mocapSettings.mirror ? chipActive : chipIdle
          }`}
        >
          <FlipHorizontal className="w-3.5 h-3.5" />
          镜像
        </button>
        <button
          type="button"
          onClick={onToggleAudio}
          className={`flex flex-col items-center justify-center gap-0.5 rounded-lg border py-1.5 text-[10px] font-medium transition cursor-pointer ${
            mocapSettings.audioLipSync ? chipActive : chipIdle
          }`}
        >
          {mocapSettings.audioLipSync ? <Microphone className="w-3.5 h-3.5" /> : <MicrophoneSlash className="w-3.5 h-3.5" />}
          音捕
        </button>
      </div>

      {/* One-Euro Smoothing & Gains */}
      <div className="mt-3 pt-2.5 border-t border-zinc-500/15 space-y-2 text-[10.5px]">
        <div className="flex items-center justify-between">
          <span className={`font-semibold ${subCls}`}>One-Euro 滤波与增益</span>
          <button
            type="button"
            onClick={() => onUpdateMocapSettings({ showLandmarks: !mocapSettings.showLandmarks })}
            className={`px-1.5 py-0.5 rounded text-[10px] font-medium cursor-pointer ${
              mocapSettings.showLandmarks ? 'bg-orange-600/15 text-orange-600 dark:text-orange-400' : subCls
            }`}
          >
            点云 {mocapSettings.showLandmarks ? '开' : '关'}
          </button>
        </div>

        {[
          { k: 'smoothing' as const, label: '平滑度', min: 0.05, max: 0.9, step: 0.05 },
          { k: 'headGain' as const, label: '头部增益', min: 0.5, max: 2.0, step: 0.05 },
          { k: 'expressionGain' as const, label: '表情增益', min: 0.5, max: 2.0, step: 0.05 },
        ].map((item) => (
          <div key={item.k}>
            <div className="flex justify-between mb-0.5">
              <span className={subCls}>{item.label}</span>
              <span className="font-mono-num">{mocapSettings[item.k].toFixed(2)}</span>
            </div>
            <input
              type="range"
              min={item.min}
              max={item.max}
              step={item.step}
              value={mocapSettings[item.k]}
              onChange={(e) => onUpdateMocapSettings({ [item.k]: parseFloat(e.target.value) })}
              className="studio-slider w-full"
            />
          </div>
        ))}
      </div>
    </div>
  );
};
