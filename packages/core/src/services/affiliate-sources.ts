// Báo cáo affiliate theo nguồn traffic (chủ dự án yêu cầu ngày 27/11/2026): mỗi nguồn (Facebook, Zalo, trong Hội Mình...)
// có bao nhiêu lượt bấm, bao nhiêu đơn, doanh số, hoa hồng, đơn bị hoàn. Ba nơi xem:
//   1. Cộng sự: nguồn của chính mình trong một chương trình (Tài khoản · Affiliate).
//   2. Chủ hội: nguồn của cả chương trình affiliate của hội (Cài đặt · Affiliate).
//   3. Quản trị: nguồn của chương trình nền tảng và từng chỗ đặt link của Hội Mình (Hệ thống · Affiliate nền tảng).
// Nguồn được ghi lúc bấm và chép vào đơn lúc tạo hoa hồng (xem affiliate-links.ts clickSourceFields, affiliate.ts sourceClickFor).
// Lượt bấm và đơn trước bản 1.62.0 chưa có nguồn, được tính vào "Nguồn khác".
import { trafficSourceLabel, TRAFFIC_SOURCES, type TrafficSource } from '@hoiminh/contracts';
import { and, eq, sql, type SQL } from 'drizzle-orm';
import { affiliateAccounts, affiliatePrograms } from '@hoiminh/db';
import type { Ctx } from '../context';
import { forbidden, notFound } from '../errors';
import { raw } from '../lib/db';
import { requireCommunityPermission, requireUser } from '../permissions';

/** Số ngày mặc định của báo cáo; giới hạn để truy vấn không quét cả lịch sử. */
export const SOURCE_REPORT_DAYS = 30;
const MAX_DAYS = 365;

export interface SourceRow {
  source: TrafficSource;
  label: string;
  clicks: number;
  orders: number;
  revenueMinor: number;
  commissionMinor: number;
  refunds: number;
}

export interface PlacementRow {
  placement: string;
  clicks: number;
  orders: number;
  revenueMinor: number;
  commissionMinor: number;
}

export interface SourceReport {
  days: number;
  rows: SourceRow[];
  totals: Omit<SourceRow, 'source' | 'label'>;
}

const num = (v: unknown) => Number(v ?? 0);
const daysOf = (days: number | undefined) => Math.min(MAX_DAYS, Math.max(1, Math.round(days ?? SOURCE_REPORT_DAYS)));
/** Giá trị đã lưu ngoài danh sách (dòng cũ null, giá trị lạ) gộp vào "Nguồn khác". */
const sourceOf = (v: unknown): TrafficSource => ((TRAFFIC_SOURCES as readonly string[]).includes(String(v)) ? (v as TrafficSource) : 'other');

/**
 * Gộp số liệu theo nguồn cho một phạm vi. `clickScope` lọc bảng affiliate_clicks (bí danh `c`), `convScope` lọc bảng
 * affiliate_conversions (bí danh `v`). Đơn là conversion có order_id (bỏ dòng đăng ký); đơn bị hoàn là conversion `reversed`.
 * Hoa hồng tính các khoản chưa bị đảo (pending, available, paid).
 */
async function breakdown(ctx: Ctx, clickScope: SQL, convScope: SQL, days: number): Promise<SourceReport> {
  const since = new Date(ctx.now().getTime() - days * 86_400_000);
  const clicks = await raw<{ source: string | null; n: number }>(ctx.db, sql`
    select c.source, count(*)::int as n from affiliate_clicks c
    join affiliate_accounts a on a.id = c.affiliate_account_id
    where ${clickScope} and c.clicked_at >= ${since}
    group by c.source`);
  const convs = await raw<{ source: string | null; orders: number; refunds: number; revenue: string; commission: string }>(ctx.db, sql`
    select v.source,
      count(*) filter (where v.status <> 'reversed')::int as orders,
      count(*) filter (where v.status = 'reversed')::int as refunds,
      coalesce(sum(v.gross_minor) filter (where v.status <> 'reversed'), 0)::bigint as revenue,
      coalesce(sum(m.amount), 0)::bigint as commission
    from affiliate_conversions v
    left join lateral (select sum(amount_minor) as amount from affiliate_commissions where conversion_id = v.id and status <> 'reversed') m on true
    where ${convScope} and v.order_id is not null and v.converted_at >= ${since}
    group by v.source`);
  const by = new Map<TrafficSource, SourceRow>();
  const row = (s: TrafficSource) => {
    let r = by.get(s);
    if (!r) by.set(s, (r = { source: s, label: trafficSourceLabel(s), clicks: 0, orders: 0, revenueMinor: 0, commissionMinor: 0, refunds: 0 }));
    return r;
  };
  for (const c of clicks) row(sourceOf(c.source)).clicks += num(c.n);
  for (const v of convs) {
    const r = row(sourceOf(v.source));
    r.orders += num(v.orders);
    r.refunds += num(v.refunds);
    r.revenueMinor += num(v.revenue);
    r.commissionMinor += num(v.commission);
  }
  // Nguồn ra tiền nhiều đứng trước, rồi tới nguồn có nhiều lượt bấm; thứ tự cố định của danh sách khi bằng nhau.
  const rows = [...by.values()].sort((a, b) => b.revenueMinor - a.revenueMinor || b.clicks - a.clicks || TRAFFIC_SOURCES.indexOf(a.source) - TRAFFIC_SOURCES.indexOf(b.source));
  const totals = rows.reduce((t, r) => ({ clicks: t.clicks + r.clicks, orders: t.orders + r.orders, revenueMinor: t.revenueMinor + r.revenueMinor, commissionMinor: t.commissionMinor + r.commissionMinor, refunds: t.refunds + r.refunds }), { clicks: 0, orders: 0, revenueMinor: 0, commissionMinor: 0, refunds: 0 });
  return { days, rows, totals };
}

