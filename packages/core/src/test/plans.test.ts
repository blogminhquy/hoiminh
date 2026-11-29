// Gói Hội Mình theo kế hoạch 11/11/2026 (sửa 21/11/2026): bốn gói, mỗi gói cho một hội, bốn kỳ với giá riêng từng kỳ, không dùng thử.
// Kiểm tra bảng gói, mua/gia hạn/nâng gói, hội miễn phí của tài khoản, trần thành viên, khóa tính năng, nhắc hạn và hết hạn.
import { PLAN_DEFAULTS, PLAN_STORAGE, nextPlanForStorage, pickCycle, planCyclesOf, planLowestPerMonth, planQuote, planSaving, soldCycles, type PlanCycle, type PlanKey, type PlanPrices } from '@hoiminh/contracts';
import { communities, communityMembers, files, plans as plansTable, platformSubscriptions } from '@hoiminh/db';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { register } from '../auth/service';
import type { Ctx } from '../context';
import { AppError } from '../errors';
import * as affiliate from '../services/affiliate';
import * as apiKeys from '../services/api-keys';
import * as automation from '../services/automation';
import * as checkout from '../services/checkout';
import * as communitiesSvc from '../services/communities';
import * as courses from '../services/courses';
import * as filesSvc from '../services/files';
import * as members from '../services/members';
import * as paymentsSvc from '../services/payments';
import * as platformBilling from '../services/platform-billing';
import { communityPlan } from '../services/plans';
import * as shell from '../services/shell';
import * as workspaces from '../services/workspaces';
import { createTestApp, type TestApp } from './setup';

let app: TestApp;
let vy: Ctx; // chủ hội "Ngoại ngữ cùng Vy": gói Miễn phí, 41 thành viên
let duc: Ctx; // chủ hội "Shopee 0 đồng": gói Miễn phí, 12 thành viên
let VY = '', SHOPEE = '', KD = '';
const DAY = 86_400_000;

beforeAll(async () => {
  app = await createTestApp();
  const sys = app.system();
  vy = { ...sys, actor: { type: 'user', userId: await app.ids('user:thaovy'), isSuperAdmin: false, email: 'vy.english@gmail.com' } };
  duc = { ...sys, actor: { type: 'user', userId: await app.ids('user:phamduc'), isSuperAdmin: false, email: 'phamduc@gmail.com' } };
  VY = await app.ids('community:vy');
  SHOPEE = await app.ids('community:shopee');
  KD = await app.ids('community:kd');
}, 180_000);
afterAll(async () => {
  await app.close();
});

async function sepayPaid(reference: string, amount: number) {
  const body = { id: Math.floor(Math.random() * 1e9), gateway: 'Vietcombank', transactionDate: '2026-11-11 09:03:11', accountNumber: '0071000123456', code: null, content: `NGUYEN VAN A ck ${reference}`, transferType: 'in', transferAmount: amount, accumulated: 0, subAccount: null, referenceCode: `FT${Math.floor(Math.random() * 1e9)}`, description: '' };
  return paymentsSvc.handleWebhook(app.system(), 'sepay', { headers: { authorization: `Apikey ${app.ctx.env.SEPAY_API_KEY}` }, rawBody: JSON.stringify(body), query: {} });
}

/** Chủ hội mua một gói cho hội và trả tiền xong. */
async function buy(ctx: Ctx, communityId: string, planKey: Exclude<PlanKey, 'free'>, cycle: PlanCycle) {
  const s = await checkout.createCheckout(ctx, { target: { type: 'platform', communityId, planKey, cycle }, provider: 'sepay' });
  const r = await sepayPaid(s.reference, s.amountMinor);
  expect(r.result).toBe('processed');
  return s;
}

/**
 * Bảng gói mẫu của tệp này: bốn gói đều bán (như dữ liệu mẫu), để kiểm các luật chung của bậc thang gói (tặng ngày khi
 * nâng, chặn gói thấp hơn, trần). Bảng mặc định của sản phẩm (PLAN_DEFAULTS, kế hoạch 28/11/2026) kiểm riêng ở dưới.
 */
const LEGACY = [
  { key: 'free' as const, prices: { monthly: 0, quarterly: 0, semiannual: 0, yearly: 0 }, memberCap: 100 as number | null, features: [] as Array<'automation' | 'affiliate' | 'api'> },
  { key: 'starter' as const, prices: { monthly: 0, quarterly: 297_000, semiannual: 0, yearly: 990_000 }, memberCap: 500 as number | null, features: [] as Array<'automation' | 'affiliate' | 'api'> },
  { key: 'pro' as const, prices: { monthly: 0, quarterly: 897_000, semiannual: 0, yearly: 2_990_000 }, memberCap: 5_000 as number | null, features: ['automation', 'affiliate', 'api'] as Array<'automation' | 'affiliate' | 'api'> },
  { key: 'unlimited' as const, prices: { monthly: 0, quarterly: 2_397_000, semiannual: 0, yearly: 7_990_000 }, memberCap: null as number | null, features: ['automation', 'affiliate', 'api'] as Array<'automation' | 'affiliate' | 'api'> },
];
const defaults = () => LEGACY.map((p) => ({ key: p.key, prices: { ...p.prices }, memberCap: p.memberCap, features: [...p.features] }));
const legacyDefs = () => LEGACY.map((p) => ({ ...p, name: p.key, feeBps: 1000 }));
const priced = (p: Partial<PlanPrices>): PlanPrices => ({ monthly: 0, quarterly: 0, semiannual: 0, yearly: 0, ...p });
const daysFromNow = (d: Date | null) => Math.round(((d?.getTime() ?? 0) - Date.now()) / DAY);

