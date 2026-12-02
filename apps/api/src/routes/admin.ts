// /v1/admin: quản trị hệ thống (super admin).
import { addStickersSchema, adminCommunityActionSchema, adminCommunityPinSchema, adminMatchReconciliationSchema, adminProviderUpdateSchema, adminUserActionSchema, dateRangeQuerySchema, paymentProviderSchema, savePlansSchema, stickerOrderSchema, stickerPackSchema, stickerPackUpdateSchema, updateStickerSchema } from '@hoiminh/contracts';
import { admin, affiliate, affiliateSources, featureFlags, platformFees, infra, partners, platformBilling, releases, requireSuperAdmin, safety, stickers, withdrawals } from '@hoiminh/core';
import { affiliatePrograms } from '@hoiminh/db';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { body, csv, parse, query, router, type Ctx$ } from '../lib/hono';
import { requireAuth } from '../middleware/auth';

export const adminRoutes = router();
adminRoutes.use('*', requireAuth, async (c, next) => {
  requireSuperAdmin(c.get('ctx'));
  await next();
});

// Báo cáo người dùng gửi từ khung chat
adminRoutes.get('/user-reports', async (c) => c.json(await safety.listUserReports(c.get('ctx'), { status: query(c).status === 'resolved' ? 'resolved' : query(c).status === 'open' ? 'open' : undefined })));
adminRoutes.post('/user-reports/:id/resolve', async (c) => {
  await safety.resolveUserReport(c.get('ctx'), c.req.param('id'));
  return c.json({ ok: true });
});
adminRoutes.get('/overview', async (c) => c.json(await admin.overview(c.get('ctx'), await parse(dateRangeQuerySchema, query(c)))));
adminRoutes.get('/communities', async (c) => c.json(await admin.listCommunities(c.get('ctx'), { status: query(c).status as 'active', q: query(c).q, limit: query(c).limit ? Number(query(c).limit) : undefined })));
adminRoutes.post('/communities/:id/action', async (c) => {
  const input = await parse(adminCommunityActionSchema, await body(c));
  await admin.communityAction(c.get('ctx'), c.req.param('id'), input.action, input.reason);
  return c.json({ ok: true });
});
/** Ghim hội lên đầu Khám phá hoặc bỏ ghim. */
adminRoutes.post('/communities/:id/pin', async (c) => c.json(await admin.pinCommunity(c.get('ctx'), c.req.param('id'), (await parse(adminCommunityPinSchema, await body(c))).pinned)));
adminRoutes.get('/users', async (c) => c.json(await admin.listUsers(c.get('ctx'), { q: query(c).q, status: query(c).status as 'active', limit: query(c).limit ? Number(query(c).limit) : undefined })));
adminRoutes.post('/users/:id/action', async (c) => {
  const input = await parse(adminUserActionSchema, await body(c));
  await admin.userAction(c.get('ctx'), c.req.param('id'), input.action, input.reason);
  return c.json({ ok: true });
});
adminRoutes.get('/providers', async (c) => c.json(await admin.listProviders(c.get('ctx'))));
adminRoutes.patch('/providers/:provider', async (c) => c.json(await admin.updateProvider(c.get('ctx'), await parse(paymentProviderSchema, c.req.param('provider')), await parse(adminProviderUpdateSchema, await body(c)))));
adminRoutes.get('/reconciliation', async (c) => c.json(await admin.reconciliation(c.get('ctx'), { status: query(c).status as 'matched', limit: query(c).limit ? Number(query(c).limit) : undefined })));
adminRoutes.post('/reconciliation/:id/match', async (c) => {
  const { paymentReference } = await parse(adminMatchReconciliationSchema, await body(c));
  return c.json(await admin.matchReconciliation(c.get('ctx'), c.req.param('id'), paymentReference));
});
adminRoutes.get('/payments', async (c) => c.json(await admin.listPayments(c.get('ctx'), { status: query(c).status, provider: query(c).provider, limit: query(c).limit ? Number(query(c).limit) : undefined })));
adminRoutes.get('/logs', async (c) => c.json(await admin.logs(c.get('ctx'), { kind: query(c).kind as 'audit', limit: query(c).limit ? Number(query(c).limit) : undefined })));
adminRoutes.post('/email/test', async (c) => c.json(await admin.sendTestEmail(c.get('ctx'))));

