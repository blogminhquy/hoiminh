// Mảnh màn "Tạo hội của bạn": thanh bước, ô đường dẫn có kiểm tra, thẻ kiểu thu phí, thẻ mẫu, màn hoàn tất.
import { useQuery } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import { OptionCard, T } from '@hoiminh/ui';
import { toSlug } from '@hoiminh/contracts';
import { Link } from 'react-router-dom';
import { api } from '@/lib/api';
import { SITE_HOST } from '@/lib/site';

export const STEPS = ['Tên', 'Đường dẫn', 'Mô tả', 'Kiểu thu phí', 'Mẫu', 'Xong'] as const;
export type PricingMode = 'free' | 'freemium' | 'subscription' | 'one_time';
export type Template = 'course' | 'coaching' | 'membership' | 'blank';
export const MODES: Array<[PricingMode, string, string]> = [['free', 'Miễn phí', 'Ai cũng vào'], ['freemium', 'Freemium', 'Vào miễn phí, có gói nâng cấp'], ['subscription', 'Thu phí', 'Trả mới vào được'], ['one_time', 'Trả một lần', 'Trọn đời']];
export const TEMPLATES: Array<[Template, string, string]> = [['course', 'Khóa học', 'Bảng tin + thư viện khóa học, phù hợp bán khóa'], ['coaching', 'Coaching', 'Sự kiện, Q&A hằng tuần và cửa hàng'], ['membership', 'Membership', 'Bảng tin là trung tâm, thu phí tháng'], ['blank', 'Trống', 'Tự bật tab bạn cần trong Cài đặt']];

export function StepBar({ current, steps = STEPS }: { current: number; steps?: readonly string[] }) {
  return (
    <div className="flex gap-2 flex-wrap justify-center">
      {steps.map((s, i) => (
        <span key={s} className="inline-flex items-center gap-1.5 text-[12px] font-semibold" style={{ color: i <= current ? T.ink : T.ink3 }}>
          <span className="w-[22px] h-[22px] rounded-full inline-flex items-center justify-center" style={i <= current ? { background: T.ink, color: T.surface } : { border: `1.5px solid ${T.line2}` }}>{i < current ? <Check size={12} /> : i + 1}</span>
          {s}
          {i < steps.length - 1 && <span className="w-6 h-px self-center ml-2 hide-mobile" style={{ background: T.line2 }} />}
        </span>
      ))}
    </div>
  );
}

/**
 * Hội của chính người đang tạo giữ đường dẫn: `waiting_plan` là hội đã tạo nhưng chưa thanh toán gói, `closed` là hội đã
 * đóng, `old_slug` là đường dẫn cũ (`slug` khi đó là đường dẫn mới của hội).
 */
export interface OwnSlugHolder { name: string; slug: string; state: 'active' | 'waiting_plan' | 'closed' | 'old_slug' }
export interface SlugCheck { available: boolean; reason?: string; own?: OwnSlugHolder }

export function useSlugCheck(slug: string) {
  return useQuery({
    queryKey: ['slug-available', slug],
    queryFn: () => api.post<SlugCheck>('/v1/communities/slug-available', { slug }),
    enabled: slug.length >= 3,
    staleTime: 10_000,
  });
}

/** Lối đi tiếp khi hội của chính mình giữ đường dẫn (chữ viết thường vì đứng giữa câu): hội chờ gói thì sang trang thanh toán gói, hội đang chạy thì vào hội. */
function ownLink(own: OwnSlugHolder): { to: string; label: string } | null {
  if (own.state === 'waiting_plan') return { to: `/admin/goi?hoi=${own.slug}`, label: 'xem hội này và thanh toán gói' };
  if (own.state === 'closed') return null;
  return { to: `/${own.slug}/hom-nay`, label: 'mở hội này' };
}

export function SlugInput({ value, onChange, check }: { value: string; onChange: (v: string) => void; check: ReturnType<typeof useSlugCheck> }) {
  const ok = check.data?.available === true;
  const bad = check.data?.available === false;
  const own = bad ? check.data?.own : undefined;
  const link = own ? ownLink(own) : null;
  return (
    <div className="flex flex-col gap-2">
      <div className="input" style={{ color: T.ink }}>
        <span className="muted">{SITE_HOST}/</span>
        <input value={value} onChange={(e) => onChange(toSlug(e.target.value))} placeholder="ten-hoi" className="flex-grow min-w-0" aria-describedby={own ? 'slug-own' : undefined} />
        {ok && <span style={{ color: T.teal }}><Check size={16} /></span>}
        {bad && <span className="text-[12px] font-semibold text-right" style={{ color: T.accentText }}>{own ? 'Hội của bạn đang giữ' : (check.data?.reason ?? 'Đã có người dùng')}</span>}
      </div>
      {/* Đường dẫn thuộc hội của chính mình: nói rõ hội nào, đang ở trạng thái gì, và chỉ lối đi tiếp. */}
      {own && (
        <div id="slug-own" role="status" className="flex flex-col gap-1.5 rounded-[12px] px-4 py-3 text-[14px]" style={{ background: T.goldSoft, color: T.goldText }}>
          <span>{check.data?.reason}</span>
          <span>Bạn chọn một đường dẫn khác cho hội mới{link ? ', hoặc ' : '.'}{link && <Link to={link.to} className="font-semibold underline underline-offset-2" style={{ color: 'inherit' }}>{link.label}</Link>}{link ? '.' : ''}</span>
        </div>
      )}
    </div>
  );
}

export function ModePicker({ value, onChange }: { value: PricingMode; onChange: (m: PricingMode) => void }) {
  return <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">{MODES.map(([k, t, s]) => <OptionCard key={k} on={value === k} onClick={() => onChange(k)} title={t} sub={s} />)}</div>;
}

export function TemplatePicker({ value, onChange }: { value: Template; onChange: (m: Template) => void }) {
  return <div className="grid-2">{TEMPLATES.map(([k, t, s]) => <OptionCard key={k} on={value === k} onClick={() => onChange(k)} title={t} sub={s} />)}</div>;
}

export function Done({ slug, name }: { slug: string; name: string }) {
  return (
    <div className="flex flex-col items-center gap-3 text-center py-4">
      <span className="w-14 h-14 rounded-full inline-flex items-center justify-center" style={{ background: T.tealSoft, color: T.tealText }}><Check size={28} /></span>
      <div className="serif text-[24px] font-extrabold">{name} đã sẵn sàng</div>
      <div className="muted text-[14px]">Đường dẫn hội: <strong style={{ color: T.ink }}>{SITE_HOST}/{slug}</strong>. Đây là hội miễn phí của tài khoản: dùng vĩnh viễn, bán hàng và thu tiền được ngay.</div>
      <div className="flex gap-2 flex-wrap justify-center pt-2">
        <Link to={`/${slug}/cai-dat`} className="btn btn-ghost">Cài đặt hội</Link>
        <Link to={`/${slug}/hom-nay`} className="btn btn-primary">Vào hội</Link>
      </div>
    </div>
  );
}