async function expectCode(p: Promise<unknown>, code: string): Promise<AppError> {
  const err = await p.then(() => null, (e: unknown) => e);
  expect(err).toBeInstanceOf(AppError);
  expect((err as AppError).code).toBe(code);
  return err as AppError;
}

describe('cách tính một lần mua gói (hàm thuần)', () => {
  const now = new Date('2026-11-11T02:00:00Z');
  const pro = { key: 'pro' as const, prices: priced({ quarterly: 897_000, yearly: 2_990_000 }), memberCap: 5_000 };
  const starter = { key: 'starter' as const, prices: priced({ quarterly: 297_000, yearly: 990_000 }), memberCap: 500 };
  const full = { key: 'pro' as const, prices: priced({ monthly: 329_000, quarterly: 897_000, semiannual: 1_690_000, yearly: 2_990_000 }), memberCap: 5_000 };

  it('mỗi kỳ trả đúng giá quản trị nhập cho kỳ đó: 1 tháng 30 ngày, 3 tháng 90, 6 tháng 180, 1 năm 365', () => {
    const q = planQuote({ now, current: { key: 'free', endsAt: null }, target: pro, cycle: 'quarterly', members: 10 });
    expect(q).toMatchObject({ ok: true, action: 'buy', amountMinor: 897_000, days: 90, carryDays: 0, totalDays: 90 });
    const y = planQuote({ now, current: { key: 'free', endsAt: null }, target: pro, cycle: 'yearly', members: 10 });
    expect(y).toMatchObject({ amountMinor: 2_990_000, days: 365 });
    expect(planQuote({ now, current: { key: 'free', endsAt: null }, target: full, cycle: 'monthly', members: 10 })).toMatchObject({ ok: true, amountMinor: 329_000, days: 30 });
    expect(planQuote({ now, current: { key: 'free', endsAt: null }, target: full, cycle: 'semiannual', members: 10 })).toMatchObject({ ok: true, amountMinor: 1_690_000, days: 180 });
  });

  it('kỳ có giá 0 là kỳ không bán: không mua được, không nằm trong danh sách kỳ', () => {
    expect(planQuote({ now, current: { key: 'free', endsAt: null }, target: pro, cycle: 'monthly', members: 10 })).toMatchObject({ ok: false, blocked: 'unsold', amountMinor: 0 });
    expect(planQuote({ now, current: { key: 'free', endsAt: null }, target: pro, cycle: 'semiannual', members: 10 })).toMatchObject({ ok: false, blocked: 'unsold' });
    expect(planCyclesOf(pro)).toEqual(['quarterly', 'yearly']);
    expect(planCyclesOf(full)).toEqual(['monthly', 'quarterly', 'semiannual', 'yearly']);
    const hidden = { key: 'unlimited' as const, prices: priced({}) };
    expect(soldCycles([{ key: 'free', prices: priced({}) }, starter, hidden])).toEqual(['quarterly', 'yearly']);
    expect(soldCycles([starter, { key: 'pro', prices: priced({ semiannual: 1_500_000 }) }])).toEqual(['quarterly', 'semiannual', 'yearly']);
    expect(soldCycles([{ key: 'free', prices: priced({}) }, hidden])).toEqual([]);
    // Chọn kỳ: lấy kỳ ưu tiên đầu tiên còn bán, không có thì kỳ dài nhất đang bán.
    expect(pickCycle(['quarterly', 'yearly'], 'monthly', null, 'yearly')).toBe('yearly');
    expect(pickCycle(['monthly', 'quarterly'], 'yearly')).toBe('quarterly');
    expect(pickCycle([], 'yearly')).toBeNull();
  });

  it('mức lợi của kỳ dài tính so với kỳ ngắn nhất đang bán, luôn ghi bằng phần trăm', () => {
    // 3 tháng 897.000đ là 299.000đ mỗi tháng; 1 năm 2.990.000đ bằng tiền của 10 tháng: rẻ hơn 17%, không ghi "tặng 2 tháng".
    expect(planSaving(pro, 'yearly')).toEqual({ kind: 'percent', percent: 17 });
    expect(planSaving(pro, 'quarterly')).toBeNull();
    expect(planSaving(pro, 'monthly')).toBeNull();
    // Có bán 1 tháng 329.000đ: 3 tháng rẻ hơn 9%, 6 tháng rẻ hơn 14%.
    expect(planSaving(full, 'quarterly')).toEqual({ kind: 'percent', percent: 9 });
    expect(planSaving(full, 'semiannual')).toEqual({ kind: 'percent', percent: 14 });
    // Kỳ dài không rẻ hơn thì không ghi gì.
    expect(planSaving({ prices: priced({ monthly: 100_000, quarterly: 300_000 }) }, 'quarterly')).toBeNull();
    expect(planLowestPerMonth(full)).toBe(249_167);
    expect(planLowestPerMonth({ prices: priced({}) })).toBeNull();
  });

  it('nâng gói: Khởi đầu còn 60 ngày, mua Chuyên nghiệp 3 tháng thì được 90 + 60 ngày', () => {
    const endsAt = new Date(now.getTime() + 60 * DAY);
    const q = planQuote({ now, current: { key: 'starter', endsAt }, target: pro, cycle: 'quarterly', members: 10 });
    expect(q).toMatchObject({ ok: true, action: 'upgrade', carryDays: 60, totalDays: 150 });
    expect(q.endsAt.getTime()).toBe(now.getTime() + 150 * DAY);
  });

  it('gia hạn cùng gói thì nối tiếp vào ngày hết hạn', () => {
    const endsAt = new Date(now.getTime() + 10 * DAY);
    const q = planQuote({ now, current: { key: 'pro', endsAt }, target: pro, cycle: 'yearly', members: 10 });
    expect(q).toMatchObject({ ok: true, action: 'renew', totalDays: 375 });
  });

  it('không mua được gói thấp hơn gói đang còn hạn, hay gói có trần thấp hơn số thành viên', () => {
    const endsAt = new Date(now.getTime() + 10 * DAY);
    expect(planQuote({ now, current: { key: 'pro', endsAt }, target: starter, cycle: 'quarterly', members: 10 })).toMatchObject({ ok: false, blocked: 'lower' });
    expect(planQuote({ now, current: { key: 'free', endsAt: null }, target: starter, cycle: 'quarterly', members: 1_240 })).toMatchObject({ ok: false, blocked: 'cap' });
    // Gói cũ đã hết hạn thì mua gói thấp hơn bình thường, không còn ngày nào để tặng.
    expect(planQuote({ now, current: { key: 'free', endsAt: new Date(now.getTime() - DAY) }, target: starter, cycle: 'quarterly', members: 10 })).toMatchObject({ ok: true, action: 'buy', carryDays: 0 });
  });
});