// Hạ tầng: khóa Resend và Cloudflare đổi được trên web (lưu mã hóa, ưu tiên hơn secret của Worker).
const infraUpdateSchema = z.object({ values: z.record(z.string().max(500)).optional(), clear: z.array(z.string()).optional() });
adminRoutes.get('/infra', async (c) => c.json(await infra.getInfra(c.get('ctx'))));
adminRoutes.put('/infra/:section', async (c) => c.json(await infra.updateInfra(c.get('ctx'), await parse(z.enum(['email', 'release', 'gif']), c.req.param('section')), await parse(infraUpdateSchema, await body(c)))));
adminRoutes.post('/infra/release/test', async (c) => c.json(await infra.testRelease(c.get('ctx'))));
// Phí giao dịch toàn hệ thống: tổng tháng này, tổng nợ, hội đang tạm dừng nhận đơn, hội nợ nhiều nhất.
adminRoutes.get('/fees', async (c) => c.json(await platformFees.feeOverview(c.get('ctx'))));
adminRoutes.get('/plans', async (c) => c.json(await platformBilling.planStats(c.get('ctx'))));
adminRoutes.put('/plans', async (c) => c.json(await platformBilling.savePlans(c.get('ctx'), await parse(savePlansSchema, await body(c)))));
adminRoutes.get('/flags', async (c) => c.json(await featureFlags.listFlags(c.get('ctx'))));
adminRoutes.put('/flags/:key', async (c) => c.json(await featureFlags.setFlag(c.get('ctx'), c.req.param('key'), await parse(z.object({ enabled: z.boolean().optional(), description: z.string().optional(), rules: z.object({ workspaceIds: z.array(z.string()).optional(), planKeys: z.array(z.string()).optional(), percent: z.number().optional() }).optional() }), await body(c)))));

// Phát hành web: danh sách phiên bản đã tải lên Cloudflare, đưa một bản lên chạy (hoặc quay lui).
adminRoutes.get('/releases', async (c) => c.json(await releases.listReleases(c.get('ctx'))));
adminRoutes.post('/releases/:versionId/deploy', async (c) => c.json(await releases.deployRelease(c.get('ctx'), c.req.param('versionId'))));

