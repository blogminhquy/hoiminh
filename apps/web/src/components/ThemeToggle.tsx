// Nút đổi sáng/tối trên header: một chạm là đổi, nhớ trên máy này. Biểu tượng cho biết bấm vào sẽ sang giao diện nào
// (đang tối thì hiện mặt trời, đang sáng thì hiện mặt trăng). Muốn quay về "Theo máy" thì vào Tài khoản > Giao diện.
import { T } from '@hoiminh/ui';
import { Moon, Sun } from 'lucide-react';
import { useTheme } from '@/lib/theme';

/** `tone`: 'surface' cho header nền sáng/tối theo giao diện, 'side' cho nền tối cố định (thanh bên, trang đăng ký). */
export function ThemeToggle({ tone = 'surface', size = 40 }: { tone?: 'surface' | 'side'; size?: number }) {
  const { dark, setChoice } = useTheme();
  const label = dark ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối';
  const style = tone === 'side'
    ? { color: T.sideText, border: '1px solid rgba(255,253,249,0.14)', background: 'rgba(255,253,249,0.06)' }
    : { color: T.ink2, border: `1px solid ${T.line2}`, background: T.surface };
  return (
    <button type="button" onClick={() => setChoice(dark ? 'light' : 'dark')} aria-label={label} title={label} data-testid="theme-toggle" className="theme-toggle rounded-[10px] inline-flex items-center justify-center flex-shrink-0" style={{ ...style, width: size, height: size }}>
      {dark ? <Sun size={20} aria-hidden="true" /> : <Moon size={20} aria-hidden="true" />}
    </button>
  );
}