describe('bảng bốn gói', () => {
  it('luôn đủ bốn gói với giá và trần đã chốt', async () => {
    const list = await platformBilling.listPlans(app.anon());
    expect(list.map((p) => [p.key, p.prices.quarterly, p.prices.yearly, p.memberCap])).toEqual([['free', 0, 0, 100], ['starter', 297_000, 990_000, 500], ['pro', 897_000, 2_990_000, 5_000], ['unlimited', 2_397_000, 7_990_000, null]]);
    // 1 tháng và 6 tháng chưa có giá nên chưa bán, cho tới khi quản trị nhập.
    expect(list.every((p) => p.prices.monthly === 0 && p.prices.semiannual === 0)).toBe(true);
    expect(list[0]!.features).toEqual([]);
    expect(list[2]!.features).toEqual(['automation', 'affiliate', 'api']);
    expect(list[3]!.features).toEqual(['automation', 'affiliate', 'api']);
  });

  it('dòng gói trên database còn lưu tên miền riêng (bảng gói cũ) thì bỏ qua khi đọc', async () => {
    await app.ctx.db.update(plansTable).set({ features: ['automation', 'custom_domain', 'affiliate', 'api'] }).where(eq(plansTable.key, 'unlimited'));
    const list = await platformBilling.listPlans(app.anon());
    expect(list.find((p) => p.key === 'unlimited')!.features).toEqual(['automation', 'affiliate', 'api']);
  });

  it('chỉ quản trị hệ thống lưu được bảng gói, và bảng phải hợp lý', async () => {
    const admin = await app.as('admin');
    await expect(platformBilling.savePlans(await app.as('minhquy'), { plans: defaults() })).rejects.toThrow();
    const patch = (key: PlanKey, change: Partial<ReturnType<typeof defaults>[number]>) => ({ plans: defaults().map((p) => (p.key === key ? { ...p, ...change } : p)) });
    await expect(platformBilling.savePlans(admin, patch('free', { prices: priced({ monthly: 1_000 }) }))).rejects.toThrow(/Miễn phí luôn có giá 0/);
    // Gói cao hơn không được rẻ hơn gói thấp hơn ở kỳ mà cả hai cùng bán.
    await expect(platformBilling.savePlans(admin, patch('pro', { prices: priced({ quarterly: 150_000, yearly: 2_990_000 }) }))).rejects.toThrow(/không được rẻ hơn gói Khởi đầu ở kỳ 3 tháng/);
    // Trong một gói, kỳ dài hơn không được có tổng tiền thấp hơn kỳ ngắn hơn (gõ thiếu một số 0).
    await expect(platformBilling.savePlans(admin, patch('starter', { prices: priced({ quarterly: 297_000, yearly: 99_000 }) }))).rejects.toThrow(/giá 1 năm không được thấp hơn giá 3 tháng/);
    await expect(platformBilling.savePlans(admin, patch('pro', { memberCap: 200 }))).rejects.toThrow(/không được thấp hơn/);
    const saved = await platformBilling.savePlans(admin, patch('starter', { prices: priced({ monthly: 129_000, quarterly: 349_000, semiannual: 649_000, yearly: 1_190_000 }), memberCap: 800, features: ['api'] }));
    expect(saved.find((p) => p.key === 'starter')).toMatchObject({ prices: { monthly: 129_000, quarterly: 349_000, semiannual: 649_000, yearly: 1_190_000 }, memberCap: 800, features: ['api'] });
    await platformBilling.savePlans(admin, { plans: defaults() });
    const stats = await platformBilling.planStats(admin);
    expect(stats.plans).toHaveLength(4);
    // Dữ liệu mẫu: hội chính ở Chuyên nghiệp 3 tháng, hội YouTube ở Chuyên nghiệp 1 năm.
    expect(stats.plans.find((p) => p.key === 'pro')).toMatchObject({ cycleCounts: { monthly: 0, quarterly: 1, semiannual: 0, yearly: 1 }, communities: 2 });
    // Quy ra tháng: 897.000đ chia 3 cộng 2.990.000đ chia 12.
    expect(stats.plans.find((p) => p.key === 'pro')!.mrrMinor).toBe(299_000 + 249_167);
  });

  it('giá từng kỳ nhập riêng: kỳ để 0 thì không mua được, kỳ có giá thì trả đúng giá đó và được đúng số ngày', async () => {
    const admin = await app.as('admin');
    const starterOf = async () => (await platformBilling.planStats(admin)).plans.find((p) => p.key === 'starter')!;
    const before = await starterOf();
    try {
      // Khởi đầu: bán 1 tháng và 6 tháng, ngừng bán 3 tháng. Không giới hạn: mọi kỳ đều 0, tức là không bán gói này.
      await platformBilling.savePlans(admin, { plans: defaults().map((p) => (p.key === 'starter' ? { ...p, prices: priced({ monthly: 119_000, semiannual: 599_000, yearly: 990_000 }) } : p.key === 'unlimited' ? { ...p, prices: priced({}) } : p)) });
      const list = await platformBilling.listPlans(app.anon());
      expect(soldCycles(list)).toEqual(['monthly', 'quarterly', 'semiannual', 'yearly']);
      expect(planCyclesOf(list.find((p) => p.key === 'starter')!)).toEqual(['monthly', 'semiannual', 'yearly']);
      // Gói không bán kỳ nào không hiện ở bảng gói công khai (kế hoạch 28/11/2026).
      expect(list.find((p) => p.key === 'unlimited')).toBeUndefined();
      await expect(checkout.createCheckout(duc, { target: { type: 'platform', communityId: SHOPEE, planKey: 'starter', cycle: 'quarterly' }, provider: 'sepay' })).rejects.toThrow(/không bán kỳ 3 tháng/);
      await expect(checkout.createCheckout(duc, { target: { type: 'platform', communityId: SHOPEE, planKey: 'unlimited', cycle: 'yearly' }, provider: 'sepay' })).rejects.toThrow(/không bán kỳ 1 năm/);
      const month = await buy(duc, SHOPEE, 'starter', 'monthly');
      expect(month.amountMinor).toBe(119_000);
      expect(daysFromNow((await communityPlan(duc, SHOPEE)).endsAt)).toBe(30);
      // Gia hạn bằng kỳ 6 tháng: nối tiếp 180 ngày vào 30 ngày đang có.
      const half = await buy(duc, SHOPEE, 'starter', 'semiannual');
      expect(half.amountMinor).toBe(599_000);
      expect(daysFromNow((await communityPlan(duc, SHOPEE)).endsAt)).toBe(210);
      const sub = await app.ctx.db.query.platformSubscriptions.findFirst({ where: eq(platformSubscriptions.communityId, SHOPEE) });
      expect(sub).toMatchObject({ planKey: 'starter', status: 'active', billingCycle: 'semiannual' });
      // Số liệu quản trị: thêm đúng một hội ở kỳ 6 tháng, quy ra tháng là 599.000đ chia 6.
      const after = await starterOf();
      expect(after.cycleCounts).toEqual({ ...before.cycleCounts, semiannual: before.cycleCounts.semiannual + 1 });
      expect(after.communities).toBe(before.communities + 1);
      expect(after.mrrMinor).toBe(before.mrrMinor + 99_833);
    } finally {
      // Trả bảng gói và hội Shopee về như dữ liệu mẫu để các bài sau không bị ảnh hưởng.
      await platformBilling.savePlans(admin, { plans: defaults() });
      await app.ctx.db.delete(platformSubscriptions).where(eq(platformSubscriptions.communityId, SHOPEE));
      await app.ctx.db.update(communities).set({ planKey: 'free', planEndsAt: null }).where(eq(communities.id, SHOPEE));
    }
  });
});

