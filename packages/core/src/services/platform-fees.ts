// Phí giao dịch của Hội Mình (kế hoạch 28/11/2026). Mỗi đơn đã trả của một hội ghi một dòng phí theo gói của hội lúc đó
// (Miễn phí 10%, Chuyên nghiệp 5%, Không giới hạn 3%), tính trên toàn bộ tiền đơn. Đơn bị hoàn thì phí giữ nguyên.
//
// Công tắc `transaction_fee_billing` (mặc định tắt): tắt thì phí chỉ ghi để xem ("tạm tính"), không thành nợ. Bật thì:
//   - Gói Miễn phí: phí cộng dồn, không có hạn. Trả khi lên gói trả phí (gộp vào đơn mua gói) hoặc khi muốn. Nợ chạm trần
//     (BUSINESS.feeDebtCapMinor, 1 triệu) thì hội tạm dừng nhận đơn mới cho tới khi trả hoặc lên gói.
//   - Gói trả phí: phí của một tháng hạn trả tới hết ngày 7 tháng sau; nợ vượt ngưỡng thu sớm (2 triệu) thì hạn còn 7 ngày.
//     Quá hạn mà chưa trả thì tạm dừng nhận đơn mới. Gia hạn hay nâng gói thì nợ phí gộp vào cùng một đơn.
//   - Hoa hồng affiliate nền tảng đã qua thời gian giữ của chủ hội tự trừ vào nợ phí trước (từng dòng, cũ trước), phần còn lại trả
//     bằng chuyển khoản qua cổng của Hội Mình. Hoa hồng affiliate nền tảng chỉ tính trên tiền gói, không tính trên phí.
// Thành viên đang có quyền vẫn dùng bình thường khi hội tạm dừng nhận đơn; chỉ chặn đơn mới.
import { BUSINESS } from '@hoiminh/config';
import { planFeeOf, planFeeText } from '@hoiminh/contracts';
import { and, asc, desc, eq, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { affiliateAccounts, communities, orders, platformFeeEntries, workspaces } from '@hoiminh/db';
import type { Ctx } from '../context';
import { AppError } from '../errors';
import { raw } from '../lib/db';
import { requireCommunityPermission, requireSuperAdmin } from '../permissions';
import { ledgerEntry, walletBalance } from './affiliate';
import { platformProgram } from './affiliate-links';
import { audit } from './audit';
import { FLAG, isEnabled } from './feature-flags';
import { notify } from './notifications';
import { communityPlan } from './plans';

type Entry = typeof platformFeeEntries.$inferSelect;
const VN_OFFSET_MS = 7 * 3_600_000;
const DAY_MS = 86_400_000;

/** Đang thu phí giao dịch thật (công tắc bật) hay chỉ ghi để xem. */
export async function feeBillingEnabled(ctx: Ctx): Promise<boolean> {
  return isEnabled(ctx, FLAG.feeBilling);
}

/** Hạn trả phí của một đơn ghi lúc `at`: hết ngày 7 (giờ Việt Nam) của tháng sau. */
export function feeDueDate(at: Date): Date {
  const vn = new Date(at.getTime() + VN_OFFSET_MS);
  const endOfDueDayVn = Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth() + 1, BUSINESS.feeDueDayOfMonth, 23, 59, 59, 999);
  return new Date(endOfDueDayVn - VN_OFFSET_MS);
}

/** Đầu tháng hiện tại theo giờ Việt Nam, để tính "phí tháng này". */
function monthStart(now: Date): Date {
  const vn = new Date(now.getTime() + VN_OFFSET_MS);
  return new Date(Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth(), 1) - VN_OFFSET_MS);
}

async function ownerOf(ctx: Ctx, communityId: string): Promise<{ userId: string; workspaceId: string; name: string; slug: string } | null> {
  const [r] = await ctx.db.select({ userId: workspaces.ownerUserId, workspaceId: communities.workspaceId, name: communities.name, slug: communities.slug }).from(communities).innerJoin(workspaces, eq(workspaces.id, communities.workspaceId)).where(eq(communities.id, communityId)).limit(1);
  return r ?? null;
}

const sumOwed = async (ctx: Ctx, communityId: string) => {
  const [r] = await raw<{ owed: string }>(ctx.db, sql`select coalesce(sum(amount_minor), 0)::bigint as owed from platform_fee_entries where community_id = ${communityId} and status = 'owed'`);
  return Number(r?.owed ?? 0);
};

