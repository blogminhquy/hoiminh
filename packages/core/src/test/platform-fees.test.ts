// Phí giao dịch của Hội Mình (kế hoạch 28/11/2026): sổ phí theo gói, công tắc thu phí, nợ và trần của gói Miễn phí, hạn trả
// của gói trả phí (ngày 7 tháng sau, thu sớm khi vượt 2 triệu), tạm dừng nhận đơn, trả phí, gộp phí vào đơn mua gói, trừ hoa
// hồng affiliate nền tảng vào nợ, hoa hồng không tính trên phí.
import { BUSINESS } from '@hoiminh/config';
import { and, eq } from 'drizzle-orm';
import { affiliateAccounts, affiliateWalletEntries, communities, platformFeeEntries } from '@hoiminh/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { register } from '../auth/service';
import type { Ctx } from '../context';
import * as affiliate from '../services/affiliate';
import * as checkout from '../services/checkout';
import * as featureFlags from '../services/feature-flags';
import * as paymentsSvc from '../services/payments';
import * as fees from '../services/platform-fees';
import { createTestApp, ownerBankPaid, type TestApp } from './setup';

let app: TestApp;
let KD = '';
let mq: Ctx;
const DAY = 86_400_000;

beforeAll(async () => {
  app = await createTestApp();
  KD = await app.ids('community:kd');
  mq = await app.as('minhquy');
}, 180_000);
afterAll(async () => {
  await app.close();
});

const setBilling = async (on: boolean) => featureFlags.setFlag(await app.as('admin'), featureFlags.FLAG.feeBilling, { enabled: on });
const onPlan = (planKey: 'free' | 'pro') => app.ctx.db.update(communities).set({ planKey, planEndsAt: planKey === 'free' ? null : new Date(Date.now() + 300 * DAY) }).where(eq(communities.id, KD));
const entryOf = (orderId: string) => app.ctx.db.query.platformFeeEntries.findFirst({ where: eq(platformFeeEntries.orderId, orderId) });
const clearFees = () => app.ctx.db.delete(platformFeeEntries).where(eq(platformFeeEntries.communityId, KD));

let n = 0;
/** Một người mua mới mua sản phẩm 199.000đ của hội KD và chuyển khoản xong. */
async function sale(): Promise<string> {
  n++;
  const s = await register(app.anon(), app.auth, { name: `Khách Phí ${n}`, email: `khach.phi.${n}@example.com`, password: 'matkhau123', acceptTerms: true });
  const buyer: Ctx = { ...app.anon(), actor: { type: 'user', userId: s.user.id, isSuperAdmin: false, email: s.user.email } };
  const o = await checkout.createCheckout(buyer, { target: { type: 'product', productId: await app.ids('product:prompts') }, provider: 'sepay' });
  await ownerBankPaid(app, o.reference, o.amountMinor);
  return o.orderId;
}

/** Chuyển khoản vào tài khoản của Hội Mình (đơn gói, đơn trả phí). */
async function platformPaid(reference: string, amount: number) {
  const body = { id: Math.floor(Math.random() * 1e9), gateway: 'Vietcombank', transactionDate: '2026-11-28 09:03:11', accountNumber: '0071000123456', code: null, content: `NGUYEN VAN A ck ${reference}`, transferType: 'in', transferAmount: amount, accumulated: 0, subAccount: null, referenceCode: `FT${Math.floor(Math.random() * 1e9)}`, description: '' };
  return paymentsSvc.handleWebhook(app.system(), 'sepay', { headers: { authorization: `Apikey ${app.ctx.env.SEPAY_API_KEY}` }, rawBody: JSON.stringify(body), query: {} });
}

beforeEach(async () => {
  await setBilling(false);
  await onPlan('pro');
  await clearFees();
});

describe('hạn trả phí', () => {
  it('phí của một tháng hạn hết ngày 7 tháng sau theo giờ Việt Nam', () => {
    // 28/11/2026 15:00 giờ Việt Nam: hạn là 23:59:59 ngày 07/12/2026 giờ Việt Nam.
    expect(fees.feeDueDate(new Date('2026-11-28T08:00:00Z')).toISOString()).toBe('2026-12-07T16:59:59.999Z');
    // 31/12 23:30 giờ Việt Nam vẫn là tháng 12: hạn ngày 07/01 năm sau.
    expect(fees.feeDueDate(new Date('2026-12-31T16:30:00Z')).toISOString()).toBe('2027-01-07T16:59:59.999Z');
  });
});