/** Cộng sự xem nguồn của chính mình trong một chương trình. Chưa có ví trong chương trình đó thì báo cáo rỗng. */
export async function mySources(ctx: Ctx, programId: string, q: { days?: number } = {}): Promise<SourceReport> {
  const userId = requireUser(ctx);
  const acc = await ctx.db.query.affiliateAccounts.findFirst({ where: and(eq(affiliateAccounts.userId, userId), eq(affiliateAccounts.programId, programId)), columns: { id: true } });
  const days = daysOf(q.days);
  if (!acc) return { days, rows: [], totals: { clicks: 0, orders: 0, revenueMinor: 0, commissionMinor: 0, refunds: 0 } };
  return breakdown(ctx, sql`c.affiliate_account_id = ${acc.id}`, sql`v.affiliate_account_id = ${acc.id}`, days);
}

/** Chủ hội xem nguồn của cả chương trình affiliate của hội. */
export async function programSources(ctx: Ctx, communityId: string, q: { days?: number } = {}): Promise<SourceReport> {
  await requireCommunityPermission(ctx, communityId, 'affiliates.manage');
  const program = await ctx.db.query.affiliatePrograms.findFirst({ where: eq(affiliatePrograms.communityId, communityId), columns: { id: true } });
  if (!program) throw notFound('Chưa có chương trình affiliate');
  return breakdown(ctx, sql`a.program_id = ${program.id}`, sql`v.program_id = ${program.id}`, daysOf(q.days));
}

/**
 * Quản trị hệ thống: nguồn của chương trình nền tảng, và hiệu quả từng chỗ đặt link của Hội Mình (tham số `pl`) trên
 * mọi chương trình, vì link Hội Mình đặt có thể dẫn tới sản phẩm của bất kỳ hội nào.
 */
export async function platformSources(ctx: Ctx, q: { days?: number } = {}): Promise<SourceReport & { placements: PlacementRow[] }> {
  if (ctx.actor.type !== 'user' || !ctx.actor.isSuperAdmin) throw forbidden();
  const program = await ctx.db.query.affiliatePrograms.findFirst({ where: eq(affiliatePrograms.scopeType, 'platform'), columns: { id: true } });
  const days = daysOf(q.days);
  const report = program ? await breakdown(ctx, sql`a.program_id = ${program.id}`, sql`v.program_id = ${program.id}`, days) : { days, rows: [], totals: { clicks: 0, orders: 0, revenueMinor: 0, commissionMinor: 0, refunds: 0 } };
  const since = new Date(ctx.now().getTime() - days * 86_400_000);
  const clicks = await raw<{ placement: string; n: number }>(ctx.db, sql`
    select placement, count(*)::int as n from affiliate_clicks where placement is not null and clicked_at >= ${since} group by placement`);
  const convs = await raw<{ placement: string; orders: number; revenue: string; commission: string }>(ctx.db, sql`
    select v.placement, count(*)::int as orders, coalesce(sum(v.gross_minor), 0)::bigint as revenue,
      coalesce(sum(m.amount), 0)::bigint as commission
    from affiliate_conversions v
    left join lateral (select sum(amount_minor) as amount from affiliate_commissions where conversion_id = v.id and status <> 'reversed') m on true
    where v.placement is not null and v.order_id is not null and v.status <> 'reversed' and v.converted_at >= ${since}
    group by v.placement`);
  const by = new Map<string, PlacementRow>();
  const row = (p: string) => {
    let r = by.get(p);
    if (!r) by.set(p, (r = { placement: p, clicks: 0, orders: 0, revenueMinor: 0, commissionMinor: 0 }));
    return r;
  };
  for (const c of clicks) row(c.placement).clicks += num(c.n);
  for (const v of convs) {
    const r = row(v.placement);
    r.orders += num(v.orders);
    r.revenueMinor += num(v.revenue);
    r.commissionMinor += num(v.commission);
  }
  const placements = [...by.values()].sort((a, b) => b.revenueMinor - a.revenueMinor || b.clicks - a.clicks || a.placement.localeCompare(b.placement));
  return { ...report, placements };
}