describe('trần thành viên theo gói', () => {
  it('hội chạm trần: người mới vào hàng chờ, chủ hội bấm Duyệt thì nhận lỗi member_cap kèm gói gợi ý', async () => {
    const admin = await app.as('admin');
    // Hạ trần gói Miễn phí xuống đúng số thành viên của hội Shopee (12) để hội này chạm trần.
    await platformBilling.savePlans(admin, { plans: defaults().map((p) => (p.key === 'free' ? { ...p, memberCap: 12 } : p)) });
    expect((await communityPlan(app.system(), SHOPEE)).full).toBe(true);

    const joiner = await app.as('member1');
    const r = await members.joinCommunity(joiner, 'shopee-0d', {});
    expect(r.waitlisted).toBe(true);
    expect(r.member.status).toBe('pending');
    const before = await app.ctx.db.query.communities.findFirst({ where: eq(communities.id, SHOPEE) });
    expect(before!.memberCount).toBe(12);

    const err = await expectCode(members.memberAction(duc, SHOPEE, r.member.id, 'approve'), 'member_cap');
    expect(err.details).toMatchObject({ planKey: 'free', cap: 12, members: 12, nextPlanKey: 'starter', nextPlanName: 'Khởi đầu' });
    const still = await app.ctx.db.query.communityMembers.findFirst({ where: eq(communityMembers.id, r.member.id) });
    expect(still!.status).toBe('pending');

    // Chủ hội xem khung hội thì thấy gói và trạng thái đủ chỗ; thành viên thường không nhận dữ liệu gói.
    expect((await shell.communityShell(duc, 'shopee-0d')).plan).toMatchObject({ key: 'free', memberCap: 12, full: true });
    expect((await shell.communityShell(await app.as('member2'), 'minhquy')).plan).toBeNull();

    // Nâng gói xong thì duyệt được ngay.
    await buy(duc, SHOPEE, 'starter', 'quarterly');
    await members.memberAction(duc, SHOPEE, r.member.id, 'approve');
    const after = await app.ctx.db.query.communities.findFirst({ where: eq(communities.id, SHOPEE) });
    expect(after!.memberCount).toBe(13);
    await platformBilling.savePlans(admin, { plans: defaults() });
  });

  it('không mua được gói có trần thấp hơn số thành viên đang có', async () => {
    const admin = await app.as('admin');
    await platformBilling.savePlans(admin, { plans: defaults().map((p) => (p.key === 'free' ? { ...p, memberCap: 30 } : p.key === 'starter' ? { ...p, memberCap: 40 } : p)) });
    await expect(checkout.createCheckout(vy, { target: { type: 'platform', communityId: VY, planKey: 'starter', cycle: 'quarterly' }, provider: 'sepay' })).rejects.toThrow(/nhiều hơn trần 40/);
    await platformBilling.savePlans(admin, { plans: defaults() });
  });
});

