// Phí giao dịch Hội Mình của hội (kế hoạch 28/11/2026), ở trang Quản lý đơn hàng (/:slug/tien), cần quyền billing.manage.
// Công tắc thu phí tắt: chỉ ghi "tạm tính" để chủ hội biết trước. Bật: số đang nợ, hạn trả, hội có đang tạm dừng nhận đơn
// mới không, hoa hồng affiliate nền tảng sẽ được trừ vào, nút trả phí (POST /v1/checkout type platform_fee → /thanh-toan/:id).
import { useMutation, useQuery } from '@tanstack/react-query';
import { Button, T, money } from '@hoiminh/ui';
import { AlertTriangle, Receipt } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { QueryState } from '@/components/QueryState';
import { api, errorMessage } from '@/lib/api';
import { useShell } from '@/lib/community';
import { fmtDate } from '@/lib/format';

interface FeeEntry { id: string; orderId: string; title: string; reference: string; baseMinor: number; feeBps: number; amountMinor: number; status: 'preview' | 'owed' | 'paid'; settledBy: 'cash' | 'commission' | null; dueAt: string | null; paidAt: string | null; createdAt: string }
interface Fees { billing: boolean; planKey: string; feeBps: number; feeText: string; owedMinor: number; monthMinor: number; dueAt: string | null; locked: boolean; lockReason: 'cap' | 'overdue' | null; capMinor: number; earlyThresholdMinor: number; commissionAvailableMinor: number; entries: FeeEntry[] }

const STATUS: Record<FeeEntry['status'], string> = { preview: 'Tạm tính', owed: 'Đang nợ', paid: 'Đã trả' };

function EntryRow({ e }: { e: FeeEntry }) {
  const tone = e.status === 'owed' ? T.goldText : e.status === 'paid' ? T.tealText : T.ink3;
  return (
    <div className="flex items-start gap-3 px-5 py-3" style={{ borderTop: `1px solid ${T.line}` }}>
      <div className="flex-grow min-w-0">
        <div className="text-[15px] font-medium truncate">{e.title}</div>
        <div className="muted text-[13px]">{fmtDate(e.createdAt)} · đơn {money(e.baseMinor)} · {e.feeBps / 100}%</div>
      </div>
      <div className="text-right whitespace-nowrap">
        <div className="text-[15px] font-semibold">{money(e.amountMinor)}</div>
        <div className="text-[13px] font-semibold" style={{ color: tone }}>{STATUS[e.status]}{e.status === 'paid' && e.settledBy === 'commission' ? ' bằng hoa hồng' : ''}</div>
      </div>
    </div>
  );
}

export function FeeCard() {
  const shell = useShell();
  const navigate = useNavigate();
  const cid = shell.community.id;
  const q = useQuery({ queryKey: ['fees', cid], queryFn: () => api.get<Fees>(`/v1/communities/${cid}/fees`) });
  const pay = useMutation({
    mutationFn: () => api.post<{ orderId: string }>('/v1/checkout', { target: { type: 'platform_fee', communityId: cid } }),
    onSuccess: (r) => navigate(`/thanh-toan/${r.orderId}`),
  });
  return (
    <QueryState q={q} rows={1}>
      {(d) => (
        <section className="card overflow-hidden" aria-label="Phí giao dịch Hội Mình" data-testid="fee-card">
          <div className="flex items-start gap-3 px-5 py-4 flex-wrap">
            <Receipt size={20} className="flex-shrink-0 mt-0.5" aria-hidden="true" style={{ color: T.ink2 }} />
            <div className="flex-grow min-w-0">
              <div className="font-semibold text-[16px]">Phí giao dịch Hội Mình: {d.feeText} mỗi đơn</div>
              <div className="muted text-[14px]">
                {d.billing
                  ? d.planKey === 'free'
                    ? `Gói Miễn phí: phí cộng dồn, trả khi lên gói trả phí hoặc khi muốn. Nợ tới ${money(d.capMinor)} thì hội tạm dừng nhận đơn mới.`
                    : `Phí của tháng trả tới hết ngày 7 tháng sau; nợ vượt ${money(d.earlyThresholdMinor)} thì hạn còn 7 ngày. Gia hạn gói thì phí gộp vào cùng một lần trả.`
                  : 'Hội Mình chưa thu phí giao dịch. Số dưới đây là phí tạm tính để bạn biết trước.'}
              </div>
            </div>
          </div>
          {d.locked && (
            <div className="flex items-start gap-2.5 mx-5 mb-3 rounded-xl px-3.5 py-3 text-[15px]" role="alert" style={{ background: T.accentSoft, color: T.accentText }}>
              <AlertTriangle size={18} className="flex-shrink-0 mt-0.5" aria-hidden="true" />
              <span>{d.lockReason === 'cap' ? `Nợ phí đã chạm ${money(d.capMinor)}` : 'Phí đã quá hạn'}: hội đang tạm dừng nhận đơn mới. Thành viên đang có quyền vẫn dùng bình thường. Trả phí là mở lại ngay.</span>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3 px-5 pb-4">
            <div className="rounded-xl px-3.5 py-3" style={{ background: T.bg }}>
              <div className="muted text-[13px]">{d.billing ? 'Đang nợ' : 'Tạm tính tháng này'}</div>
              <div className="serif text-[22px] font-extrabold">{money(d.billing ? d.owedMinor : d.monthMinor)}</div>
              {d.billing && d.dueAt && d.owedMinor > 0 && <div className="muted text-[13px]">Hạn {fmtDate(d.dueAt)}</div>}
            </div>
            <div className="rounded-xl px-3.5 py-3" style={{ background: T.bg }}>
              <div className="muted text-[13px]">{d.billing ? 'Phí tháng này' : 'Hoa hồng nền tảng của bạn'}</div>
              <div className="serif text-[22px] font-extrabold">{money(d.billing ? d.monthMinor : d.commissionAvailableMinor)}</div>
              {d.billing && d.commissionAvailableMinor > 0 && <div className="muted text-[13px]">Hoa hồng {money(d.commissionAvailableMinor)} sẽ được trừ vào</div>}
            </div>
          </div>
          {d.billing && d.owedMinor > 0 && (
            <div className="flex items-center gap-3 px-5 pb-4 flex-wrap">
              <Button variant="dark" loading={pay.isPending} onClick={() => pay.mutate()}>Trả phí {money(d.owedMinor)}</Button>
              {pay.isError && <span className="text-[14px]" style={{ color: T.accentText }}>{errorMessage(pay.error)}</span>}
            </div>
          )}
          {d.entries.length > 0 && (
            <details>
              <summary className="px-5 py-3 text-[15px] font-semibold cursor-pointer" style={{ borderTop: `1px solid ${T.line}` }}>Phí của {d.entries.length} đơn gần đây</summary>
              {d.entries.map((e) => <EntryRow key={e.id} e={e} />)}
            </details>
          )}
        </section>
      )}
    </QueryState>
  );
}
