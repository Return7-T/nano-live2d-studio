import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowCounterClockwise,
  ArrowDown,
  ArrowUp,
  CaretDown,
  CaretRight,
  Eye,
  EyeSlash,
  SlidersHorizontal,
  Sparkle,
  Stack,
  Wind,
} from '@phosphor-icons/react';
import type {
  AvatarModel,
  PartGroup,
  PhysicsOutputs,
  RigParams,
  RigPart,
  ViewerSettings,
} from '../types/rig';
import { DEFAULT_RIG_PARAMS } from '../engine/presets';
import { getPartDisplayName, useI18n } from '../i18n';

interface RightInspectorProps {
  darkUi: boolean;
  model: AvatarModel;
  params: RigParams;
  liveFrameRef: React.MutableRefObject<((params: RigParams, phys: PhysicsOutputs) => void) | null>;
  settings: ViewerSettings;
  highlightedPartId: string | null;
  hasApiKey: boolean;
  onParamChange: <K extends keyof RigParams>(key: K, value: RigParams[K]) => void;
  onResetParams: () => void;
  onToggleSetting: (
    key: 'autoBlink' | 'autoBreath' | 'physicsEnabled' | 'bangsShadow' | 'eyeThroughBangs'
  ) => void;
  onTogglePartVisible: (partId: string) => void;
  onChangePartOpacity: (partId: string, opacity: number) => void;
  onMovePartZ: (partId: string, dir: 'up' | 'down') => void;
  onHighlightPart: (partId: string | null) => void;
  onRegeneratePart: (part: RigPart) => void;
}

type InspectorTab = 'params' | 'layers' | 'physics';

interface ParamTrackDef {
  key: keyof RigParams;
  label: string;
  labelEn: string;
  min: number;
  max: number;
  step: number;
  unit?: string;
}

interface PhysMeterDef {
  key: keyof PhysicsOutputs;
  label: string;
  labelEn: string;
  min: number;
  max: number;
}

const PARAM_GROUPS: Array<{ id: string; title: string; titleEn: string; items: ParamTrackDef[] }> = [
  {
    id: 'head',
    title: '头部 3D 姿态',
    titleEn: 'Head 3D Pose',
    items: [
      { key: 'angleX', label: '左右转 (Yaw)', labelEn: 'Yaw (X)', min: -30, max: 30, step: 0.5, unit: '°' },
      { key: 'angleY', label: '上下抬 (Pitch)', labelEn: 'Pitch (Y)', min: -30, max: 30, step: 0.5, unit: '°' },
      { key: 'angleZ', label: '歪头倾角 (Roll)', labelEn: 'Roll (Z)', min: -30, max: 30, step: 0.5, unit: '°' },
    ],
  },
  {
    id: 'eyes',
    title: '眼部与视线',
    titleEn: 'Eyes & Gaze',
    items: [
      { key: 'eyeLOpen', label: '左眼开合', labelEn: 'Left Eye Open', min: 0, max: 1.25, step: 0.01 },
      { key: 'eyeROpen', label: '右眼开合', labelEn: 'Right Eye Open', min: 0, max: 1.25, step: 0.01 },
      { key: 'eyeBallX', label: '视线水平 X', labelEn: 'Gaze X', min: -1, max: 1, step: 0.02 },
      { key: 'eyeBallY', label: '视线垂直 Y', labelEn: 'Gaze Y', min: -1, max: 1, step: 0.02 },
      { key: 'eyeLSmile', label: '左眼笑弧', labelEn: 'Left Eye Smile', min: 0, max: 1, step: 0.01 },
      { key: 'eyeRSmile', label: '右眼笑弧', labelEn: 'Right Eye Smile', min: 0, max: 1, step: 0.01 },
    ],
  },
  {
    id: 'face',
    title: '眉眼微表情与双颊',
    titleEn: 'Brows, Mouth & Cheeks',
    items: [
      { key: 'browLY', label: '左眉高度', labelEn: 'Left Brow Y', min: -1, max: 1, step: 0.02 },
      { key: 'browRY', label: '右眉高度', labelEn: 'Right Brow Y', min: -1, max: 1, step: 0.02 },
      { key: 'mouthOpenY', label: '张口幅度', labelEn: 'Mouth Open', min: 0, max: 1, step: 0.01 },
      { key: 'mouthForm', label: '嘴角微笑', labelEn: 'Mouth Smile', min: -1, max: 1, step: 0.02 },
      { key: 'cheekPuff', label: '鼓腮变形', labelEn: 'Cheek Puff', min: 0, max: 1, step: 0.02 },
      { key: 'cheekBlush', label: '脸颊红晕', labelEn: 'Cheek Blush', min: 0, max: 1, step: 0.02 },
    ],
  },
  {
    id: 'body',
    title: '身体与胸廓呼吸',
    titleEn: 'Body, Arms & Breathing',
    items: [
      { key: 'bodyAngleX', label: '身体左右摆', labelEn: 'Body Yaw X', min: -15, max: 15, step: 0.5, unit: '°' },
      { key: 'bodyAngleY', label: '身体前后仰', labelEn: 'Body Pitch Y', min: -10, max: 10, step: 0.5, unit: '°' },
      { key: 'bodyAngleZ', label: '身体倾角', labelEn: 'Body Roll Z', min: -12, max: 12, step: 0.5, unit: '°' },
      { key: 'bodyPosY', label: '上下浮动 (Y)', labelEn: 'Vertical Float Y', min: -1, max: 1, step: 0.02 },
      { key: 'armL', label: '左臂摆动', labelEn: 'Left Arm Sway', min: -1, max: 1, step: 0.02 },
      { key: 'armR', label: '右臂摆动', labelEn: 'Right Arm Sway', min: -1, max: 1, step: 0.02 },
      { key: 'breath', label: '胸廓呼吸', labelEn: 'Breathing', min: 0, max: 1, step: 0.01 },
    ],
  },
];

