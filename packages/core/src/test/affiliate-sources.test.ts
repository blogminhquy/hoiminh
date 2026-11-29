// Báo cáo affiliate theo nguồn traffic (chủ dự án yêu cầu ngày 27/11/2026): cộng sự xem nguồn của mình, chủ hội xem nguồn
// của cả chương trình, quản trị xem chương trình nền tảng và từng chỗ đặt link của Hội Mình.
import { eq } from 'drizzle-orm';
import { affiliateClicks } from '@hoiminh/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { register } from '../auth/service';
import type { Ctx } from '../context';
import * as affiliate from '../services/affiliate';
import * as sources from '../services/affiliate-sources';
import * as checkout from '../services/checkout';
import { createTestApp, ownerBankPaid, type TestApp } from './setup';

let app: TestApp;
let KD = '';
let PROGRAM = '';
const HK = 'hk3m1';

beforeAll(async () => {
  app = await createTestApp();
  KD = await app.ids('community:kd');
  PROGRAM = await app.ids('program:kd');
  const url = app.ctx.env.APP_URL;
  // Hai lượt bấm từ Facebook (một người mua), một từ Zalo, một từ chỗ đặt link của Hội Mình, một lượt bấm cũ quá 90 ngày.
  await affiliate.recordLandingClick(app.anon(), HK, { visitorId: 'bc-fb-1', referrer: 'https://www.facebook.com/', landingUrl: `${url}/kd?ref=${HK}` });
  await affiliate.recordLandingClick(app.anon(), HK, { visitorId: 'bc-fb-2', referrer: 'https://m.facebook.com/', landingUrl: `${url}/kd?ref=${HK}` });
  await affiliate.recordLandingClick(app.anon(), HK, { visitorId: 'bc-zalo-1', userAgent: 'Mozilla/5.0 Zalo/23', landingUrl: `${url}/kd?ref=${HK}` });
  await affiliate.recordLandingClick(app.anon(), HK, { visitorId: 'bc-hm-1', landingUrl: `${url}/kd?ref=${HK}&pl=kham-pha.the-1` });
  await affiliate.recordLandingClick(app.anon(), HK, { visitorId: 'bc-cu-1', referrer: 'https://www.youtube.com/' });
  await app.ctx.db.update(affiliateClicks).set({ clickedAt: new Date(Date.now() - 120 * 86_400_000) }).where(eq(affiliateClicks.visitorId, 'bc-cu-1'));
  const buy = async (email: string, visitorId: string) => {
    const s = await register(app.anon(), app.auth, { name: `Khách ${visitorId}`, email, password: 'matkhau123', acceptTerms: true });
    const ctx: Ctx = { ...app.anon(), actor: { type: 'user', userId: s.user.id, isSuperAdmin: false, email: s.user.email } };
    const o = await checkout.createCheckout(ctx, { target: { type: 'product', productId: await app.ids('product:prompts') }, provider: 'sepay', ref: HK }, { visitorId });
    await ownerBankPaid(app, o.reference, o.amountMinor);
  };
  await buy('bc.fb.1@example.com', 'bc-fb-1');
  await buy('bc.hm.1@example.com', 'bc-hm-1');
}, 180_000);
afterAll(async () => {
  await app.close();
});

describe('báo cáo affiliate theo nguồn', () => {
  it('cộng sự thấy nguồn của chính mình: lượt bấm, đơn, doanh số, hoa hồng; lượt bấm quá khoảng thời gian không tính', async () => {
    const r = await sources.mySources(await app.as('hongkim'), PROGRAM, { days: 30 });
    const fb = r.rows.find((x) => x.source === 'facebook');
    expect(fb).toMatchObject({ label: 'Facebook', clicks: 2, orders: 1, revenueMinor: 199_000, refunds: 0 });
    expect(fb!.commissionMinor).toBeGreaterThan(0);
    expect(r.rows.find((x) => x.source === 'zalo')).toMatchObject({ clicks: 1, orders: 0, revenueMinor: 0 });
    expect(r.rows.find((x) => x.source === 'hoiminh')).toMatchObject({ clicks: 1, orders: 1, revenueMinor: 199_000 });
    expect(r.rows.find((x) => x.source === 'youtube')).toBeUndefined();
    // Nguồn ra tiền đứng trước nguồn chỉ có lượt bấm.
    expect(r.rows.findIndex((x) => x.source === 'zalo')).toBeGreaterThan(r.rows.findIndex((x) => x.source === 'facebook'));
    expect(r.totals.orders).toBeGreaterThanOrEqual(2);
    // Mở rộng ra 365 ngày thì lượt bấm cũ từ YouTube được tính.
    expect((await sources.mySources(await app.as('hongkim'), PROGRAM, { days: 365 })).rows.find((x) => x.source === 'youtube')?.clicks).toBe(1);
  });

  it('người chưa có ví trong chương trình thấy báo cáo rỗng', async () => {
    const r = await sources.mySources(await app.as('member1'), PROGRAM);
    expect(r.rows).toEqual([]);
    expect(r.totals.clicks).toBe(0);
  });

  it('chủ hội thấy nguồn của cả chương trình; thành viên thường không xem được', async () => {
    const r = await sources.programSources(await app.as('minhquy'), KD, { days: 30 });
    expect(r.rows.find((x) => x.source === 'facebook')?.clicks).toBeGreaterThanOrEqual(2);
    expect(r.totals.orders).toBeGreaterThanOrEqual(2);
    await expect(sources.programSources(await app.as('cong'), KD)).rejects.toThrow();
  });

  it('quản trị thấy từng chỗ đặt link của Hội Mình trên mọi chương trình; người khác không xem được', async () => {
    const r = await sources.platformSources(await app.as('admin'), { days: 30 });
    expect(r.placements.find((p) => p.placement === 'kham-pha.the-1')).toMatchObject({ clicks: 1, orders: 1, revenueMinor: 199_000 });
    await expect(sources.platformSources(await app.as('minhquy'))).rejects.toThrow();
  });
});
