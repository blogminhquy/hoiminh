// Báo cáo affiliate theo nguồn traffic (Facebook, Zalo, trong Hội Mình...): dùng chung ở Tài khoản · Affiliate (cộng sự),
// Cài đặt · Affiliate (chủ hội) và Hệ thống · Affiliate nền tảng (kèm từng chỗ đặt link của Hội Mình). Mỗi nguồn một dòng
// gọn (tên, lượt bấm, đơn ở trái; doanh số, hoa hồng ở phải) để điện thoại không phải kéo ngang.
import { useQuery } from '@tanstack/react-query';
import { T, money } from '@hoiminh/ui';
import { useState } from 'react';
import { QueryState } from '@/components/QueryState';
import { api } from '@/lib/api';

export interface SourceRow { source: string; label: string; clicks: number; orders: number; revenueMinor: number; commissionMinor: number; refunds: number }
export interface PlacementRow { placement: string; clicks: number; orders: number; revenueMinor: number; commissionMinor: number }
export interface SourceReportData { days: number; rows: SourceRow[]; totals: Omit<SourceRow, 'source' | 'label'>; placements?: PlacementRow[] }

const PERIODS = [7, 30, 90] as const;
const num = (n: number) => n.toLocaleString('vi-VN');
/** Tỷ lệ mua trên lượt bấm, làm tròn một chữ số; chưa có lượt bấm thì không ghi. */
const rate = (orders: number, clicks: number) => (clicks > 0 ? `${(Math.round((orders / clicks) * 1000) / 10).toLocaleString('vi-VN')}%` : null);

function Line({ name, clicks, orders, refunds, revenueMinor, commissionMinor, share, commissionLabel }: { name: string; clicks: number; orders: number; refunds?: number; revenueMinor: number; commissionMinor: number; share: number; commissionLabel: string }) {
  const r = rate(orders, clicks);
  return (
    <div className="flex flex-col gap-1.5 px-5 py-3" style={{ borderTop: `1px solid ${T.line}` }} data-testid="source-row">
      <div className="flex items-start gap-3">
        <div className="flex-grow min-w-0">
          <div className="font-semibold text-[15px] truncate">{name}</div>
          <div className="muted text-[13px]">
            {num(clicks)} lượt bấm · {num(orders)} đơn{r ? ` · ${r} mua` : ''}{refunds ? ` · ${num(refunds)} hoàn` : ''}
          </div>
        </div>
        <div className="text-right whitespace-nowrap">
          <div className="font-semibold text-[15px]">{money(revenueMinor)}</div>
          <div className="muted text-[13px]">{commissionLabel} {money(commissionMinor)}</div>
        </div>
      </div>
      <div className="h-1.5 rounded-full overflow-hidden" style={{ background: T.line }} aria-hidden="true">
        <div className="h-full rounded-full" style={{ width: `${Math.max(share, clicks || orders ? 2 : 0)}%`, background: T.primary }} />
      </div>
    </div>
  );
}

/**
 * `url`: API trả về SourceReportData (nhận `?days=`). `commissionLabel`: chữ trước số hoa hồng ("Hoa hồng", hoặc "Trả affiliate"
 * ở trang của chủ hội). Có `placements` (trang quản trị) thì hiện thêm bảng từng chỗ đặt link của Hội Mình.
 */
export function SourceReport({ url, queryKey, title, hint, commissionLabel = 'Hoa hồng' }: { url: string; queryKey: unknown[]; title: string; hint: string; commissionLabel?: string }) {
  const [days, setDays] = useState<number>(30);
  const q = useQuery({ queryKey: [...queryKey, 'sources', days], queryFn: () => api.get<SourceReportData>(`${url}?days=${days}`) });
  return (
    <div className="card overflow-hidden" data-testid="source-report">
      <div className="flex items-start gap-3 px-5 py-3.5 flex-wrap">
        <div className="flex-grow min-w-0">
          <div className="font-semibold text-[16px]">{title}</div>
          <div className="muted text-[13px]">{hint}</div>
        </div>
        <div className="flex gap-1.5" role="group" aria-label="Khoảng thời gian">
          {PERIODS.map((d) => (
            <button key={d} type="button" className="btn btn-sm" aria-pressed={days === d} onClick={() => setDays(d)} style={days === d ? { background: T.primary, color: T.onPrimary, borderColor: T.primary } : undefined}>
              {d} ngày
            </button>
          ))}
        </div>
      </div>
      <QueryState q={q} rows={3}>
        {(d) => {
          const top = Math.max(1, ...d.rows.map((r) => r.clicks));
          const topPlacement = Math.max(1, ...(d.placements ?? []).map((p) => p.clicks));
          return (
            <>
              {d.rows.length === 0 && <div className="muted text-[14px] px-5 pb-4">Chưa có lượt bấm nào trong {d.days} ngày qua.</div>}
              {d.rows.map((r) => <Line key={r.source} name={r.label} clicks={r.clicks} orders={r.orders} refunds={r.refunds} revenueMinor={r.revenueMinor} commissionMinor={r.commissionMinor} share={(r.clicks / top) * 100} commissionLabel={commissionLabel} />)}
              {d.rows.length > 0 && (
                <div className="flex items-center gap-3 px-5 py-3 text-[14px]" style={{ borderTop: `1px solid ${T.line}`, background: T.bg }}>
                  <span className="flex-grow font-semibold">Tổng {d.days} ngày</span>
                  <span className="muted whitespace-nowrap">{num(d.totals.clicks)} lượt bấm · {num(d.totals.orders)} đơn</span>
                  <span className="font-semibold whitespace-nowrap">{money(d.totals.revenueMinor)}</span>
                </div>
              )}
              {d.placements && (
                <>
                  <div className="px-5 pt-4 pb-1" style={{ borderTop: `1px solid ${T.line}` }}>
                    <div className="font-semibold text-[15px]">Chỗ đặt link của Hội Mình</div>
                    <div className="muted text-[13px]">Link có tham số <code>pl</code>, trên mọi hội. Mỗi chỗ đặt một mã, ví dụ <code>pl=kham-pha.the-1</code>.</div>
                  </div>
                  {d.placements.length === 0 && <div className="muted text-[14px] px-5 pb-4">Chưa có lượt bấm nào từ chỗ đặt link của Hội Mình.</div>}
                  {d.placements.map((p) => <Line key={p.placement} name={p.placement} clicks={p.clicks} orders={p.orders} revenueMinor={p.revenueMinor} commissionMinor={p.commissionMinor} share={(p.clicks / topPlacement) * 100} commissionLabel={commissionLabel} />)}
                </>
              )}
            </>
          );
        }}
      </QueryState>
    </div>
  );
}