describe('khóa tính năng trả phí theo gói', () => {
  it('hội gói Miễn phí: tự động hóa, affiliate, API đều bị chặn với lỗi plan_locked', async () => {
    const e1 = await expectCode(automation.createSource(vy, VY, { name: 'Nguồn thử' }), 'plan_locked');
    expect(e1.details).toMatchObject({ reason: 'feature', feature: 'automation', requiredPlanKey: 'pro', requiredPlanName: 'Chuyên nghiệp' });
    await expectCode(affiliate.updateProgram(vy, VY, { enabled: true, commissionRateBps: 3000, holdDays: 14, minWithdrawalMinor: 500_000, leaderboardVisibility: 'members', leaderboardShowMoney: true }), 'plan_locked');
    await expectCode(apiKeys.createApiKey(vy, await app.ids('workspace:thaovy'), { name: 'key', scopes: ['*'] }), 'plan_locked');
    // Việc không thuộc tính năng trả phí vẫn làm được: đổi mô tả, đọc danh sách thẻ.
    await communitiesSvc.updateGeneral(vy, VY, { shortDescription: 'Học tiếng Anh giao tiếp mỗi ngày.' });
    expect(Array.isArray(await automation.listTags(vy, VY))).toBe(true);
  });

  it('hội gói Chuyên nghiệp dùng được tự động hóa và API', async () => {
    const mq = await app.as('minhquy');
    const source = await automation.createSource(mq, KD, { name: 'Nguồn của hội chính' });
    expect(source.url).toContain('/webhooks/in/');
    const key = await apiKeys.createApiKey(mq, await app.ids('workspace:minhquy'), { name: 'key', scopes: ['*'] });
    expect(await apiKeys.authenticateApiKey(app.system(), key.raw)).toBeTruthy();
  });
});

describe('tên miền riêng: gói bổ sung sắp ra mắt, không thuộc gói nào', () => {
  it('chưa gắn hay đổi được tên miền ở gói nào; tên miền đã gắn từ trước vẫn giữ, gỡ thì được', async () => {
    const err = await expectCode(communitiesSvc.updateGeneral(vy, VY, { customDomain: 'hoc.vy.vn' }), 'invalid_state');
    expect(err.message).toContain('Gói bổ sung');
    // Hội chính (gói Chuyên nghiệp) đã gắn hoc.minhquy.vn từ trước: lưu lại đúng tên miền đó thì được, đổi thì không.
    const mq = await app.as('minhquy');
    await expectCode(communitiesSvc.updateGeneral(mq, KD, { customDomain: 'hoc2.minhquy.vn' }), 'invalid_state');
    await communitiesSvc.updateGeneral(mq, KD, { customDomain: 'hoc.minhquy.vn', shortDescription: 'Giữ tên miền cũ.' });
    expect((await app.ctx.db.query.communities.findFirst({ where: eq(communities.id, KD) }))?.customDomain).toBe('hoc.minhquy.vn');
    await communitiesSvc.updateGeneral(mq, KD, { customDomain: null });
    expect((await app.ctx.db.query.communities.findFirst({ where: eq(communities.id, KD) }))?.customDomain).toBeNull();
    await app.ctx.db.update(communities).set({ customDomain: 'hoc.minhquy.vn' }).where(eq(communities.id, KD));
  });
});

