import React from 'react';
import { History, RotateCcw, Sparkles, Trash2, X } from 'lucide-react';
import type { AvatarModel, HistoryRecordMeta } from '../types/rig';
import { useI18n } from '../i18n';

interface HistoryDrawerProps {
  open: boolean;
  darkUi?: boolean;
  activeModelId: string;
  builtInPresets: AvatarModel[];
  hiddenBuiltInCount: number;
  records: HistoryRecordMeta[];
  onClose: () => void;
  onSelectBuiltIn: (preset: AvatarModel) => void;
  onHideBuiltIn: (id: string) => void;
  onRestoreBuiltIns: () => void;
  onSelectRecord: (id: string) => void;
  onDeleteRecord: (id: string) => void;
}

export const HistoryDrawer: React.FC<HistoryDrawerProps> = ({
  open,
  darkUi = false,
  activeModelId,
  builtInPresets,
  hiddenBuiltInCount,
  records,
  onClose,
  onSelectBuiltIn,
  onHideBuiltIn,
  onRestoreBuiltIns,
  onSelectRecord,
  onDeleteRecord,
}) => {
  const { tr } = useI18n();
  if (!open) return null;

  const drawerCls = darkUi
    ? 'bg-zinc-950 text-zinc-100 border-white/10'
    : 'bg-white text-slate-900 border-slate-200';
  const borderCls = darkUi ? 'border-white/10' : 'border-slate-200';
  const subCls = darkUi ? 'text-zinc-400' : 'text-slate-500';
  const cardIdleCls = darkUi
    ? 'border-white/10 bg-white/[0.03] hover:border-orange-500/60'
    : 'border-slate-200 hover:border-orange-400';
  const cardActiveCls = darkUi
    ? 'border-orange-500 bg-orange-500/12'
    : 'border-orange-600 bg-orange-50/70';

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/45 backdrop-blur-xs">
      <div className={`w-full max-w-sm h-full shadow-2xl border-l flex flex-col ${drawerCls}`}>
        <div className={`px-5 py-4 border-b flex items-center justify-between ${borderCls}`}>
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-orange-600" />
            <h3 className="text-sm font-bold">{tr('角色库（示例模型 & 自定义工程）', 'Character Library (Samples & Projects)')}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className={`p-1.5 rounded-lg cursor-pointer ${
              darkUi ? 'text-zinc-400 hover:bg-white/10' : 'text-slate-400 hover:bg-slate-100'
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto studio-scroll p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className={`text-[11px] font-semibold ${subCls}`}>
              {tr('内置示例角色', 'Built-in Demo Avatars')} ({builtInPresets.length})
            </div>
            {hiddenBuiltInCount > 0 && (
              <button
                type="button"
                onClick={onRestoreBuiltIns}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[10.5px] font-semibold text-orange-600 dark:text-orange-400 hover:bg-orange-500/10 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                {tr('恢复已移除', 'Restore Hidden')} ({hiddenBuiltInCount})
              </button>
            )}
          </div>

          {builtInPresets.length > 0 ? (
            builtInPresets.map((preset, idx) => (
              <div
                key={preset.id}
                onClick={() => onSelectBuiltIn(preset)}
                className={`w-full text-left rounded-xl border p-2.5 flex items-center gap-3 transition cursor-pointer ${
                  activeModelId === preset.id ? cardActiveCls : cardIdleCls
                }`}
              >
                <div className="w-12 h-14 rounded-lg checker-thumb overflow-hidden shrink-0 flex items-center justify-center p-0.5">
                  {preset.sourceImageUrl && (
                    <img src={preset.sourceImageUrl} alt={preset.name} className="w-full h-full object-contain" />
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-bold truncate">
                      {preset.id.includes('pro')
                        ? tr(preset.name, 'Re7 · 07 Girl (Painterly v3)')
                        : tr(preset.name, 'Re7 · 07 Girl (Cel Edition)')}
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.2 text-[9.5px] font-semibold shrink-0 ${
                        idx === 0
                          ? 'bg-orange-600 text-white'
                          : darkUi
                          ? 'bg-white/12 text-zinc-200'
                          : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {preset.id.includes('pro') ? tr('厚涂示例', 'Painterly') : tr('赛璐璐示例', 'Cel')}
                    </span>
                  </div>
                  <p className={`text-[11px] mt-0.5 font-mono-num ${subCls}`}>
                    {preset.parts.length} {tr('层 · NB3 v1beta 实拆', 'layers · NB3 v1beta')}
                  </p>
                </div>
                <button
                  type="button"
                  title={tr('从工作台与角色库移除此默认角色（可随时恢复）', 'Remove default demo avatar (restorable anytime)')}
                  onClick={(e) => {
                    e.stopPropagation();
                    onHideBuiltIn(preset.id);
                  }}
                  className={`p-1.5 rounded-lg transition cursor-pointer ${
                    darkUi
                      ? 'text-zinc-400 hover:text-rose-400 hover:bg-rose-500/15'
                      : 'text-slate-400 hover:text-rose-600 hover:bg-rose-50'
                  }`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))
          ) : (
            <div className={`rounded-xl border border-dashed p-4 text-center text-[11px] ${borderCls} ${subCls}`}>
              {tr(
                '已移除全部默认示例角色，可点击上方「恢复已移除」还原，或直接导入/拆解自己的角色。',
                'All demo avatars removed. Click Restore Hidden above, or create/import your own character.'
              )}
            </div>
          )}

          <div className={`pt-2 border-t space-y-2 ${borderCls}`}>
            <div className={`text-[11px] font-semibold ${subCls}`}>
              {tr('自定义角色', 'Custom Avatars')} ({records.length})
            </div>
            {records.length > 0 ? (
              records.map((rec) => (
                <div
                  key={rec.id}
                  onClick={() => onSelectRecord(rec.id)}
                  className={`rounded-xl border p-2.5 flex items-center gap-3 transition cursor-pointer ${
                    activeModelId === rec.id ? cardActiveCls : cardIdleCls
                  }`}
                >
                  <div className="w-12 h-14 rounded-lg checker-thumb overflow-hidden shrink-0 flex items-center justify-center p-0.5">
                    <img src={rec.thumbnailUrl} alt={rec.name} className="w-full h-full object-contain" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-xs font-bold truncate">{rec.name}</div>
                    <div className={`text-[10.5px] mt-0.5 font-mono-num ${subCls}`}>
                      {rec.partCount} {tr('层', 'layers')} · {(rec.sizeBytes / 1024 / 1024).toFixed(1)} MB
                    </div>
                  </div>
                  <button
                    type="button"
                    title={tr('永久删除此自定义角色', 'Permanently delete custom avatar')}
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteRecord(rec.id);
                    }}
                    className={`p-1.5 rounded-lg transition cursor-pointer ${
                      darkUi
                        ? 'text-zinc-400 hover:text-rose-400 hover:bg-rose-500/15'
                        : 'text-slate-400 hover:text-rose-600 hover:bg-rose-50'
                    }`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            ) : (
              <div className={`rounded-xl border border-dashed p-6 text-center text-xs ${borderCls} ${subCls}`}>
                <Sparkles className="w-6 h-6 mx-auto mb-1.5 opacity-50" />
                {tr('新拆解或导入的 PSD / ZIP 角色会自动保存在这里', 'Newly decomposed or imported PSD / ZIP avatars are saved here')}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