const PHYS_METERS: PhysMeterDef[] = [
  { key: 'hairFront', label: '前发摆动', labelEn: 'Front Bangs', min: -1, max: 1 },
  { key: 'twinTailL2', label: '左双马尾惯性', labelEn: 'Left Twin-Tail', min: -1, max: 1 },
  { key: 'twinTailR2', label: '右双马尾惯性', labelEn: 'Right Twin-Tail', min: -1, max: 1 },
  { key: 'ahoge', label: '呆毛弹性', labelEn: 'Ahoge Spring', min: -1, max: 1 },
  { key: 'eyeJellyX', label: '瞳孔果冻', labelEn: 'Eye Jelly', min: -0.8, max: 0.8 },
];

const GROUP_FILTERS: Array<{ id: 'all' | PartGroup; label: string; labelEn: string }> = [
  { id: 'all', label: '全部', labelEn: 'All' },
  { id: 'face', label: '面部', labelEn: 'Face' },
  { id: 'head', label: '头耳', labelEn: 'Head' },
  { id: 'hair', label: '头发', labelEn: 'Hair' },
  { id: 'body', label: '身体', labelEn: 'Body' },
];

interface TrackDomRefs {
  fill: HTMLDivElement | null;
  thumb: HTMLDivElement | null;
  value: HTMLSpanElement | null;
}

function formatVal(val: number, unit?: string): string {
  if (unit === '°') return `${val >= 0 ? '+' : ''}${val.toFixed(1)}°`;
  return `${val >= 0 && Math.abs(val) > 0.004 ? '' : ''}${val.toFixed(2)}`;
}

function paintBarDom(dom: TrackDomRefs | undefined, val: number, min: number, max: number, unit?: string): void {
  if (!dom) return;
  const clamped = Math.max(min, Math.min(max, val));
  const norm = (clamped - min) / Math.max(1e-6, max - min); // [0..1]
  const isBipolar = min < 0 && max > 0;

  if (dom.fill) {
    if (isBipolar) {
      const zeroNorm = (0 - min) / (max - min);
      const start = Math.min(zeroNorm, norm);
      const width = Math.max(0.008, Math.abs(norm - zeroNorm));
      dom.fill.style.left = `${start * 100}%`;
      dom.fill.style.width = `${width * 100}%`;
    } else {
      dom.fill.style.left = '0%';
      dom.fill.style.width = `${Math.max(0, norm) * 100}%`;
    }
  }
  if (dom.thumb) {
    dom.thumb.style.left = `${norm * 100}%`;
  }
  if (dom.value) {
    dom.value.textContent = formatVal(clamped, unit);
  }
}

