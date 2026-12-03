// Hệ thống · Hội (saCommunitiesMain): chip trạng thái, tìm kiếm, bảng hội (chủ hội, gói, thành viên, GMV 30 ngày, trạng thái) + khóa/mở/lưu trữ,
// ghim lên đầu trang Khám phá (chip "Đang ghim" xếp đúng thứ tự hiện ở Khám phá).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Chip, CommunityMark, T, money } from '@hoiminh/ui';
import { Download, Pin, PinOff, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { QueryState } from '@/components/QueryState';
import { api, errorMessage } from '@/lib/api';
import { saveBlob, toCsvBlob } from '@/lib/download';
import { daysUntil, fmtCount } from '@/lib/format';
import { SITE_HOST } from '@/lib/site';

interface Row { id: string; name: string; slug: string; logoMark: string; logoColor: string; logoUrl: string | null; status: string; memberCount: number; lockedReason: string | null; owner: { id: string; name: string; email: string }; planKey: string; planName: string; planEndsAt: string | null; needsPlan: boolean; gmv30Minor: number; planCycle: string | null; pinnedAt: string | null; discoverable: boolean }
interface List { items: Row[]; counts: Record<string, number> }
type Status = 'active' | 'draft' | 'archived' | 'locked' | 'reported' | 'pinned';
const STATUSES: Array<[Status, string]> = [['active', 'Hoạt động'], ['pinned', 'Đang ghim'], ['draft', 'Nháp'], ['archived', 'Lưu trữ'], ['locked', 'Bị khóa']];
/** /he-thong/ho-tro: cùng bảng nhưng mở sẵn hội bị báo cáo và hội đã khóa, là hai việc cần xử lý. */
const SUPPORT_STATUSES: Array<[Status, string]> = [['reported', 'Bị báo cáo'], ['locked', 'Bị khóa'], ['active', 'Hoạt động']];

/** Gói đang có hiệu lực của hội và chu kỳ đang trả. */
function planOf(r: Row): string { return r.needsPlan ? 'Chưa có gói' : r.planKey === 'free' ? r.planName : `${r.planName} · ${r.planCycle === 'yearly' ? '1 năm' : '3 tháng'}`; }
function stateOf(r: Row): [string, string] {
  if (r.status === 'locked') return ['Đã khóa', T.accentText];
  if (r.lockedReason && r.lockedReason !== 'plan_required') return ['Bị báo cáo', T.accentText];
  if (r.status === 'archived') return ['Lưu trữ', T.ink3];
  if (r.status === 'draft') return [r.lockedReason === 'plan_required' ? 'Chờ thanh toán gói' : 'Nháp', T.ink3];
  const d = r.planKey === 'free' ? null : daysUntil(r.planEndsAt);
  if (d !== null && d <= 7) return [`Gói còn ${Math.max(d, 0)} ngày`, T.goldText];
  return ['Hoạt động', T.teal];
}

export default function Page() {
  const qc = useQueryClient();
  const support = useLocation().pathname.endsWith('/ho-tro');
  const [status, setStatus] = useState<Status>(support ? 'reported' : 'active');
  const statuses = support ? SUPPORT_STATUSES : STATUSES;
  // Nhận từ khóa từ ô lệnh trên header quản trị (?q=...), kể cả khi đang đứng sẵn ở trang này.
  const [params] = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  useEffect(() => { const next = params.get('q'); if (next !== null) setQ(next); }, [params]);
  const list = useQuery({ queryKey: ['admin', 'communities', status, q], queryFn: () => api.get<List>(`/v1/admin/communities?status=${status}${q ? `&q=${encodeURIComponent(q)}` : ''}`) });
  const act = useMutation({ mutationFn: (p: { id: string; action: 'lock' | 'unlock' | 'archive'; reason: string }) => api.post(`/v1/admin/communities/${p.id}/action`, { action: p.action, reason: p.reason }), onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin'] }) });
  // Ghim lên đầu Khám phá. Hội đang ẩn (chưa hoạt động hoặc chủ hội tắt hiện ở Khám phá) vẫn ghim được, kèm lời báo.
  const [pinNote, setPinNote] = useState('');
  const pin = useMutation({
    mutationFn: (p: { r: Row; pinned: boolean }) => api.post<{ pinnedAt: string | null; visible: boolean }>(`/v1/admin/communities/${p.r.id}/pin`, { pinned: p.pinned }),
    onSuccess: (res, p) => {
      setPinNote(!p.pinned ? `Đã bỏ ghim ${p.r.name}.` : res.visible ? `Đã ghim ${p.r.name} lên đầu Khám phá. Khách chưa đăng nhập thấy thứ tự mới sau khoảng 1 phút.` : `Đã ghim ${p.r.name}, nhưng hội đang ẩn khỏi Khám phá nên chưa hiện. Hội hiện lại là lên đầu ngay.`);
      void qc.invalidateQueries({ queryKey: ['admin'] });
    },
  });
  const doAct = (r: Row, action: 'lock' | 'unlock' | 'archive') => { const reason = action === 'unlock' ? '' : window.prompt(action === 'lock' ? 'Lý do khóa hội:' : 'Lý do lưu trữ:') ?? ''; if (action !== 'unlock' && !reason) return; act.mutate({ id: r.id, action, reason }); };
  const cols = '2.2fr 1.4fr 0.8fr 0.9fr 1.1fr 1fr 1.6fr';
  const exportCsv = () => { const rows = list.data?.items ?? []; saveBlob(toCsvBlob([['Hội', 'Đường dẫn', 'Chủ hội', 'Email', 'Gói', 'Thành viên', 'GMV 30 ngày', 'Trạng thái'], ...rows.map((r) => [r.name, r.slug, r.owner.name, r.owner.email, planOf(r), String(r.memberCount), String(r.gmv30Minor), stateOf(r)[0]])]), `hoi-${status}.csv`); };
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3 flex-wrap">
        <h1 className="serif m-0 text-[28px] font-extrabold">{support ? 'Hỗ trợ và khiếu nại' : 'Hội'}</h1>
        <div className="flex gap-2 flex-wrap md:ml-3">{statuses.map(([k, l]) => <Chip key={k} on={status === k} onClick={() => setStatus(k)}>{l} · {list.data?.counts[k] ?? 0}</Chip>)}</div>
        <span className="flex-grow" />
        <button type="button" className="btn btn-ghost btn-sm" onClick={exportCsv} disabled={!list.data}><Download size={14} />Xuất CSV</button>
      </div>
      <div className="input" style={{ width: 380, maxWidth: '100%' }}><Search size={18} style={{ color: T.ink3 }} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm theo tên hội, đường dẫn, chủ hội…" className="flex-grow min-w-0" /></div>
      {act.isError && <div className="text-[13px]" style={{ color: T.accentText }}>{errorMessage(act.error)}</div>}
      {pin.isError && <div className="text-[14px]" style={{ color: T.accentText }}>{errorMessage(pin.error)}</div>}
      {pinNote && !pin.isError && <div role="status" className="text-[14px] rounded-[10px] px-3 py-2" style={{ background: T.goldSoft, color: T.goldText, width: 'fit-content' }}>{pinNote}</div>}
      <QueryState q={list} rows={5} isEmpty={(d) => d.items.length === 0} empty={{ title: 'Không có hội nào', hint: 'Đổi bộ lọc hoặc từ khóa' }}>
        {(d) => (
          <div className="card overflow-hidden table-scroll">
            <div className="grid gap-3 px-5 py-3" style={{ gridTemplateColumns: cols, minWidth: 960 }}>{['Hội', 'Chủ hội', 'Gói', 'Thành viên', 'GMV 30 ngày', 'Trạng thái', ''].map((h, i) => <span key={i} className="th">{h}</span>)}</div>
            {d.items.map((r) => { const [st, color] = stateOf(r); const plan = planOf(r); return (
              <div key={r.id} className="grid gap-3 items-center px-5 py-3 text-[13px]" style={{ gridTemplateColumns: cols, minWidth: 960, borderTop: `1px solid ${T.line}` }}>
                <div className="flex items-center gap-2.5 min-w-0"><CommunityMark mark={r.logoMark} color={r.logoColor} url={r.logoUrl} size={34} radius={9} /><div className="min-w-0"><div className="font-semibold truncate">{r.name}</div><div className="muted text-[12px] truncate">{SITE_HOST}/{r.slug}</div>{r.pinnedAt && <div className="flex items-center gap-1 text-[12px] font-semibold" style={{ color: T.goldText }}><Pin size={12} aria-hidden="true" />Đang ghim{r.status === 'active' && r.discoverable ? '' : ', chưa hiện ở Khám phá'}</div>}</div></div>
                <span className="truncate">{r.owner.name}</span>
                <span className="tag" style={{ background: r.planKey === 'free' ? T.bg : T.goldSoft, color: r.planKey === 'free' ? T.ink2 : T.goldText, width: 'fit-content' }}>{plan}</span>
                <span>{fmtCount(r.memberCount)}</span>
                <span className="font-semibold">{money(r.gmv30Minor)}</span>
                <span className="font-semibold" style={{ color }}>{st}</span>
                <div className="flex gap-1.5 justify-end flex-wrap">
                  <Link to={`/${r.slug}`} className="btn btn-ghost btn-sm">Xem</Link>
                  {r.pinnedAt
                    ? <button type="button" className="btn btn-ghost btn-sm" disabled={pin.isPending} onClick={() => pin.mutate({ r, pinned: false })} aria-label={`Bỏ ghim ${r.name}`}><PinOff size={14} />Bỏ ghim</button>
                    : r.status === 'active' && <button type="button" className="btn btn-ghost btn-sm" disabled={pin.isPending} onClick={() => pin.mutate({ r, pinned: true })} aria-label={`Ghim ${r.name} lên Khám phá`} title="Ghim lên đầu trang Khám phá"><Pin size={14} />Ghim</button>}
                  {r.status === 'locked' ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => doAct(r, 'unlock')}>Mở khóa</button> : r.status !== 'archived' && <button type="button" className="btn btn-ghost btn-sm" style={{ color: T.accentText }} onClick={() => doAct(r, 'lock')}>Khóa</button>}
                  {r.status !== 'archived' && <button type="button" className="btn btn-ghost btn-sm" onClick={() => doAct(r, 'archive')}>Lưu trữ</button>}
                </div>
              </div>
            ); })}
          </div>
        )}
      </QueryState>
    </div>
  );
}
