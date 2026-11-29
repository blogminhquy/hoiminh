// Hệ thống · Gói nền tảng: công tắc thu phí giao dịch (cờ transaction_fee_billing, mặc định tắt) và số liệu phí toàn hệ thống.
// Tắt: phí chỉ ghi để xem ("tạm tính"). Bật: phí của đơn mới thành nợ, có hạn trả, nợ quá trần hoặc quá hạn thì hội tạm dừng
// nhận đơn mới. Chỉ nên bật khi điều khoản đã cập nhật và kế toán đã xác nhận cách ghi doanh thu.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { T, Toggle, money } from '@hoiminh/ui';
import { Link } from 'react-router-dom';
import { QueryState } from '@/components/QueryState';
import { api, errorMessage } from '@/lib/api';
import { fmtDate } from '@/lib/format';

export const FEE_BILLING_FLAG = 'transaction_fee_billing';

interface Debtor { communityId: string; name: string; slug: string; owedMinor: number; dueAt: string | null; planKey: string; locked: boolean; lockReason: 'cap' | 'overdue' | null }
interface Overview { billing: boolean; previewMonthMinor: number; chargedMonthMinor: number; paidMonthMinor: number; owedMinor: number; lockedCommunities: number; debtors: Debtor[] }

export function FeeBillingCard() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['admin', 'fees'], queryFn: () => api.get<Overview>('/v1/admin/fees') });
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => api.put(`/v1/admin/flags/${FEE_BILLING_FLAG}`, { enabled }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['admin', 'fees'] }); void qc.invalidateQueries({ queryKey: ['admin', 'flags'] }); },
  });
  return (
    <div className="card flex flex-col gap-3" style={{ padding: '18px 20px' }} data-testid="fee-billing-card">
      <span className="font-semibold text-[16px]">Phí giao dịch</span>
      <QueryState q={q} rows={2}>
        {(d) => (
          <>
            <div className="flex items-start gap-3">
              <span className="flex-shrink-0 pt-1"><Toggle on={d.billing} disabled={toggle.isPending} label="Thu phí giao dịch" onChange={(v) => toggle.mutate(v)} /></span>
              <div className="flex flex-col gap-0.5">
                <span className="text-[16px] font-semibold">Thu phí giao dịch</span>
                <span className="text-[14px]" style={{ color: T.ink2 }}>Tắt: mỗi đơn vẫn ghi phí theo gói nhưng chỉ để xem. Bật: phí của đơn mới thành nợ; gói Miễn phí nợ tới 1 triệu, hoặc gói trả phí quá hạn, thì hội tạm dừng nhận đơn mới. Bật khi điều khoản đã cập nhật và kế toán đã xác nhận.</span>
                <span className="text-[14px] font-semibold" role="status" style={{ color: d.billing ? T.tealText : T.ink3 }}>{d.billing ? 'Đang thu phí' : 'Đang tắt, phí chỉ tạm tính'}</span>
                {toggle.isError && <span className="text-[14px]" style={{ color: T.accentText }}>{errorMessage(toggle.error)}</span>}
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                ['Tạm tính tháng này', money(d.previewMonthMinor)],
                ['Đã ghi nợ tháng này', money(d.chargedMonthMinor)],
                ['Đã thu tháng này', money(d.paidMonthMinor)],
                ['Đang nợ', money(d.owedMinor)],
              ].map(([label, value]) => (
                <div key={label} className="rounded-xl px-3.5 py-3" style={{ background: T.bg }}>
                  <div className="muted text-[13px]">{label}</div>
                  <div className="serif text-[20px] font-extrabold">{value}</div>
                </div>
              ))}
            </div>
            {d.debtors.length > 0 && (
              <div className="flex flex-col">
                <span className="text-[14px] font-semibold pb-1">Hội nợ nhiều nhất{d.lockedCommunities ? ` · ${d.lockedCommunities} hội đang tạm dừng nhận đơn` : ''}</span>
                {d.debtors.map((x) => (
                  <div key={x.communityId} className="flex items-center gap-3 py-2.5 text-[14px]" style={{ borderTop: `1px solid ${T.line}` }}>
                    <Link to={`/${x.slug}`} className="flex-grow font-medium truncate">{x.name}</Link>
                    {x.locked && <span className="text-[13px] font-semibold" style={{ color: T.accentText }}>{x.lockReason === 'cap' ? 'Chạm trần' : 'Quá hạn'}</span>}
                    {x.dueAt && <span className="muted whitespace-nowrap">hạn {fmtDate(x.dueAt)}</span>}
                    <span className="font-semibold whitespace-nowrap">{money(x.owedMinor)}</span>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </QueryState>
    </div>
  );
}