/**
 * Ghi phí cho một đơn vừa trả của hội (gói thành viên, sản phẩm). Gọi từ sự kiện payment.succeeded; mỗi đơn một dòng, gọi lại
 * không ghi thêm. Đơn của gói Hội Mình (không gắn hội) và đơn 0đ không có phí. Lỗi ở đây không được làm hỏng việc mở quyền
 * cho người mua, nên nơi gọi bắt lỗi.
 */
export async function recordFeeForOrder(ctx: Ctx, orderId: string): Promise<Entry | null> {
  const order = await ctx.db.query.orders.findFirst({ where: eq(orders.id, orderId) });
  if (!order || !order.communityId || !order.workspaceId || order.status !== 'paid' || order.targetType === 'platform' || order.totalMinor <= 0) return null;
  const plan = await communityPlan(ctx, order.communityId);
  const amount = planFeeOf(order.totalMinor, plan.feeBps);
  if (amount <= 0) return null;
  const billing = await feeBillingEnabled(ctx);
  const now = ctx.now();
  const before = billing ? await sumOwed(ctx, order.communityId) : 0;
  const [row] = await ctx.db.insert(platformFeeEntries).values({
    communityId: order.communityId, workspaceId: order.workspaceId, orderId: order.id, planKey: plan.key, feeBps: plan.feeBps, baseMinor: order.totalMinor, amountMinor: amount,
    status: billing ? 'owed' : 'preview', dueAt: billing && plan.key !== 'free' ? feeDueDate(now) : null, createdAt: now,
  }).onConflictDoNothing().returning();
  if (!row || !billing) return row ?? null;
  const after = before + amount;
  const owner = await ownerOf(ctx, order.communityId);
  if (plan.key === 'free') {
    // Chạm trần nợ của gói Miễn phí: báo chủ hội một lần, lúc vượt.
    if (before < BUSINESS.feeDebtCapMinor && after >= BUSINESS.feeDebtCapMinor && owner) {
      await notify(ctx, { userId: owner.userId, communityId: order.communityId, kind: 'fees.cap_reached', category: 'payment', title: `Phí giao dịch đã chạm ${planFeeMoney(BUSINESS.feeDebtCapMinor)}: hội tạm dừng nhận đơn mới`, body: 'Trả phí hoặc lên gói trả phí để mở lại. Thành viên đang có quyền vẫn dùng bình thường.', link: `/${owner.slug}/tien`, actionLabel: 'Trả phí' });
    }
  } else if (before < BUSINESS.feeEarlyThresholdMinor && after >= BUSINESS.feeEarlyThresholdMinor) {
    // Vượt ngưỡng thu sớm: hạn của mọi dòng đang nợ còn 7 ngày (dòng nào hạn sớm hơn thì giữ).
    const early = new Date(now.getTime() + BUSINESS.feeEarlyDueDays * DAY_MS);
    await ctx.db.update(platformFeeEntries).set({ dueAt: early }).where(and(eq(platformFeeEntries.communityId, order.communityId), eq(platformFeeEntries.status, 'owed'), or(isNull(platformFeeEntries.dueAt), sql`${platformFeeEntries.dueAt} > ${early}`)));
    if (owner) await notify(ctx, { userId: owner.userId, communityId: order.communityId, kind: 'fees.early_due', category: 'payment', title: `Phí giao dịch đã vượt ${planFeeMoney(BUSINESS.feeEarlyThresholdMinor)}: trả trước ${early.toLocaleDateString('vi-VN', { timeZone: BUSINESS.defaultTimezone })}`, body: 'Hội bán tốt nên phí đến hạn sớm hơn ngày 7 tháng sau.', link: `/${owner.slug}/tien`, actionLabel: 'Trả phí' });
  }
  return row;
}

const planFeeMoney = (n: number) => `${n.toLocaleString('vi-VN')}đ`;

export interface FeeStatus {
  /** Đang thu thật hay chỉ tạm tính. */
  billing: boolean;
  planKey: string;
  feeBps: number;
  feeText: string;
  /** Nợ phí (chỉ có khi đang thu thật). */
  owedMinor: number;
  /** Phí của tháng này theo giờ Việt Nam: tạm tính (công tắc tắt) và đã ghi nợ hay đã trả (công tắc bật). */
  monthMinor: number;
  /** Hạn sớm nhất của các dòng đang nợ (gói trả phí); gói Miễn phí không có hạn. */
  dueAt: Date | null;
  /** Hội đang tạm dừng nhận đơn mới vì nợ phí, và vì sao. */
  locked: boolean;
  lockReason: 'cap' | 'overdue' | null;
  capMinor: number;
  earlyThresholdMinor: number;
  /** Hoa hồng affiliate nền tảng của chủ hội đã qua thời gian giữ, sẽ được trừ vào nợ phí. */
  commissionAvailableMinor: number;
}