describe('công tắc thu phí đang tắt', () => {
  it('mỗi đơn vẫn ghi một dòng phí theo gói, chỉ để xem: không thành nợ, không khóa bán', async () => {
    const orderId = await sale();
    expect(await entryOf(orderId)).toMatchObject({ planKey: 'pro', feeBps: 500, baseMinor: 199_000, amountMinor: 9_950, status: 'preview', dueAt: null });
    const s = await fees.feeStatus(app.system(), KD);
    expect(s).toMatchObject({ billing: false, owedMinor: 0, locked: false, feeText: '5%' });
    expect(s.monthMinor).toBeGreaterThanOrEqual(9_950);
    // Gọi lại không ghi thêm.
    expect(await fees.recordFeeForOrder(app.system(), orderId)).toBeNull();
  });
});

describe('công tắc thu phí bật: gói Miễn phí', () => {
  it('phí 10% cộng dồn, không có hạn; nợ chạm trần thì tạm dừng nhận đơn mới; trả phí là mở lại', async () => {
    await setBilling(true);
    await onPlan('free');
    const first = await sale();
    expect(await entryOf(first)).toMatchObject({ planKey: 'free', feeBps: 1000, amountMinor: 19_900, status: 'owed', dueAt: null });
    // Dồn nợ tới trần bằng một dòng phí lớn (thay cho hàng chục đơn).
    await app.ctx.db.update(platformFeeEntries).set({ amountMinor: BUSINESS.feeDebtCapMinor }).where(eq(platformFeeEntries.orderId, first));
    const s = await fees.feeStatus(app.system(), KD);
    expect(s).toMatchObject({ billing: true, owedMinor: BUSINESS.feeDebtCapMinor, locked: true, lockReason: 'cap' });
    await expect(sale()).rejects.toThrow(/tạm dừng nhận đơn mới/);
    // Chủ hội trả phí: đơn của Hội Mình đúng bằng số nợ.
    const pay = await checkout.createCheckout(mq, { target: { type: 'platform_fee', communityId: KD }, provider: 'sepay' });
    expect(pay.amountMinor).toBe(BUSINESS.feeDebtCapMinor);
    // Đơn trả phí đang chờ thì không gộp lần nữa vào đơn khác.
    expect((await fees.feesForCheckout(app.system(), KD)).amountMinor).toBe(0);
    expect((await platformPaid(pay.reference, pay.amountMinor)).result).toBe('processed');
    expect(await entryOf(first)).toMatchObject({ status: 'paid', settledBy: 'cash', settlementOrderId: pay.orderId });
    expect(await fees.feeStatus(app.system(), KD)).toMatchObject({ owedMinor: 0, locked: false });
    await sale();
  });

  it('không còn nợ thì không tạo được đơn trả phí; chỉ chủ hội trả được', async () => {
    await setBilling(true);
    await expect(checkout.createCheckout(mq, { target: { type: 'platform_fee', communityId: KD }, provider: 'sepay' })).rejects.toThrow(/không còn phí/);
    await expect(checkout.createCheckout(await app.as('cong'), { target: { type: 'platform_fee', communityId: KD }, provider: 'sepay' })).rejects.toThrow();
  });
});

describe('công tắc thu phí bật: gói trả phí', () => {
  it('phí 5% có hạn ngày 7 tháng sau; quá hạn thì tạm dừng nhận đơn', async () => {
    await setBilling(true);
    const orderId = await sale();
    const e = await entryOf(orderId);
    expect(e).toMatchObject({ planKey: 'pro', amountMinor: 9_950, status: 'owed' });
    expect(e!.dueAt!.getTime()).toBe(fees.feeDueDate(e!.createdAt).getTime());
    expect((await fees.feeStatus(app.system(), KD)).locked).toBe(false);
    await app.ctx.db.update(platformFeeEntries).set({ dueAt: new Date(Date.now() - DAY) }).where(eq(platformFeeEntries.orderId, orderId));
    expect(await fees.feeStatus(app.system(), KD)).toMatchObject({ locked: true, lockReason: 'overdue' });
  });

  it('nợ vượt ngưỡng thu sớm thì hạn còn 7 ngày', async () => {
    await setBilling(true);
    const a = await sale();
    await app.ctx.db.update(platformFeeEntries).set({ amountMinor: BUSINESS.feeEarlyThresholdMinor - 1_000 }).where(eq(platformFeeEntries.orderId, a));
    await sale();
    const due = (await fees.feeStatus(app.system(), KD)).dueAt!;
    expect(Math.round((due.getTime() - Date.now()) / DAY)).toBe(BUSINESS.feeEarlyDueDays);
  });

  it('gia hạn gói thì nợ phí gộp vào cùng đơn; hoa hồng affiliate nền tảng chỉ tính trên tiền gói', async () => {
    await setBilling(true);
    const orderId = await sale();
    const plan = await checkout.createCheckout(mq, { target: { type: 'platform', communityId: KD, planKey: 'pro', cycle: 'quarterly' }, provider: 'sepay' });
    const order = await app.ctx.db.query.orders.findFirst({ where: (o, { eq: e }) => e(o.id, plan.orderId) });
    const meta = order!.metadata as { planMinor: number; feeMinor: number };
    expect(meta.feeMinor).toBe(9_950);
    expect(plan.amountMinor).toBe(meta.planMinor + 9_950);
    expect(plan.summary.title).toContain('phí giao dịch');
    expect((await platformPaid(plan.reference, plan.amountMinor)).result).toBe('processed');
    expect(await entryOf(orderId)).toMatchObject({ status: 'paid', settledBy: 'cash', settlementOrderId: plan.orderId });
    const comm = await app.ctx.db.query.affiliateCommissions.findFirst({ where: (c, { eq: e }) => e(c.orderId, plan.orderId) });
    if (comm) expect(comm.baseMinor).toBe(meta.planMinor);
  });
});

