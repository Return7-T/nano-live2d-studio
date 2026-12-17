import React, { createContext, useCallback, useContext, useEffect } from 'react';
import type { ExpressionId, MotionId, PartRole } from './types/rig';
import { translateToVi } from './vi';

export type Locale = 'vi';

interface I18nContextValue {
  locale: Locale;
  tr: (zh: string, en: string) => string;
}

const I18nContext = createContext<I18nContextValue>({
  locale: 'vi',
  tr: (zh, en) => translateToVi(zh, en),
});

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  useEffect(() => {
    document.documentElement.lang = 'vi';
    document.title = 'IZUMI Live2D Studio · Tách lớp AI & Bắt mặt 52-ARKit';
  }, []);

  const tr = useCallback((zh: string, en: string) => translateToVi(zh, en), []);

  return <I18nContext.Provider value={{ locale: 'vi', tr }}>{children}</I18nContext.Provider>;
};

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}

export const EXPR_LABELS: Record<ExpressionId, { vi: string }> = {
  normal: { vi: 'Mặc định' },
  happy: { vi: 'Vui vẻ' },
  troubled: { vi: 'Ủ rũ' },
  tsun: { vi: 'Kiêu kỳ' },
  wink: { vi: 'Nháy mắt' },
  surprised: { vi: 'Ngạc nhiên' },
  shy_puff: { vi: 'Ngại ngùng' },
  sleepy: { vi: 'Buồn ngủ' },
  smirk: { vi: 'Cười khẩy' },
};

export const MOTION_LABELS: Record<MotionId, { vi: string }> = {
  nod: { vi: 'Gật đầu' },
  tilt: { vi: 'Nghiêng đầu' },
  talk: { vi: 'Nói chuyện' },
  breeze: { vi: 'Gió nhẹ' },
  bounce: { vi: 'Nhún nhảy' },
};

const PART_ROLE_VI: Partial<Record<PartRole, string>> = {
  back_hair: 'Tóc sau',
  twin_tail_r: 'Đuôi tóc (Trái)',
  twin_tail_l: 'Đuôi tóc (Phải)',
  arm_r: 'Tay & Tay áo (Trái)',
  arm_l: 'Tay & Tay áo (Phải)',
  body: 'Thân & Trang phục',
  neck_shadow: 'Bóng đổ cổ',
  ear_r: 'Tai (Trái)',
  ear_l: 'Tai (Phải)',
  head_base: 'Nền da mặt',
  nose: 'Mũi',
  eye_r_sclera: 'Lòng trắng mắt (Trái)',
  eye_l_sclera: 'Lòng trắng mắt (Phải)',
  eye_r_iris: 'Mống mắt (Trái)',
  eye_l_iris: 'Mống mắt (Phải)',
  eye_r_highlight_sub: 'Đốm sáng phụ mắt (T)',
  eye_l_highlight_sub: 'Đốm sáng phụ mắt (P)',
  eye_r_highlight_main: 'Đốm sáng chính mắt (T)',
  eye_l_highlight_main: 'Đốm sáng chính mắt (P)',
  eye_r_lashes_lower: 'Mi dưới (T)',
  eye_l_lashes_lower: 'Mi dưới (P)',
  eye_r_lashes_upper: 'Mi trên (T)',
  eye_l_lashes_upper: 'Mi trên (P)',
  eye_r_crease: 'Nếp mí (T)',
  eye_l_crease: 'Nếp mí (P)',
  eye_r_closed: 'Đường mắt nhắm (T)',
  eye_l_closed: 'Đường mắt nhắm (P)',
  mouth_cavity: 'Khoang miệng',
  mouth_tongue: 'Lưỡi',
  mouth_teeth: 'Răng trên',
  mouth_lip_open: 'Môi mở',
  mouth_pout: 'Môi chu / Chữ O',
  mouth_closed: 'Miệng ngậm',
  brow_r: 'Lông mày (Trái)',
  brow_l: 'Lông mày (Phải)',
  hair_side_r: 'Tóc mai (Trái)',
  hair_side_l: 'Tóc mai (Phải)',
  front_hair: 'Tóc mái trước',
  ahoge: 'Tóc dựng (Ahoge)',
  accessory: 'Phụ kiện',
  custom: 'Lớp tùy chỉnh',
};

export function getPartDisplayName(role: PartRole, fallback: string, _locale?: Locale): string {
  return PART_ROLE_VI[role] || fallback;
}