async function platformAccountOf(ctx: Ctx, userId: string) {
  const program = await platformProgram(ctx);
  return ctx.db.query.affiliateAccounts.findFirst({ where: and(eq(affiliateAccounts.userId, userId), eq(affiliateAccounts.programId, program.id)), columns: { id: true } });
}

/** Tình trạng phí của một hội (không kiểm quyền: nơi gọi tự kiểm). */
export async function feeStatus(ctx: Ctx, communityId: string): Promise<FeeStatus> {
  const [plan, billing, owner] = await Promise.all([communityPlan(ctx, communityId), feeBillingEnabled(ctx), ownerOf(ctx, communityId)]);
  const now = ctx.now();
  const [r] = await raw<{ owed: string; month: string; due: Date | string | null }>(ctx.db, sql`
    select coalesce(sum(amount_minor) filter (where status = 'owed'), 0)::bigint as owed,
      coalesce(sum(amount_minor) filter (where created_at >= ${monthStart(now)}), 0)::bigint as month,
      min(due_at) filter (where status = 'owed') as due
    from platform_fee_entries where community_id = ${communityId}`);
  const owedMinor = billing ? Number(r?.owed ?? 0) : 0;
  const dueAt = billing && r?.due ? new Date(r.due) : null;
  let lockReason: FeeStatus['lockReason'] = null;
  if (billing && owedMinor > 0) {
    if (plan.key === 'free' && owedMinor >= BUSINESS.feeDebtCapMinor) lockReason = 'cap';
    else if (plan.key !== 'free' && dueAt && dueAt.getTime() < now.getTime()) lockReason = 'overdue';
  }
  const acc = owner ? await platformAccountOf(ctx, owner.userId) : null;
  const commissionAvailableMinor = acc ? Math.max(0, (await walletBalance(ctx, acc.id)).available) : 0;
  return { billing, planKey: plan.key, feeBps: plan.feeBps, feeText: planFeeText(plan.feeBps), owedMinor, monthMinor: Number(r?.month ?? 0), dueAt, locked: lockReason !== null, lockReason, capMinor: BUSINESS.feeDebtCapMinor, earlyThresholdMinor: BUSINESS.feeEarlyThresholdMinor, commissionAvailableMinor };
}

/** Chặn đơn mới của một hội đang tạm dừng vì nợ phí. Người mua không cần biết lý do là nợ phí của chủ hội. */
export async function assertSalesOpen(ctx: Ctx, communityId: string): Promise<void> {
  if (!(await feeBillingEnabled(ctx))) return;
  if ((await feeStatus(ctx, communityId)).locked) throw new AppError('invalid_state', 'Hội đang tạm dừng nhận đơn mới. Bạn quay lại sau nhé.', undefined, { reason: 'sales_paused', communityId });
}

/** Các dòng đang nợ chưa nằm trong một đơn trả phí còn chờ thanh toán, cũ trước. */
async function payableEntries(ctx: Ctx, communityId: string): Promise<Entry[]> {
  const rows = await ctx.db.query.platformFeeEntries.findMany({ where: and(eq(platformFeeEntries.communityId, communityId), eq(platformFeeEntries.status, 'owed')), orderBy: [asc(platformFeeEntries.createdAt), asc(platformFeeEntries.id)] });
  const pendingIds = [...new Set(rows.map((r) => r.settlementOrderId).filter((x): x is string => Boolean(x)))];
  if (!pendingIds.length) return rows;
  const pending = await ctx.db.query.orders.findMany({ where: and(inArray(orders.id, pendingIds), eq(orders.status, 'pending')), columns: { id: true, expiresAt: true } });
  const live = new Set(pending.filter((o) => !o.expiresAt || o.expiresAt.getTime() > ctx.now().getTime()).map((o) => o.id));
  return rows.filter((r) => !r.settlementOrderId || !live.has(r.settlementOrderId));
}

/**
 * Trừ hoa hồng affiliate nền tảng đã qua thời gian giữ của chủ hội vào nợ phí: từng dòng, cũ trước, dòng nào hoa hồng còn đủ
 * thì trả trọn dòng đó (không trả lẻ một dòng). Ghi hai chiều: ví affiliate có bút toán trừ, dòng phí ghi trả bằng hoa hồng.
 * Trả về số tiền đã trừ.
 */