describe('dung lượng tệp theo gói', () => {
  const MB = 1024 * 1024;
  const GB = 1024 * MB;
  it('bảng dung lượng đã chốt: Miễn phí 1GB (tài liệu 20MB), Khởi đầu 10GB, Chuyên nghiệp 50GB, Không giới hạn 200GB (tài liệu 50MB)', () => {
    expect(PLAN_STORAGE).toEqual({
      free: { bytes: 1 * GB, documentMaxBytes: 20 * MB },
      starter: { bytes: 10 * GB, documentMaxBytes: 50 * MB },
      pro: { bytes: 50 * GB, documentMaxBytes: 50 * MB },
      unlimited: { bytes: 200 * GB, documentMaxBytes: 50 * MB },
    });
    expect(nextPlanForStorage(legacyDefs(), 'free')?.key).toBe('starter');
    expect(nextPlanForStorage(legacyDefs(), 'pro')?.key).toBe('unlimited');
    expect(nextPlanForStorage(legacyDefs(), 'unlimited')).toBeNull();
    // Bảng mặc định mới: Khởi đầu ngừng bán nên gói Miễn phí gợi ý thẳng Chuyên nghiệp.
    expect(nextPlanForStorage(PLAN_DEFAULTS, 'free')?.key).toBe('pro');
  });

  it('hội gói Miễn phí: tài liệu trên 20MB và tệp vượt 1GB bị chặn với storage_quota kèm gói gợi ý; tệp đã có giữ nguyên', async () => {
    const ask = (ctx: Ctx, input: Partial<Parameters<typeof filesSvc.requestUpload>[1]>) => filesSvc.requestUpload(ctx, { fileName: 'tai-lieu.pdf', mimeType: 'application/pdf', sizeBytes: 1 * MB, purpose: 'lesson_resource', communityId: VY, ...input });
    // Tài liệu lớn nhất mỗi tệp theo gói: 20MB ở gói Miễn phí, dù quy định chung cho tài liệu là 50MB.
    const big = await expectCode(ask(vy, { sizeBytes: 25 * MB }), 'storage_quota');
    expect(big.status).toBe(409);
    expect(big.message).toContain('20 MB');
    expect(big.details).toMatchObject({ reason: 'file_size', planKey: 'free', nextPlanKey: 'starter' });
    expect((await ask(vy, { sizeBytes: 20 * MB })).fileId).toBeTruthy();

    // Hội đã có gần 1GB tệp: tệp mới làm vượt trần thì bị chặn, ảnh nhỏ còn vừa thì vẫn qua.
    const ownerId = await app.ids('user:thaovy');
    const before = (await platformBilling.communityPlanStatus(vy, VY)).storage.usedBytes;
    // `before` đã tính cả tài liệu 20MB vừa xin URL ở trên (tệp đang chờ vẫn giữ chỗ).
    const filler = 1 * GB - before - 2 * MB;
    await app.ctx.db.insert(files).values({ communityId: VY, ownerUserId: ownerId, objectKey: `private/lesson_resource/2026-11-27/lap-day-${Date.now()}.pdf`, mimeType: 'application/pdf', sizeBytes: filler, originalName: 'lap-day.pdf', visibility: 'private', status: 'ready' });
    const status = await platformBilling.communityPlanStatus(vy, VY);
    expect(status.storage).toEqual({ usedBytes: 1 * GB - 2 * MB, capBytes: 1 * GB, documentMaxBytes: 20 * MB });
    const full = await expectCode(ask(vy, { sizeBytes: 3 * MB }), 'storage_quota');
    expect(full.message).toContain('Ảnh và tệp đã có vẫn được giữ');
    expect(full.details).toMatchObject({ reason: 'quota', capBytes: 1 * GB, nextPlanKey: 'starter', nextPlanName: 'Khởi đầu' });
    expect((await ask(vy, { fileName: 'anh.webp', mimeType: 'image/webp', sizeBytes: 1 * MB, purpose: 'post_image' })).fileId).toBeTruthy();
    await app.ctx.db.delete(files).where(and(eq(files.communityId, VY), eq(files.originalName, 'lap-day.pdf')));
  });

  it('người ngoài hội không gắn được tệp vào hội đó; tài liệu bài học và tệp sản phẩm phải nói rõ thuộc hội nào', async () => {
    await expectCode(filesSvc.requestUpload(duc, { fileName: 'rac.pdf', mimeType: 'application/pdf', sizeBytes: 1024, purpose: 'lesson_resource', communityId: VY }), 'forbidden');
    await expectCode(filesSvc.requestUpload(duc, { fileName: 'rac.webp', mimeType: 'image/webp', sizeBytes: 1024, purpose: 'post_image', communityId: VY }), 'forbidden');
    for (const purpose of ['lesson_resource', 'digital_product'] as const) {
      await expectCode(filesSvc.requestUpload(vy, { fileName: 'a.pdf', mimeType: 'application/pdf', sizeBytes: 1024, purpose }), 'validation_error');
    }
    // Tệp của riêng người dùng (avatar, tin nhắn) không gắn với hội nào thì không tính vào hạn mức hội.
    expect((await filesSvc.requestUpload(vy, { fileName: 'me.webp', mimeType: 'image/webp', sizeBytes: 1024, purpose: 'avatar' })).fileId).toBeTruthy();
  });
});

describe('mua, nâng và gia hạn gói cho một hội', () => {
  it('hội Miễn phí mua Khởi đầu 3 tháng: 297.000đ, 90 ngày, đơn không lẫn vào doanh thu của hội', async () => {
    const s = await buy(vy, VY, 'starter', 'quarterly');
    expect(s.amountMinor).toBe(297_000);
    const plan = await communityPlan(app.system(), VY);
    expect(plan).toMatchObject({ key: 'starter', memberCap: 500, needsPlan: false, full: false });
    expect(daysFromNow(plan.endsAt)).toBe(90);
    const home = await workspaces.myWorkspaceHome(vy);
    expect(home.owned[0]).toMatchObject({ revenue30Minor: 0, plan: { key: 'starter', daysLeft: 90, isFreeSlot: true } });
    const status = await platformBilling.communityPlanStatus(vy, VY);
    expect(status).toMatchObject({ cycle: 'quarterly', canBuy: true, plan: { key: 'starter' } });
    expect(status.plans).toHaveLength(4);
  });

  it('nâng lên Chuyên nghiệp 1 năm: số ngày còn lại của Khởi đầu được tặng sang gói mới', async () => {
    const s = await buy(vy, VY, 'pro', 'yearly');
    expect(s.amountMinor).toBe(2_990_000);
    const plan = await communityPlan(app.system(), VY);
    expect(plan.key).toBe('pro');
    expect(daysFromNow(plan.endsAt)).toBe(365 + 90);
    // Tính năng của gói mới mở ngay.
    const source = await automation.createSource(vy, VY, { name: 'Nguồn của Vy' });
    expect(source.id).toBeTruthy();
  });

  it('đang ở gói cao hơn và còn hạn thì không mua được gói thấp hơn; gia hạn cùng gói thì nối tiếp', async () => {
    await expect(checkout.createCheckout(vy, { target: { type: 'platform', communityId: VY, planKey: 'starter', cycle: 'quarterly' }, provider: 'sepay' })).rejects.toThrow(/còn hạn/);
    await buy(vy, VY, 'pro', 'quarterly');
    expect(daysFromNow((await communityPlan(app.system(), VY)).endsAt)).toBe(365 + 90 + 90);
    const sub = await app.ctx.db.query.platformSubscriptions.findFirst({ where: eq(platformSubscriptions.communityId, VY) });
    expect(sub).toMatchObject({ planKey: 'pro', status: 'active', billingCycle: 'quarterly' });
  });

  it('chỉ chủ workspace mua được gói', async () => {
    await expect(checkout.createCheckout(await app.as('member1'), { target: { type: 'platform', communityId: VY, planKey: 'pro', cycle: 'quarterly' }, provider: 'sepay' })).rejects.toThrow();
  });
});