describe('trừ hoa hồng affiliate nền tảng vào nợ phí', () => {
  it('hoa hồng đã qua thời gian giữ trả trọn từng dòng, cũ trước; ví ghi bút toán trừ; dòng ghi trả bằng hoa hồng', async () => {
    await setBilling(true);
    const a = await sale();
    const b = await sale();
    const program = await affiliate.platformProgram(app.system());
    const acc = await affiliate.ensureAccount(app.system(), await app.ids('user:minhquy'), program.id);
    const before = (await affiliate.walletBalance(app.system(), acc.id)).available;
    // Ví còn đủ cho một dòng (9.950đ) mà không đủ hai dòng.
    await affiliate.ledgerEntry(app.system(), { affiliateAccountId: acc.id, entryType: 'credit', amountMinor: 15_000 - Math.max(0, before), idempotencyKey: `test-fee-credit:${Date.now()}`, note: 'test' });
    const applied = await fees.applyCommissionToFees(app.system(), KD);
    expect(applied).toBe(9_950);
    expect(await entryOf(a)).toMatchObject({ status: 'paid', settledBy: 'commission' });
    expect(await entryOf(b)).toMatchObject({ status: 'owed' });
    const debit = await app.ctx.db.query.affiliateWalletEntries.findFirst({ where: and(eq(affiliateWalletEntries.affiliateAccountId, acc.id), eq(affiliateWalletEntries.idempotencyKey, `fee-offset:${(await entryOf(a))!.id}`)) });
    expect(debit).toMatchObject({ entryType: 'debit', amountMinor: 9_950 });
    expect((await affiliate.walletBalance(app.system(), acc.id)).available).toBe(15_000 - 9_950);
    // Chạy lại không trừ hai lần.
    expect(await fees.applyCommissionToFees(app.system(), KD)).toBe(0);
    expect(await app.ctx.db.query.affiliateAccounts.findFirst({ where: eq(affiliateAccounts.id, acc.id) })).toBeDefined();
  });
});

describe('màn xem phí', () => {
  it('chủ hội xem được phí của hội, thành viên thường thì không; quản trị xem tổng toàn hệ thống', async () => {
    await setBilling(true);
    await sale();
    const view = await fees.communityFees(mq, KD);
    expect(view.entries[0]).toMatchObject({ amountMinor: 9_950, status: 'owed', feeBps: 500 });
    expect(view.owedMinor).toBe(9_950);
    await expect(fees.communityFees(await app.as('cong'), KD)).rejects.toThrow();
    const all = await fees.feeOverview(await app.as('admin'));
    expect(all).toMatchObject({ billing: true });
    expect(all.owedMinor).toBeGreaterThanOrEqual(9_950);
    expect(all.debtors.find((d) => d.communityId === KD)?.owedMinor).toBe(9_950);
    await expect(fees.feeOverview(mq)).rejects.toThrow();
  });
});

describe('người mua báo lừa đảo về một đơn', () => {
  it('chỉ người đã mua mới báo được; báo cáo vào hàng chờ của quản trị, người bị báo là chủ hội, kèm mã đơn và tên hội', async () => {
    const { reportOrderScam, listUserReports } = await import('../services/safety');
    const orderId = await sale();
    const order = await app.ctx.db.query.orders.findFirst({ where: (o, { eq: e }) => e(o.id, orderId) });
    const buyer: Ctx = { ...app.anon(), actor: { type: 'user', userId: order!.customerUserId, isSuperAdmin: false, email: 'buyer@example.com' } };
    await expect(reportOrderScam(await app.as('cong'), orderId, { detail: 'Không phải đơn của tôi' })).rejects.toThrow();
    const r = await reportOrderScam(buyer, orderId, { detail: 'Không nhận được tài liệu như mô tả' });
    const list = await listUserReports(await app.as('admin'), { status: 'open' });
    const item = list.items.find((x) => x.id === r.id);
    expect(item).toMatchObject({ reason: 'scam', reported: { id: await app.ids('user:minhquy') } });
    expect(item!.detail).toContain(order!.reference);
    expect(item!.detail).toContain('Kinh Doanh Online Cùng AI');
  });
});