// Affiliate nền tảng
// Chương trình nền tảng tự được tạo với mức mặc định nếu chưa có (web thật không chạy dữ liệu mẫu).
const platformProgram = (c: Ctx$) => affiliate.platformProgram(c.get('ctx'));
adminRoutes.get('/affiliate', async (c) => {
  const ctx = c.get('ctx');
  const program = await platformProgram(c);
  const stats = await affiliate.programStats(ctx, program.id);
  const partners = (await ctx.db.execute(sql`select a.id, a.affiliate_code, a.commission_rate_bps, a.signup_count, a.paid_count, u.name, u.handle, u.avatar_url, u.cover_color from affiliate_accounts a join users u on u.id = a.user_id where a.program_id = ${program.id} order by a.paid_count desc limit 10`)) as unknown;
  return c.json({ program, stats, partners: Array.isArray(partners) ? partners : ((partners as { rows?: unknown[] }).rows ?? []), ...(await withdrawals.payoutQueue(ctx, program.id)) });
});
// Nguồn traffic của chương trình nền tảng và từng chỗ đặt link của Hội Mình (tham số pl).
const sourceDays = z.object({ days: z.coerce.number().int().min(1).max(365).optional() });
adminRoutes.get('/affiliate/sources', async (c) => c.json(await affiliateSources.platformSources(c.get('ctx'), await parse(sourceDays, query(c)))));
adminRoutes.patch('/affiliate', async (c) => {
  const ctx = c.get('ctx');
  const program = await platformProgram(c);
  const input = await parse(z.object({ commissionRateBps: z.number().int().min(0).max(10000).optional(), commissionDurationMonths: z.number().int().nullable().optional(), holdDays: z.number().int().min(0).max(120).optional(), minWithdrawalMinor: z.number().int().optional() }), await body(c));
  const [row] = await ctx.db.update(affiliatePrograms).set({ ...input, updatedAt: new Date() }).where(eq(affiliatePrograms.id, program.id)).returning();
  return c.json(row);
});
adminRoutes.patch('/affiliate/accounts/:id', async (c) => {
  const ctx = c.get('ctx');
  const { commissionRateBps } = await parse(z.object({ commissionRateBps: z.number().int().min(0).max(10000).nullable() }), await body(c));
  const { affiliateAccounts } = await import('@hoiminh/db');
  const [row] = await ctx.db.update(affiliateAccounts).set({ commissionRateBps, updatedAt: new Date() }).where(eq(affiliateAccounts.id, c.req.param('id'))).returning();
  return c.json(row);
});
// Đối tác chính thức của affiliate nền tảng: % và thời hạn hoa hồng riêng, ghi chú, kết thúc hợp tác.
const partnerTerms = z.object({ commissionRateBps: z.number().int().min(0).max(9000).nullable(), durationMode: z.enum(['program', 'months', 'lifetime']), commissionDurationMonths: z.number().int().min(1).max(120).nullable().optional(), note: z.string().max(1000).nullable().optional() });
adminRoutes.get('/partners', async (c) => c.json(await partners.listPartners(c.get('ctx'))));
adminRoutes.post('/partners', async (c) => c.json(await partners.addPartner(c.get('ctx'), await parse(partnerTerms.extend({ email: z.string().trim().email().max(254) }), await body(c))), 201));
adminRoutes.patch('/partners/:id', async (c) => c.json(await partners.updatePartner(c.get('ctx'), c.req.param('id'), await parse(partnerTerms, await body(c)))));
adminRoutes.post('/partners/:id/end', async (c) => c.json(await partners.endPartner(c.get('ctx'), c.req.param('id'))));
adminRoutes.get('/affiliate/export.csv', async (c) => csv(c, await withdrawals.exportPayoutsCsv(c.get('ctx'), (await platformProgram(c)).id), 'cong-su-nen-tang.csv'));

// Nhãn dán dùng chung cho mọi hội (Hệ thống · Nhãn dán)
adminRoutes.get('/sticker-packs', async (c) => c.json(await stickers.adminListPacks(c.get('ctx'))));
adminRoutes.post('/sticker-packs', async (c) => c.json(await stickers.createPack(c.get('ctx'), await parse(stickerPackSchema, await body(c))), 201));
adminRoutes.post('/sticker-packs/reorder', async (c) => { await stickers.reorderPacks(c.get('ctx'), (await parse(stickerOrderSchema, await body(c))).ids); return c.json({ ok: true }); });
adminRoutes.patch('/sticker-packs/:id', async (c) => c.json(await stickers.updatePack(c.get('ctx'), c.req.param('id'), await parse(stickerPackUpdateSchema, await body(c)))));
adminRoutes.delete('/sticker-packs/:id', async (c) => { await stickers.deletePack(c.get('ctx'), c.req.param('id')); return c.json({ ok: true }); });
adminRoutes.post('/sticker-packs/:id/stickers', async (c) => c.json(await stickers.addStickers(c.get('ctx'), c.req.param('id'), (await parse(addStickersSchema, await body(c))).items), 201));
adminRoutes.post('/sticker-packs/:id/reorder', async (c) => { await stickers.reorderStickers(c.get('ctx'), c.req.param('id'), (await parse(stickerOrderSchema, await body(c))).ids); return c.json({ ok: true }); });
adminRoutes.patch('/stickers/:id', async (c) => c.json(await stickers.updateSticker(c.get('ctx'), c.req.param('id'), await parse(updateStickerSchema, await body(c)))));
adminRoutes.delete('/stickers/:id', async (c) => { await stickers.deleteSticker(c.get('ctx'), c.req.param('id')); return c.json({ ok: true }); });