export const RightInspector: React.FC<RightInspectorProps> = ({
  darkUi,
  model,
  params,
  liveFrameRef,
  settings,
  highlightedPartId,
  hasApiKey,
  onParamChange,
  onResetParams,
  onToggleSetting,
  onTogglePartVisible,
  onChangePartOpacity,
  onMovePartZ,
  onHighlightPart,
  onRegeneratePart,
}) => {
  const { locale, isEn, tr } = useI18n();
  const [tab, setTab] = useState<InspectorTab>('params');
  const [layerFilter, setLayerFilter] = useState<'all' | PartGroup>('all');
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    head: true,
    eyes: true,
    face: true,
    body: true,
    physLive: true,
  });

  // Direct DOM refs updated at true 60 FPS with ZERO React re-renders
  const paramDomMap = useRef<Map<string, TrackDomRefs>>(new Map());
  const physDomMap = useRef<Map<string, TrackDomRefs>>(new Map());
  const draggingKeyRef = useRef<keyof RigParams | null>(null);

  const registerParamRef = (key: string, field: keyof TrackDomRefs) => (el: any) => {
    const entry = paramDomMap.current.get(key) || { fill: null, thumb: null, value: null };
    entry[field] = el;
    paramDomMap.current.set(key, entry);
  };

  const registerPhysRef = (key: string, field: keyof TrackDomRefs) => (el: any) => {
    const entry = physDomMap.current.get(key) || { fill: null, thumb: null, value: null };
    entry[field] = el;
    physDomMap.current.set(key, entry);
  };

  // Subscribe to 60 FPS live WebGL2 frame stream -> animates all telemetry tracks smoothly!
  useEffect(() => {
    liveFrameRef.current = (liveP: RigParams, livePhys: PhysicsOutputs) => {
      for (const group of PARAM_GROUPS) {
        for (const item of group.items) {
          if (draggingKeyRef.current === item.key) continue;
          paintBarDom(paramDomMap.current.get(item.key), liveP[item.key], item.min, item.max, item.unit);
        }
      }
      for (const m of PHYS_METERS) {
        paintBarDom(physDomMap.current.get(m.key), livePhys[m.key], m.min, m.max);
      }
    };
    return () => {
      liveFrameRef.current = null;
    };
  }, [liveFrameRef]);

  const scrubParam = (def: ParamTrackDef, el: HTMLDivElement, clientX: number) => {
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const raw = def.min + ratio * (def.max - def.min);
    const snapped = Math.round(raw / def.step) * def.step;
    const clamped = Math.max(def.min, Math.min(def.max, Number(snapped.toFixed(3))));
    paintBarDom(paramDomMap.current.get(def.key), clamped, def.min, def.max, def.unit);
    onParamChange(def.key, clamped as any);
  };

  const panelCls = darkUi
    ? 'studio-panel-dark text-zinc-100'
    : 'studio-panel-light text-zinc-900';
  const subCls = darkUi ? 'text-zinc-400' : 'text-zinc-500';
  const dividerCls = darkUi ? 'border-white/8' : 'border-zinc-900/8';
  const trackBg = darkUi ? 'bg-white/10' : 'bg-zinc-900/10';
  const subCardCls = darkUi ? 'bg-white/[0.04] border-white/8' : 'bg-zinc-900/[0.03] border-zinc-900/8';

  const sortedParts = [...model.parts]
    .sort((a, b) => b.zIndex - a.zIndex)
    .filter((p) => (layerFilter === 'all' ? true : p.group === layerFilter));

  return (
    <aside
      className={`fixed right-4 top-[68px] bottom-[106px] z-20 w-[276px] rounded-2xl border flex flex-col overflow-hidden pointer-events-auto transition-colors ${panelCls}`}
    >
      {/* Tab Header */}
      <div className={`px-2.5 pt-2.5 pb-2 border-b ${dividerCls}`}>
        <div
          className={`grid grid-cols-3 gap-1 p-1 rounded-xl ${
            darkUi ? 'bg-white/[0.05]' : 'bg-zinc-900/[0.05]'
          }`}
        >
          {[
            { id: 'params' as const, label: tr('实时参数', 'Params'), icon: SlidersHorizontal },
            { id: 'layers' as const, label: `${tr('图层', 'Layers')} ${model.parts.length}`, icon: Stack },
            { id: 'physics' as const, label: tr('物理', 'Physics'), icon: Wind },
          ].map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] font-semibold transition active:scale-[0.98] cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-orange-600 text-white shadow-xs'
                    : darkUi
                    ? 'text-zinc-300 hover:text-white'
                    : 'text-zinc-600 hover:text-zinc-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" weight={active ? 'fill' : 'regular'} />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* TAB 1: LIVE 60FPS TELEMETRY BARS */}
      {tab === 'params' && (
        <div className="flex-1 overflow-y-auto studio-scroll px-3 py-2.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className={`text-[10.5px] ${subCls}`}>
              {tr('随动作实时联动 · 拖拽覆盖 / 双击归零', 'Live 60FPS · Drag override / Dbl-click reset')}
            </span>
            <button
              type="button"
              onClick={onResetParams}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10.5px] font-medium transition active:scale-[0.97] cursor-pointer ${
                darkUi
                  ? 'border-white/12 text-zinc-300 hover:bg-white/8'
                  : 'border-zinc-900/12 text-zinc-600 hover:bg-zinc-900/5'
              }`}
            >
              <ArrowCounterClockwise className="w-3 h-3" />
              {tr('重置', 'Reset')}
            </button>
          </div>

          {PARAM_GROUPS.map((group) => {
            const isOpen = openGroups[group.id] ?? true;
            return (
              <div key={group.id} className={`pt-2 border-t ${dividerCls}`}>
                <button
                  type="button"
                  onClick={() => setOpenGroups((g) => ({ ...g, [group.id]: !isOpen }))}
                  className="w-full flex items-center justify-between py-0.5 text-[11.5px] font-semibold cursor-pointer"
                >
                  <span>{isEn ? group.titleEn : group.title}</span>
                  {isOpen ? (
                    <CaretDown className={`w-3.5 h-3.5 ${subCls}`} />
                  ) : (
                    <CaretRight className={`w-3.5 h-3.5 ${subCls}`} />
                  )}
                </button>

                {isOpen && (
                  <div className="mt-2 space-y-2.5">
                    {group.items.map((item) => {
                      const isBipolar = item.min < 0 && item.max > 0;
                      const zeroPct = isBipolar ? ((0 - item.min) / (item.max - item.min)) * 100 : 0;
                      const displayLabel = isEn ? item.labelEn : item.label;
                      return (
                        <div
                          key={item.key}
                          className="select-none group"
                          onDoubleClick={() => onParamChange(item.key, DEFAULT_RIG_PARAMS[item.key])}
                        >
                          <div className="flex items-center justify-between text-[11px] mb-1">
                            <span className={darkUi ? 'text-zinc-300' : 'text-zinc-700'}>{displayLabel}</span>
                            <span
                              ref={registerParamRef(item.key, 'value')}
                              className="font-mono-num text-[10.5px] font-semibold text-orange-600 dark:text-orange-400"
                            >
                              {formatVal(params[item.key], item.unit)}
                            </span>
                          </div>

                          {/* Interactive 60 FPS live telemetry bar */}
                          <div
                            role="slider"
                            aria-label={displayLabel}
                            aria-valuemin={item.min}
                            aria-valuemax={item.max}
                            aria-valuenow={params[item.key]}
                            tabIndex={0}
                            onPointerDown={(e) => {
                              const el = e.currentTarget;
                              el.setPointerCapture(e.pointerId);
                              draggingKeyRef.current = item.key;
                              scrubParam(item, el, e.clientX);
                            }}
                            onPointerMove={(e) => {
                              if (draggingKeyRef.current !== item.key) return;
                              scrubParam(item, e.currentTarget, e.clientX);
                            }}
                            onPointerUp={(e) => {
                              if (draggingKeyRef.current === item.key) {
                                draggingKeyRef.current = null;
                                if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
                                  e.currentTarget.releasePointerCapture(e.pointerId);
                                }
                              }
                            }}
                            className="relative h-4 flex items-center cursor-ew-resize touch-none"
                          >
                            <div className={`relative w-full h-[5px] rounded-full overflow-hidden ${trackBg}`}>
                              {isBipolar && (
                                <div
                                  className={`absolute top-0 bottom-0 w-px ${
                                    darkUi ? 'bg-white/25' : 'bg-zinc-900/20'
                                  }`}
                                  style={{ left: `${zeroPct}%` }}
                                />
                              )}
                              <div
                                ref={registerParamRef(item.key, 'fill')}
                                className="absolute top-0 bottom-0 rounded-full bg-orange-600/85"
                                style={{ left: isBipolar ? `${zeroPct}%` : '0%', width: '0%' }}
                              />
                            </div>
                            <div
                              ref={registerParamRef(item.key, 'thumb')}
                              className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full bg-orange-600 border-[1.5px] border-white shadow-xs transition-transform group-hover:scale-125 pointer-events-none"
                              style={{ left: `${((params[item.key] - item.min) / (item.max - item.min)) * 100}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}

          {/* Live Secondary Physics Readout Bars (Read-only real-time spring telemetry) */}
          <div className={`pt-2 border-t ${dividerCls}`}>
            <button
              type="button"
              onClick={() => setOpenGroups((g) => ({ ...g, physLive: !(g.physLive ?? true) }))}
              className="w-full flex items-center justify-between py-0.5 text-[11.5px] font-semibold cursor-pointer"
            >
              <span>{tr('物理惯性实时遥测', 'Live Physics Telemetry')}</span>
              {(openGroups.physLive ?? true) ? (
                <CaretDown className={`w-3.5 h-3.5 ${subCls}`} />
              ) : (
                <CaretRight className={`w-3.5 h-3.5 ${subCls}`} />
              )}
            </button>
            {(openGroups.physLive ?? true) && (
              <div className="mt-2 space-y-2 pb-1">
                {PHYS_METERS.map((m) => (
                  <div key={m.key} className="select-none">
                    <div className="flex items-center justify-between text-[10.5px] mb-1">
                      <span className={subCls}>{isEn ? m.labelEn : m.label}</span>
                      <span
                        ref={registerPhysRef(m.key, 'value')}
                        className={`font-mono-num text-[10px] ${subCls}`}
                      >
                        0.00
                      </span>
                    </div>
                    <div className={`relative w-full h-[3.5px] rounded-full overflow-hidden ${trackBg}`}>
                      <div
                        className={`absolute top-0 bottom-0 left-1/2 w-px ${
                          darkUi ? 'bg-white/20' : 'bg-zinc-900/18'
                        }`}
                      />
                      <div
                        ref={registerPhysRef(m.key, 'fill')}
                        className="absolute top-0 bottom-0 rounded-full bg-orange-500/75"
                        style={{ left: '50%', width: '0%' }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: LAYER STACK */}
      {tab === 'layers' && (
        <div className="flex-1 flex flex-col overflow-hidden">
          <div className={`px-3 py-2 border-b ${dividerCls} flex flex-wrap gap-1`}>
            {GROUP_FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setLayerFilter(f.id)}
                className={`rounded-lg px-2 py-0.5 text-[10.5px] font-medium transition cursor-pointer ${
                  layerFilter === f.id
                    ? 'bg-orange-600 text-white'
                    : darkUi
                    ? 'bg-white/6 text-zinc-300 hover:bg-white/12'
                    : 'bg-zinc-900/5 text-zinc-600 hover:bg-zinc-900/10'
                }`}
              >
                {isEn ? f.labelEn : f.label}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto studio-scroll p-2.5 space-y-1.5">
            {sortedParts.map((part) => {
              const isHi = highlightedPartId === part.id;
              const partName = getPartDisplayName(part.role, part.name, locale);
              return (
                <div
                  key={part.id}
                  onMouseEnter={() => onHighlightPart(part.id)}
                  onMouseLeave={() => onHighlightPart(null)}
                  className={`rounded-xl border p-2 transition ${
                    isHi
                      ? 'border-orange-500/70 bg-orange-500/10'
                      : subCardCls
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-lg checker-thumb border border-zinc-500/15 overflow-hidden shrink-0 flex items-center justify-center">
                      <img src={part.imageUrl} alt={partName} className="w-full h-full object-contain" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] font-semibold truncate">{partName}</div>
                      <div className={`text-[9.5px] font-mono-num ${subCls}`}>
                        Z{part.zIndex} · {Math.round(part.bounds.w)}×{Math.round(part.bounds.h)}
                        {part.clipBy ? tr(' · 蒙版', ' · Mask') : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      title={part.visible ? tr('隐藏图层', 'Hide Layer') : tr('显示图层', 'Show Layer')}
                      onClick={() => onTogglePartVisible(part.id)}
                      className={`p-1 rounded-lg cursor-pointer ${
                        part.visible
                          ? darkUi
                            ? 'text-zinc-200 hover:bg-white/10'
                            : 'text-zinc-700 hover:bg-zinc-900/8'
                          : 'text-zinc-400 opacity-50'
                      }`}
                    >
                      {part.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeSlash className="w-3.5 h-3.5" />}
                    </button>
                  </div>

                  <div className="mt-1.5 flex items-center gap-1.5">
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={part.opacity}
                      onChange={(e) => onChangePartOpacity(part.id, parseFloat(e.target.value))}
                      className="studio-slider flex-1"
                    />
                    <button
                      type="button"
                      title={tr('上移图层', 'Move Layer Up')}
                      onClick={() => onMovePartZ(part.id, 'up')}
                      className={`p-1 rounded-lg border cursor-pointer ${
                        darkUi ? 'border-white/10 hover:bg-white/10' : 'border-zinc-900/10 hover:bg-zinc-900/6'
                      }`}
                    >
                      <ArrowUp className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      title={tr('下移图层', 'Move Layer Down')}
                      onClick={() => onMovePartZ(part.id, 'down')}
                      className={`p-1 rounded-lg border cursor-pointer ${
                        darkUi ? 'border-white/10 hover:bg-white/10' : 'border-zinc-900/10 hover:bg-zinc-900/6'
                      }`}
                    >
                      <ArrowDown className="w-3 h-3" />
                    </button>
                    {hasApiKey && model.sourceImageUrl && (
                      <button
                        type="button"
                        title={tr('用 Nano Banana 3 单件重绘此层', 'Regenerate layer with Nano Banana 3')}
                        onClick={() => onRegeneratePart(part)}
                        className="p-1 rounded-lg border border-orange-500/35 text-orange-600 dark:text-orange-400 hover:bg-orange-500/12 cursor-pointer"
                      >
                        <Sparkle className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 3: PHYSICS & ENGINE TOGGLES */}
      {tab === 'physics' && (
        <div className="flex-1 overflow-y-auto studio-scroll p-3 space-y-3">
          <div className="space-y-1.5">
            {[
              { key: 'physicsEnabled' as const, label: tr('多段摆锤与果冻物理', 'Pendulum & Eye-Jelly Physics') },
              { key: 'autoBreath' as const, label: tr('有机待机呼吸与微摆', 'Organic Idle & Breathing') },
              { key: 'autoBlink' as const, label: tr('自然不对称自动眨眼', 'Natural Auto-Blink') },
              { key: 'bangsShadow' as const, label: tr('刘海动态投影 (Stencil)', 'Bangs Cast Shadow (Stencil)') },
              { key: 'eyeThroughBangs' as const, label: tr('透刘海眉眼叠层', 'Eyes Through Bangs Overlay') },
            ].map((item) => {
              const on = settings[item.key];
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => onToggleSetting(item.key)}
                  className={`w-full flex items-center justify-between rounded-xl border px-3 py-2 text-[11.5px] font-medium transition cursor-pointer ${subCardCls}`}
                >
                  <span>{item.label}</span>
                  <span
                    className={`w-8 h-4.5 rounded-full p-0.5 transition-colors flex items-center ${
                      on ? 'bg-orange-600 justify-end' : darkUi ? 'bg-zinc-700 justify-start' : 'bg-zinc-300 justify-start'
                    }`}
                  >
                    <span className="w-3.5 h-3.5 rounded-full bg-white shadow-xs" />
                  </span>
                </button>
              );
            })}
          </div>

          <div className={`pt-3 border-t ${dividerCls} space-y-3`}>
            {[
              { key: 'physicsStrength' as const, label: tr('物理惯性强度', 'Physics Strength'), min: 0, max: 2, step: 0.05 },
              { key: 'hairStiffness' as const, label: tr('发丝回弹刚度', 'Hair Stiffness'), min: 0.4, max: 1.8, step: 0.05 },
              { key: 'airDamping' as const, label: tr('空气阻尼系数', 'Air Damping'), min: 0.4, max: 1.5, step: 0.05 },
              { key: 'eyeJellyStrength' as const, label: tr('瞳孔高光果冻感', 'Eye-Jelly Recoil'), min: 0, max: 2, step: 0.05 },
              { key: 'wind' as const, label: tr('棚内风力', 'Studio Wind'), min: 0, max: 2, step: 0.05 },
            ].map((s) => (
              <div key={s.key}>
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <span>{s.label}</span>
                  <span className="font-mono-num text-[10.5px] font-semibold text-orange-600 dark:text-orange-400">
                    {params[s.key].toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={s.min}
                  max={s.max}
                  step={s.step}
                  value={params[s.key]}
                  onChange={(e) => onParamChange(s.key, parseFloat(e.target.value))}
                  className="studio-slider w-full"
                />
              </div>
            ))}
          </div>
        </div>
      )}
    </aside>
  );
};
