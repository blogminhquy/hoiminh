// Chân trang công khai (trang chủ Khám phá): giới thiệu ngắn, lối tới Bảng giá, Dành cho chủ hội và hai trang pháp lý
// (Điều khoản sử dụng, Chính sách quyền riêng tư). Chủ dự án yêu cầu ngày 02/12/2026: trang chủ phải có chỗ ghi điều khoản
// và chính sách. Điện thoại: các cột xếp chồng, chữ 15px cho dễ bấm, dễ đọc.
import { Logo, T } from '@hoiminh/ui';
import { Link } from 'react-router-dom';
import { useAuth } from '@/lib/auth';

function Column({ title, links }: { title: string; links: Array<[string, string]> }) {
  return (
    <nav className="flex flex-col gap-2.5" aria-label={title}>
      <span className="text-[13px] font-bold uppercase tracking-[0.06em]" style={{ color: T.ink3 }}>{title}</span>
      {links.map(([to, label]) => <Link key={to} to={to} className="text-[15px] font-medium" style={{ color: T.ink2 }}>{label}</Link>)}
    </nav>
  );
}

export function PublicFooter() {
  const { user } = useAuth();
  const account: Array<[string, string]> = user ? [['/admin', 'Hội của tôi'], ['/tai-khoan', 'Tài khoản']] : [['/dang-nhap', 'Đăng nhập'], ['/dang-ky', 'Đăng ký']];
  return (
    <footer className="px-4 md:px-16 pt-10 pb-8 flex flex-col gap-8" style={{ borderTop: `1px solid ${T.line}`, background: T.surface }} data-testid="public-footer">
      <div className="flex flex-col md:flex-row gap-8 md:gap-16">
        <div className="flex flex-col gap-3" style={{ maxWidth: 340 }}>
          <Link to="/" aria-label="Hội Mình"><Logo size={26} /></Link>
          <p className="m-0 text-[15px] leading-[1.6]" style={{ color: T.ink2 }}>Nơi mỗi người dựng hội của mình: bảng tin, khóa học, sự kiện và thu tiền bằng chuyển khoản hay ví Việt Nam.</p>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-8 md:ml-auto">
          <Column title="Hội Mình" links={[['/', 'Khám phá cộng đồng'], ['/tao-hoi', 'Dành cho chủ hội'], ['/tao-hoi/goi', 'Bảng giá']]} />
          <Column title="Chính sách" links={[['/dieu-khoan', 'Điều khoản sử dụng'], ['/quyen-rieng-tu', 'Chính sách quyền riêng tư']]} />
          <Column title="Tài khoản" links={account} />
        </div>
      </div>
      <div className="flex flex-col sm:flex-row gap-2 sm:items-center justify-between pt-5 text-[14px]" style={{ borderTop: `1px solid ${T.line}`, color: T.ink3 }}>
        <span>© {new Date().getFullYear()} Hội Mình</span>
        <span className="flex gap-4 flex-shrink-0">
          <Link to="/dieu-khoan" style={{ color: T.ink3 }}>Điều khoản</Link>
          <Link to="/quyen-rieng-tu" style={{ color: T.ink3 }}>Quyền riêng tư</Link>
        </span>
      </div>
    </footer>
  );
}