describe('nhắc hạn và hết hạn', () => {
  it('còn 3 ngày thì nhắc một lần; tới hạn thì hội về gói Miễn phí, dữ liệu giữ nguyên', async () => {
    const setEnd = (interval: string) => app.ctx.db.execute(sql`update platform_subscriptions set current_period_end = now() + ${interval}::interval, reminders_sent = '[]'::jsonb where community_id = ${VY}`).then(() => app.ctx.db.execute(sql`update communities set plan_ends_at = now() + ${interval}::interval where id = ${VY}`));
    await setEnd('3 days');
    app.emails.length = 0;
    const r1 = await platformBilling.runPlatformBillingCron(app.system());
    expect(r1.reminded).toBeGreaterThanOrEqual(1);
    const mail = app.emails.find((m) => m.template === 'plan_reminder' && m.to === 'vy.english@gmail.com');
    expect(mail?.subject).toMatch(/Gói Chuyên nghiệp của Ngoại ngữ cùng Vy còn 3 ngày/);
    // Chạy lại trong ngày không nhắc trùng.
    app.emails.length = 0;
    await platformBilling.runPlatformBillingCron(app.system());
    expect(app.emails.filter((m) => m.to === 'vy.english@gmail.com')).toHaveLength(0);

    await setEnd('-1 hours');
    const r2 = await platformBilling.runPlatformBillingCron(app.system());
    expect(r2.expired).toBeGreaterThanOrEqual(1);
    expect(app.emails.find((m) => m.template === 'plan_reminder' && m.to === 'vy.english@gmail.com')?.subject).toMatch(/đã hết hạn/);
    const plan = await communityPlan(app.system(), VY);
    expect(plan).toMatchObject({ key: 'free', memberCap: 100, boughtKey: 'pro', needsPlan: false });
    // Hội miễn phí của tài khoản vẫn tạo nội dung được; tính năng trả phí thì khóa lại.
    const course = await courses.createCourse(vy, VY, { title: 'Sau khi hết hạn', shortDescription: '', descriptionMd: '', accessMode: 'all_members', previewFirstModule: true, affiliateEnabled: true, dripEnabled: false, certificateEnabled: true, sequential: false, hiddenFromStore: false });
    expect(course.id).toBeTruthy();
    await expectCode(automation.createSource(vy, VY, { name: 'Sau khi hết hạn' }), 'plan_locked');
    // Hết hạn rồi thì mua lại gói thấp hơn được.
    await buy(vy, VY, 'starter', 'quarterly');
    expect((await communityPlan(app.system(), VY)).key).toBe('starter');
  });
});

describe('mỗi tài khoản một hội miễn phí', () => {
  it('tài khoản mới: không có dùng thử, hội đầu tiên là hội miễn phí và hoạt động ngay', async () => {
    const s = await register(app.anon(), app.auth, { name: 'Chủ Hội Mới', email: 'chuhoimoi@example.com', password: 'matkhau123', acceptTerms: true });
    const me: Ctx = { ...app.system(), actor: { type: 'user', userId: s.user.id, isSuperAdmin: false, email: 'chuhoimoi@example.com' } };
    const c = await communitiesSvc.createCommunity(me, { name: 'Hội đầu tiên', slug: 'hoi-dau-tien-x1', shortDescription: '', description: '', category: 'kinh-doanh', pricingMode: 'free', template: 'blank' });
    expect(c).toMatchObject({ status: 'active', isFreeSlot: true, needsPlan: false, planKey: 'free' });
    const home = await workspaces.myWorkspaceHome(me);
    expect(home.workspace).toMatchObject({ status: 'active', trialEndsAt: null });
    expect(home.freeSlotUsed).toBe(true);
    expect(await app.ctx.db.query.platformSubscriptions.findFirst({ where: eq(platformSubscriptions.communityId, c.id) })).toBeUndefined();
  });

  it('hội thứ hai: tạo ở trạng thái chờ thanh toán, chưa ai vào được, trả gói xong thì mở', async () => {
    const mq = await app.as('minhquy');
    const c = await communitiesSvc.createCommunity(mq, { name: 'Hội thứ tư của Quý', slug: 'hoi-thu-tu-x1', shortDescription: '', description: '', category: 'kinh-doanh', pricingMode: 'free', template: 'blank' });
    expect(c).toMatchObject({ status: 'draft', lockedReason: 'plan_required', isFreeSlot: false, needsPlan: true });
    const err = await expectCode(courses.createCourse(mq, c.id, { title: 'Chưa trả tiền', shortDescription: '', descriptionMd: '', accessMode: 'all_members', previewFirstModule: true, affiliateEnabled: true, dripEnabled: false, certificateEnabled: true, sequential: false, hiddenFromStore: false }), 'plan_locked');
    expect(err.details).toMatchObject({ reason: 'needs_plan' });
    await expect(members.joinCommunity(await app.as('member2'), 'hoi-thu-tu-x1', {})).rejects.toThrow(/chưa mở/);

    await buy(mq, c.id, 'starter', 'yearly');
    const opened = await app.ctx.db.query.communities.findFirst({ where: eq(communities.id, c.id) });
    expect(opened).toMatchObject({ status: 'active', lockedReason: null, planKey: 'starter' });
    const joined = await members.joinCommunity(await app.as('member2'), 'hoi-thu-tu-x1', {});
    expect(joined.member.status).toBe('active');
    // Hội miễn phí của tài khoản vẫn là hội chính.
    const free = await app.ctx.db.query.communities.findMany({ where: and(eq(communities.workspaceId, await app.ids('workspace:minhquy')), eq(communities.isFreeSlot, true)) });
    expect(free.map((x) => x.id)).toEqual([KD]);
  });

  it('tài khoản quản trị hệ thống: hội nào cũng là hội miễn phí, không lấy suất của hội cũ', async () => {
    const admin = await app.as('admin');
    const input = { shortDescription: '', description: '', category: 'kinh-doanh' as const, pricingMode: 'free' as const, template: 'blank' as const };
    const a = await communitiesSvc.createCommunity(admin, { ...input, name: 'Hội mẫu một', slug: 'hoi-mau-mot-x1' });
    const b = await communitiesSvc.createCommunity(admin, { ...input, name: 'Hội mẫu hai', slug: 'hoi-mau-hai-x1' });
    for (const c of [a, b]) expect(c).toMatchObject({ status: 'active', lockedReason: null, isFreeSlot: true, needsPlan: false });
    // Hội đầu vẫn giữ suất miễn phí sau khi tạo hội thứ hai.
    expect(await app.ctx.db.query.communities.findFirst({ where: eq(communities.id, a.id) })).toMatchObject({ isFreeSlot: true, status: 'active' });
    // Màn tạo hội không coi quản trị là đã hết suất.
    expect((await workspaces.myWorkspaceHome(admin)).freeSlotUsed).toBe(false);
  });

  it('hội miễn phí đã lưu trữ thì màn tạo hội cũng trả lại suất, khớp với máy chủ', async () => {
    const s = await register(app.anon(), app.auth, { name: 'Chủ Hội Lưu Trữ', email: 'luutru@example.com', password: 'matkhau123', acceptTerms: true });
    const me: Ctx = { ...app.system(), actor: { type: 'user', userId: s.user.id, isSuperAdmin: false, email: 'luutru@example.com' } };
    const c = await communitiesSvc.createCommunity(me, { name: 'Hội sẽ lưu trữ', slug: 'hoi-se-luu-tru-x1', shortDescription: '', description: '', category: 'kinh-doanh', pricingMode: 'free', template: 'blank' });
    expect((await workspaces.myWorkspaceHome(me)).freeSlotUsed).toBe(true);
    await app.ctx.db.update(communities).set({ status: 'archived' }).where(eq(communities.id, c.id));
    expect((await workspaces.myWorkspaceHome(me)).freeSlotUsed).toBe(false);
    const again = await communitiesSvc.createCommunity(me, { name: 'Hội làm lại', slug: 'hoi-lam-lai-x1', shortDescription: '', description: '', category: 'kinh-doanh', pricingMode: 'free', template: 'blank' });
    expect(again).toMatchObject({ status: 'active', isFreeSlot: true, needsPlan: false });
  });
});