export async function applyCommissionToFees(ctx: Ctx, communityId: string): Promise<number> {
  if (!(await feeBillingEnabled(ctx))) return 0;
  const owner = await ownerOf(ctx, communityId);
  const acc = owner ? await platformAccountOf(ctx, owner.userId) : null;
  if (!acc) return 0;
  let left = Math.max(0, (await walletBalance(ctx, acc.id)).available);
  let applied = 0;
  for (const e of await payableEntries(ctx, communityId)) {
    if (e.amountMinor > left) continue;
    const wrote = await ledgerEntry(ctx, { affiliateAccountId: acc.id, entryType: 'debit', amountMinor: e.amountMinor, idempotencyKey: `fee-offset:${e.id}`, note: 'Trừ vào phí giao dịch của hội' });
    if (!wrote) continue;
    await ctx.db.update(platformFeeEntries).set({ status: 'paid', settledBy: 'commission', paidAt: ctx.now() }).where(and(eq(platformFeeEntries.id, e.id), eq(platformFeeEntries.status, 'owed')));
    left -= e.amountMinor;
    applied += e.amountMinor;
  }
  if (applied > 0) await audit(ctx, { action: 'fees.offset_commission', resourceType: 'community', resourceId: communityId, communityId, metadata: { amountMinor: applied } });
  return applied;
}

/**
 * Phần phí sẽ gộp vào một đơn trả cho Hội Mình (đơn trả phí, hoặc đơn mua gói kèm phí): trừ hoa hồng trước, rồi lấy các dòng
 * còn nợ. Công tắc tắt thì không có gì.
 */
export async function feesForCheckout(ctx: Ctx, communityId: string): Promise<{ entryIds: string[]; amountMinor: number }> {
  if (!(await feeBillingEnabled(ctx))) return { entryIds: [], amountMinor: 0 };
  await applyCommissionToFees(ctx, communityId);
  const rows = await payableEntries(ctx, communityId);
  return { entryIds: rows.map((r) => r.id), amountMinor: rows.reduce((t, r) => t + r.amountMinor, 0) };
}

/** Sau khi tạo đơn trả cho Hội Mình có kèm phí: đánh dấu các dòng đang nằm trong đơn đó, để không gộp hai lần. */
export async function holdFeesForOrder(ctx: Ctx, orderId: string, entryIds: string[]): Promise<void> {
  if (!entryIds.length) return;
  await ctx.db.update(platformFeeEntries).set({ settlementOrderId: orderId }).where(and(inArray(platformFeeEntries.id, entryIds), eq(platformFeeEntries.status, 'owed')));
}

/** Đơn trả cho Hội Mình có kèm phí đã được trả: các dòng của đơn đó chuyển sang đã trả bằng tiền. */
export async function settleFeesForOrder(ctx: Ctx, orderId: string, entryIds: string[]): Promise<number> {
  if (!entryIds.length) return 0;
  const done = await ctx.db.update(platformFeeEntries).set({ status: 'paid', settledBy: 'cash', settlementOrderId: orderId, paidAt: ctx.now() }).where(and(inArray(platformFeeEntries.id, entryIds), eq(platformFeeEntries.status, 'owed'))).returning({ id: platformFeeEntries.id });
  return done.length;
}

/** Cài đặt · Tiền của chủ hội: tình trạng phí và các dòng phí gần đây. */
export async function communityFees(ctx: Ctx, communityId: string) {
  await requireCommunityPermission(ctx, communityId, 'billing.manage');
  const status = await feeStatus(ctx, communityId);
  const rows = await ctx.db.select({ e: platformFeeEntries, title: sql<string | null>`${orders.metadata}->>'title'`, reference: orders.reference }).from(platformFeeEntries).innerJoin(orders, eq(orders.id, platformFeeEntries.orderId)).where(eq(platformFeeEntries.communityId, communityId)).orderBy(desc(platformFeeEntries.createdAt)).limit(30);
  return {
    ...status,
    entries: rows.map((r) => ({ id: r.e.id, orderId: r.e.orderId, title: r.title ?? 'Đơn hàng', reference: r.reference, baseMinor: r.e.baseMinor, feeBps: r.e.feeBps, amountMinor: r.e.amountMinor, status: r.e.status, settledBy: r.e.settledBy, dueAt: r.e.dueAt, paidAt: r.e.paidAt, createdAt: r.e.createdAt })),
  };
}

