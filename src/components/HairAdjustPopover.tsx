import React, { useEffect, useState } from 'react';
import {
  ArrowCounterClockwise,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Scissors,
  X,
} from '@phosphor-icons/react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { RigPart } from '../types/rig';

export interface PartTransformPatch {
  offsetX?: number;
  offsetY?: number;
  scale?: number;
}

interface HairAdjustPopoverProps {
  open: boolean;
  darkUi: boolean;
  hairParts: RigPart[];
  onClose: () => void;
  onHighlightPart: (partId: string | null) => void;
  onPatchPart: (partId: string, patch: PartTransformPatch) => void;
  onResetPart: (partId: string) => void;
  onResetAllHair: () => void;
}

const SHORT_HAIR_NAME: Record<string, string> = {
  twin_tail_r: '画左双马尾',
  twin_tail_l: '画右双马尾',
  front_hair: '前刘海',
  hair_side_r: '画左鬓发',
  hair_side_l: '画右鬓发',
  ahoge: '头顶呆毛',
  back_hair: '后发层',
};

export const HairAdjustPopover: React.FC<HairAdjustPopoverProps> = ({
  open,
  darkUi,
  hairParts,
  onClose,
  onHighlightPart,
  onPatchPart,
  onResetPart,
  onResetAllHair,
}) => {
  const prefersReduced = useReducedMotion();
  const [selectedId, setSelectedId] = useState<string>('');

  useEffect(() => {
    if (!open) {
      onHighlightPart(null);
      return;
    }
    if (hairParts.length > 0 && !hairParts.some((p) => p.id === selectedId)) {
      const preferred = hairParts.find((p) => p.role === 'twin_tail_r') || hairParts[0];
      setSelectedId(preferred.id);
    }
  }, [open, hairParts, selectedId, onHighlightPart]);

  const activePart = hairParts.find((p) => p.id === selectedId) || hairParts[0];

  const panelCls = darkUi ? 'studio-panel-dark text-zinc-100' : 'studio-panel-light text-zinc-900';
  const subCls = darkUi ? 'text-zinc-400' : 'text-zinc-500';
  const dividerCls = darkUi ? 'border-white/10' : 'border-zinc-900/10';
  const btnCls = darkUi
    ? 'border-white/12 bg-white/[0.05] text-zinc-200 hover:bg-white/12'
    : 'border-zinc-900/12 bg-zinc-900/[0.04] text-zinc-700 hover:bg-zinc-900/10';

  const ox = activePart?.offsetX ?? 0;
  const oy = activePart?.offsetY ?? 0;
  const sc = activePart?.scale ?? 1;

  const nudge = (dx: number, dy: number) => {
    if (!activePart) return;
    onPatchPart(activePart.id, {
      offsetX: Math.max(-45, Math.min(45, Math.round((ox + dx) * 2) / 2)),
      offsetY: Math.max(-45, Math.min(45, Math.round((oy + dy) * 2) / 2)),
    });
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={prefersReduced ? false : { opacity: 0, y: 12, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={prefersReduced ? undefined : { opacity: 0, y: 12, scale: 0.97 }}
          transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
          className={`fixed left-4 top-[68px] z-30 w-[304px] rounded-2xl border overflow-hidden shadow-xl ${panelCls}`}
        >
          {/* Header */}
          <div className={`px-3.5 py-2.5 border-b flex items-center justify-between ${dividerCls}`}>
            <div className="flex items-center gap-1.5">
              <Scissors className="w-4 h-4 text-orange-600" weight="fill" />
              <span className="text-xs font-bold">头发贴合微调</span>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={onResetAllHair}
                title="复位全部头发微调"
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10.5px] font-medium cursor-pointer ${btnCls}`}
              >
                <ArrowCounterClockwise className="w-3 h-3" />
                全部归零
              </button>
              <button
                type="button"
                onClick={onClose}
                className={`p-1 rounded-lg cursor-pointer ${darkUi ? 'hover:bg-white/10' : 'hover:bg-zinc-900/6'}`}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="p-3 space-y-3">
            {/* Hair Layer Selector Chips */}
            <div className="flex flex-wrap gap-1.5">
              {hairParts.map((part) => {
                const isSel = activePart?.id === part.id;
                const isModified =
                  Math.abs(part.offsetX ?? 0) > 0.01 ||
                  Math.abs(part.offsetY ?? 0) > 0.01 ||
                  Math.abs((part.scale ?? 1) - 1) > 0.002;
                return (
                  <button
                    key={part.id}
                    type="button"
                    onClick={() => setSelectedId(part.id)}
                    onMouseEnter={() => onHighlightPart(part.id)}
                    onMouseLeave={() => onHighlightPart(null)}
                    className={`relative rounded-lg px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer ${
                      isSel
                        ? 'bg-orange-600 text-white shadow-xs'
                        : darkUi
                        ? 'bg-white/6 text-zinc-300 hover:bg-white/12'
                        : 'bg-zinc-900/5 text-zinc-700 hover:bg-zinc-900/10'
                    }`}
                  >
                    {SHORT_HAIR_NAME[part.role] || part.name}
                    {isModified && (
                      <span
                        className={`ml-1 inline-block w-1.5 h-1.5 rounded-full align-middle ${
                          isSel ? 'bg-white' : 'bg-orange-500'
                        }`}
                      />
                    )}
                  </button>
                );
              })}
            </div>

            {activePart ? (
              <div className={`pt-2.5 border-t space-y-3 ${dividerCls}`}>
                {/* 1px Precision D-Pad */}
                <div className="flex items-center justify-between gap-2">
                  <div className="text-[11px]">
                    <div className="font-semibold">{SHORT_HAIR_NAME[activePart.role] || activePart.name}</div>
                    <div className={`text-[10px] font-mono-num mt-0.5 ${subCls}`}>
                      X {ox >= 0 ? `+${ox.toFixed(1)}` : ox.toFixed(1)}px · Y{' '}
                      {oy >= 0 ? `+${oy.toFixed(1)}` : oy.toFixed(1)}px
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => nudge(-1, 0)}
                      title="左移 1px"
                      className={`p-1.5 rounded-lg border cursor-pointer active:scale-95 ${btnCls}`}
                    >
                      <ArrowLeft className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => nudge(0, -1)}
                      title="上移 1px"
                      className={`p-1.5 rounded-lg border cursor-pointer active:scale-95 ${btnCls}`}
                    >
                      <ArrowUp className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => nudge(0, 1)}
                      title="下移 1px"
                      className={`p-1.5 rounded-lg border cursor-pointer active:scale-95 ${btnCls}`}
                    >
                      <ArrowDown className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => nudge(1, 0)}
                      title="右移 1px"
                      className={`p-1.5 rounded-lg border cursor-pointer active:scale-95 ${btnCls}`}
                    >
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                {/* Sliders */}
                <div className="space-y-2.5">
                  <div>
                    <div className="flex items-center justify-between text-[11px] mb-1">
                      <span>水平贴合 (X)</span>
                      <span className="font-mono-num text-[10.5px] font-semibold text-orange-600 dark:text-orange-400">
                        {ox >= 0 ? `+${ox.toFixed(1)}` : ox.toFixed(1)} px
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-40}
                      max={40}
                      step={0.5}
                      value={ox}
                      onChange={(e) => onPatchPart(activePart.id, { offsetX: parseFloat(e.target.value) })}
                      className="studio-slider w-full"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-[11px] mb-1">
                      <span>垂直贴合 (Y)</span>
                      <span className="font-mono-num text-[10.5px] font-semibold text-orange-600 dark:text-orange-400">
                        {oy >= 0 ? `+${oy.toFixed(1)}` : oy.toFixed(1)} px
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-40}
                      max={40}
                      step={0.5}
                      value={oy}
                      onChange={(e) => onPatchPart(activePart.id, { offsetY: parseFloat(e.target.value) })}
                      className="studio-slider w-full"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-[11px] mb-1">
                      <span>局部缩放</span>
                      <span className="font-mono-num text-[10.5px] font-semibold text-orange-600 dark:text-orange-400">
                        {Math.round(sc * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.85}
                      max={1.15}
                      step={0.01}
                      value={sc}
                      onChange={(e) => onPatchPart(activePart.id, { scale: parseFloat(e.target.value) })}
                      className="studio-slider w-full"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between pt-1">
                  <span className={`text-[10px] ${subCls}`}>自动保存在本地并实时同步至桌宠</span>
                  <button
                    type="button"
                    onClick={() => onResetPart(activePart.id)}
                    className={`rounded-lg border px-2 py-1 text-[10.5px] font-medium cursor-pointer ${btnCls}`}
                  >
                    重置此层
                  </button>
                </div>
              </div>
            ) : (
              <div className={`text-xs py-4 text-center ${subCls}`}>当前角色没有可微调的独立头发图层</div>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