describe('bảng gói mới (kế hoạch 28/11/2026)', () => {
  it('mặc định: ba gói bán ra, kỳ 1 tháng và 1 năm; Khởi đầu ngừng bán; phí 10%, 5%, 3%', () => {
    expect(PLAN_DEFAULTS.map((p) => [p.key, p.prices.monthly, p.prices.yearly, p.memberCap, p.feeBps])).toEqual([
      ['free', 0, 0, 1_000, 1000],
      ['starter', 0, 0, 500, 1000],
      ['pro', 399_000, 3_990_000, 10_000, 500],
      ['unlimited', 999_000, 9_990_000, null, 300],
    ]);
    expect(planCyclesOf(PLAN_DEFAULTS.find((p) => p.key === 'starter')!)).toEqual([]);
    expect(PLAN_DEFAULTS.every((p) => p.prices.quarterly === 0 && p.prices.semiannual === 0)).toBe(true);
  });

  it('gói ngừng bán không hiện ở bảng gói công khai, không nằm trên bậc thang trần và phí, nhưng hội đang dùng vẫn thấy tên', async () => {
    const admin = await app.as('admin');
    const table = PLAN_DEFAULTS.map((p) => ({ key: p.key, prices: { ...p.prices }, memberCap: p.memberCap, features: [...p.features], feeBps: p.feeBps }));
    try {
      // Miễn phí 1.000 thành viên cao hơn trần 500 của Khởi đầu: được, vì Khởi đầu không còn bán.
      await platformBilling.savePlans(admin, { plans: table });
      expect((await platformBilling.listPlans(app.anon())).map((p) => [p.key, p.feeBps])).toEqual([['free', 1000], ['pro', 500], ['unlimited', 300]]);
      // Gói cao hơn không được thu phí cao hơn gói thấp hơn.
      await expect(platformBilling.savePlans(admin, { plans: table.map((p) => (p.key === 'unlimited' ? { ...p, feeBps: 600 } : p)) })).rejects.toThrow(/Phí giao dịch của gói Không giới hạn/);
      // Không gửi phí thì giữ mức đang lưu.
      await platformBilling.savePlans(admin, { plans: table.map(({ feeBps: _f, ...p }) => p) });
      expect((await platformBilling.listPlans(app.anon())).find((p) => p.key === 'pro')?.feeBps).toBe(500);
      // Hội đang ở gói đã ngừng bán vẫn thấy gói của mình trong danh sách chọn gói.
      await app.ctx.db.update(communities).set({ planKey: 'starter', planEndsAt: new Date(Date.now() + 30 * DAY) }).where(eq(communities.id, VY));
      expect((await platformBilling.communityPlanStatus(vy, VY)).plans.map((p) => p.key)).toEqual(['free', 'starter', 'pro', 'unlimited']);
    } finally {
      await app.ctx.db.update(communities).set({ planKey: 'free', planEndsAt: null }).where(eq(communities.id, VY));
      await platformBilling.savePlans(admin, { plans: defaults() });
    }
  });
});