/** Hệ thống: tổng phí tháng này theo trạng thái, tổng nợ, số hội đang tạm dừng nhận đơn, các hội nợ nhiều nhất. */
export async function feeOverview(ctx: Ctx) {
  requireSuperAdmin(ctx);
  const now = ctx.now();
  const billing = await feeBillingEnabled(ctx);
  const [t] = await raw<{ preview: string; owed_month: string; paid_month: string; owed: string }>(ctx.db, sql`
    select coalesce(sum(amount_minor) filter (where status = 'preview' and created_at >= ${monthStart(now)}), 0)::bigint as preview,
      coalesce(sum(amount_minor) filter (where status <> 'preview' and created_at >= ${monthStart(now)}), 0)::bigint as owed_month,
      coalesce(sum(amount_minor) filter (where status = 'paid' and paid_at >= ${monthStart(now)}), 0)::bigint as paid_month,
      coalesce(sum(amount_minor) filter (where status = 'owed'), 0)::bigint as owed
    from platform_fee_entries`);
  const top = await raw<{ community_id: string; name: string; slug: string; owed: string; due: Date | string | null }>(ctx.db, sql`
    select e.community_id, c.name, c.slug, sum(e.amount_minor)::bigint as owed, min(e.due_at) as due
    from platform_fee_entries e join communities c on c.id = e.community_id
    where e.status = 'owed' group by e.community_id, c.name, c.slug order by owed desc limit 10`);
  let locked = 0;
  const debtors = [];
  for (const r of top) {
    const s = await feeStatus(ctx, r.community_id);
    if (s.locked) locked++;
    debtors.push({ communityId: r.community_id, name: r.name, slug: r.slug, owedMinor: Number(r.owed), dueAt: r.due ? new Date(r.due) : null, planKey: s.planKey, locked: s.locked, lockReason: s.lockReason });
  }
  return { billing, previewMonthMinor: Number(t?.preview ?? 0), chargedMonthMinor: Number(t?.owed_month ?? 0), paidMonthMinor: Number(t?.paid_month ?? 0), owedMinor: Number(t?.owed ?? 0), lockedCommunities: locked, debtors };
}

/**
 * Cron hằng ngày khi đang thu phí: trừ hoa hồng vào nợ cho mọi hội đang nợ; ngày 1 nhắc phí tháng trước của gói trả phí; ngày
 * hạn qua mà còn nợ thì báo hội đã tạm dừng nhận đơn. Trả về số hội đã xử lý.
 */
export async function runFeeCron(ctx: Ctx): Promise<{ communities: number; offsetMinor: number; reminded: number }> {
  if (!(await feeBillingEnabled(ctx))) return { communities: 0, offsetMinor: 0, reminded: 0 };
  const now = ctx.now();
  const vnDay = new Date(now.getTime() + VN_OFFSET_MS).getUTCDate();
  const ids = await raw<{ community_id: string }>(ctx.db, sql`select distinct community_id from platform_fee_entries where status = 'owed'`);
  let offsetMinor = 0, reminded = 0;
  for (const { community_id: id } of ids) {
    offsetMinor += await applyCommissionToFees(ctx, id);
    const s = await feeStatus(ctx, id);
    const owner = await ownerOf(ctx, id);
    if (!owner || s.owedMinor <= 0) continue;
    if (s.planKey !== 'free' && vnDay === 1) {
      await notify(ctx, { userId: owner.userId, communityId: id, kind: 'fees.monthly', category: 'payment', title: `Phí giao dịch cần trả: ${planFeeMoney(s.owedMinor)}`, body: `Hạn trả hết ngày ${BUSINESS.feeDueDayOfMonth} tháng này. Gia hạn gói thì phí gộp luôn vào cùng một lần trả.`, link: `/${owner.slug}/tien`, actionLabel: 'Trả phí' });
      reminded++;
    } else if (s.lockReason === 'overdue' && vnDay === BUSINESS.feeDueDayOfMonth + 1) {
      await notify(ctx, { userId: owner.userId, communityId: id, kind: 'fees.overdue', category: 'payment', title: 'Phí giao dịch quá hạn: hội tạm dừng nhận đơn mới', body: `Còn nợ ${planFeeMoney(s.owedMinor)}. Trả phí là mở lại ngay. Thành viên đang có quyền vẫn dùng bình thường.`, link: `/${owner.slug}/tien`, actionLabel: 'Trả phí' });
      reminded++;
    }
  }
  return { communities: ids.length, offsetMinor, reminded };
}

/** Dòng đang nợ quá hạn của một hội (để test và báo cáo). */
export async function overdueEntries(ctx: Ctx, communityId: string): Promise<Entry[]> {
  return ctx.db.query.platformFeeEntries.findMany({ where: and(eq(platformFeeEntries.communityId, communityId), eq(platformFeeEntries.status, 'owed'), lte(platformFeeEntries.dueAt, ctx.now())) });
}
