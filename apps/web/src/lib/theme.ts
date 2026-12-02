// Giao diện sáng/tối do người dùng chọn: một chỗ đổi, mọi nút chọn giao diện (nút trên header, mục Giao diện trong
// Tài khoản) cùng cập nhật. Lựa chọn lưu trên máy này (localStorage), không lưu theo tài khoản.
import { THEME_KEY, applyTheme, readTheme, type ThemeChoice } from '@hoiminh/ui';
import { useEffect, useState } from 'react';

/** Sự kiện báo đã đổi giao diện, để các nút đang hiện trên trang đổi theo. */
const THEME_EVENT = 'hm-theme';

/** Máy đang để giao diện tối (dùng khi người dùng chọn "Theo máy"). */
function systemDark(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches;
}

/** Giao diện đang thật sự hiện là tối không: chọn Tối, hoặc chọn Theo máy mà máy đang tối. */
export function isDark(choice: ThemeChoice = readTheme()): boolean {
  return choice === 'dark' || (choice === 'system' && systemDark());
}

/** Đổi giao diện: áp ngay lên trang, lưu lại cho lần sau, báo các nút khác. */
export function setThemeChoice(next: ThemeChoice): void {
  applyTheme(next);
  try { localStorage.setItem(THEME_KEY, next); } catch { /* chế độ riêng tư: vẫn đổi cho phiên này */ }
  window.dispatchEvent(new Event(THEME_EVENT));
}

/**
 * Lựa chọn giao diện hiện tại và giao diện đang hiện, tự cập nhật khi: nút khác trên trang đổi, tab khác đổi
 * (sự kiện storage), hoặc máy chuyển sáng/tối trong lúc đang chọn "Theo máy".
 */
export function useTheme(): { choice: ThemeChoice; dark: boolean; setChoice: (next: ThemeChoice) => void } {
  const [choice, setChoice] = useState<ThemeChoice>(readTheme);
  const [sysDark, setSysDark] = useState(systemDark);
  useEffect(() => {
    const sync = () => setChoice(readTheme());
    const onStorage = (e: StorageEvent) => {
      if (e.key !== THEME_KEY) return;
      applyTheme(readTheme());
      sync();
    };
    const mq = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null;
    const onSystem = () => setSysDark(Boolean(mq?.matches));
    window.addEventListener(THEME_EVENT, sync);
    window.addEventListener('storage', onStorage);
    mq?.addEventListener?.('change', onSystem);
    return () => {
      window.removeEventListener(THEME_EVENT, sync);
      window.removeEventListener('storage', onStorage);
      mq?.removeEventListener?.('change', onSystem);
    };
  }, []);
  return { choice, dark: choice === 'dark' || (choice === 'system' && sysDark), setChoice: setThemeChoice };
}
