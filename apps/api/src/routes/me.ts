// /v1/me: tài khoản, hồ sơ, badge, khu học tập, gói và thanh toán, hội của tôi, affiliate (ví, rút tiền), thông báo, tin nhắn.
import { archiveConversationSchema, changePasswordSchema, notificationPrefsSchema, payoutProfileInputSchema, pinConversationSchema, reactMessageSchema, reportUserSchema, requestWithdrawalSchema, sendMessageSchema, setReferralCodeSchema, updateProfileSchema, workspaceTeamInviteSchema } from '@hoiminh/contracts';
import { affiliate, affiliateSources, attachments, auth, featureFlags, learner, messaging, notifications, paymentsService, push, referralCodes, safety, shell, subscriptions, totp, users, withdrawals, workspaces, requireUser } from '@hoiminh/core';
import { files } from '@hoiminh/db';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { body, parse, query, router } from '../lib/hono';
import { requireAuth } from '../middleware/auth';
import { rateLimit } from '../middleware/rate-limit';

export const meRoutes = router();
meRoutes.use('*', requireAuth);

meRoutes.get('/', async (c) => {
  const ctx = c.get('ctx');
  const u = await users.me(ctx);
  // `app`: cấu hình toàn hệ thống mà web cần ngay sau khi đăng nhập (công tắc bắt cài ra màn hình chính, khóa đăng ký thông báo đẩy).
  const app = { installGate: await featureFlags.isEnabled(ctx, featureFlags.FLAG.installGate), push: push.pushConfig(ctx) };
  return c.json({ user: auth.toAuthUser(u), profile: u, communities: await shell.myCommunities(ctx), app });
});

/** Trạng thái tích hợp cho MCP và các client dùng API key: MCP server hỏi lúc khởi động. */
meRoutes.get('/integration', async (c) => {
  const ctx = c.get('ctx');
  const workspaceId = ctx.actor.type === 'api_key' ? ctx.actor.workspaceId : null;
  // `scopes`: key đang dùng làm được những việc gì, để trợ lý biết trước thay vì thử rồi bị từ chối.
  return c.json({ workspaceId, scopes: ctx.actor.type === 'api_key' ? ctx.actor.scopes : null, mcpEnabled: await featureFlags.isEnabled(ctx, featureFlags.FLAG.mcp, { workspaceId }) });
});
meRoutes.patch('/', async (c) => {
  const input = await parse(updateProfileSchema, await body(c));
  const ctx = c.get('ctx');
  // undefined: không đổi; null: gỡ ảnh; id tệp: lấy địa chỉ của tệp vừa tải lên.
  const urlOf = async (fileId: string | null | undefined): Promise<string | null | undefined> => (fileId === undefined ? undefined : fileId ? ((await ctx.db.query.files.findFirst({ where: eq(files.id, fileId) }))?.url ?? null) : null);
  return c.json(await users.updateProfile(ctx, { ...input, avatarUrl: await urlOf(input.avatarFileId), coverUrl: await urlOf(input.coverFileId) }));
});
meRoutes.post('/password', rateLimit('write'), async (c) => {
  const input = await parse(changePasswordSchema, await body(c));
  await auth.changePassword(c.get('ctx'), c.get('app').auth, input, c.get('sessionId'));
  return c.json({ ok: true });
});

// Xác thực hai lớp của chính mình.
const codeSchema = z.object({ code: z.string().min(6).max(20) });
meRoutes.get('/2fa', async (c) => c.json(await totp.status(c.get('ctx'))));
meRoutes.post('/2fa/start', rateLimit('write'), async (c) => c.json(await totp.startSetup(c.get('ctx'))));
meRoutes.post('/2fa/confirm', rateLimit('write'), async (c) => c.json(await totp.confirmSetup(c.get('ctx'), (await parse(codeSchema, await body(c))).code)));
meRoutes.post('/2fa/backup-codes', rateLimit('write'), async (c) => c.json(await totp.regenerateBackupCodes(c.get('ctx'), (await parse(codeSchema, await body(c))).code)));
meRoutes.post('/2fa/disable', rateLimit('write'), async (c) => {
  const input = await parse(z.object({ password: z.string().min(1) }), await body(c));
  await totp.disable(c.get('ctx'), c.get('app').auth, input.password);
  return c.json({ ok: true });
});

meRoutes.get('/badges', async (c) => {
  const ctx = c.get('ctx');
  const result = await notifications.badges(ctx);
  // Ứng dụng vừa hỏi số chưa đọc tức là đã nhận được các tin gửi tới: người gửi thấy "Đã nhận".
  await messaging.markDelivered(ctx);
  return c.json(result);
});
/** Khu học tập của người mua lẻ: khóa học và sản phẩm số đã sở hữu, không cần là thành viên hội nào. */
meRoutes.get('/library', async (c) => c.json(await learner.myLibrary(c.get('ctx'))));
meRoutes.get('/communities', async (c) => c.json(await shell.myCommunities(c.get('ctx'))));
meRoutes.get('/workspace', async (c) => c.json(await workspaces.myWorkspaceHome(c.get('ctx'))));
meRoutes.post('/workspace', async (c) => c.json(await workspaces.ensureWorkspace(c.get('ctx')), 201));
meRoutes.post('/workspace/team', async (c) => {
  const input = await parse(workspaceTeamInviteSchema.extend({ workspaceId: z.string().uuid() }), await body(c));
  return c.json(await workspaces.inviteTeamMember(c.get('ctx'), input.workspaceId, input.email, input.role));
});

meRoutes.get('/billing', async (c) => c.json(await subscriptions.myBilling(c.get('ctx'))));
meRoutes.post('/subscriptions/:id/cancel', async (c) => {
  await subscriptions.cancelSubscription(c.get('ctx'), c.req.param('id'));
  return c.json({ ok: true });
});
meRoutes.post('/subscriptions/:id/resume', async (c) => {
  await subscriptions.resumeSubscription(c.get('ctx'), c.req.param('id'));
  return c.json({ ok: true });
});
meRoutes.post('/orders/:id/refund', async (c) => {
  const { reason } = await parse(z.object({ reason: z.string().max(500).default('') }), await body(c));
  return c.json(await paymentsService.requestRefund(c.get('ctx'), c.req.param('id'), reason));
});

// Affiliate của tôi
// Mã giới thiệu chung: một mã cho mọi chương trình, mỗi người chỉ đặt được một lần.
meRoutes.get('/referral-code', async (c) => c.json(await referralCodes.myReferralCode(c.get('ctx'))));
meRoutes.put('/referral-code', rateLimit('write', { scope: 'referral-code' }), async (c) => c.json(await referralCodes.setMyReferralCode(c.get('ctx'), await parse(setReferralCodeSchema, await body(c)))));
meRoutes.get('/affiliate/programs', async (c) => c.json(await affiliate.myPrograms(c.get('ctx'))));
meRoutes.get('/affiliate/:programId', async (c) => {
  const ctx = c.get('ctx');
  const wallet = await affiliate.myWallet(ctx, c.req.param('programId'));
  const history = await withdrawals.myWithdrawals(ctx, c.req.param('programId'));
  return c.json({ ...wallet, withdrawals: history.map((w) => ({ ...w, payoutSnapshotEncrypted: undefined })) });
});
// Nguồn traffic của chính tôi trong một chương trình (lượt bấm, đơn, doanh số, hoa hồng theo nguồn).
const sourceDays = z.object({ days: z.coerce.number().int().min(1).max(365).optional() });
meRoutes.get('/affiliate/:programId/sources', async (c) => c.json(await affiliateSources.mySources(c.get('ctx'), c.req.param('programId'), await parse(sourceDays, query(c)))));
meRoutes.put('/affiliate/:programId/payout-profile', async (c) => {
  const input = await parse(payoutProfileInputSchema, await body(c));
  return c.json(await withdrawals.setPayoutProfile(c.get('ctx'), c.req.param('programId'), input));
});
meRoutes.post('/affiliate/:programId/withdrawals', async (c) => {
  const input = await parse(requestWithdrawalSchema.omit({ programId: true }), await body(c));
  const w = await withdrawals.requestWithdrawal(c.get('ctx'), c.req.param('programId'), input.amountMinor);
  return c.json({ ...w, payoutSnapshotEncrypted: undefined }, 201);
});

// Thông báo
meRoutes.get('/notifications', async (c) => {
  const q = query(c);
  return c.json(await notifications.listNotifications(c.get('ctx'), { filter: q.filter as 'all', cursor: q.cursor, limit: q.limit ? Number(q.limit) : undefined }));
});
meRoutes.post('/notifications/read', async (c) => {
  const { id } = await parse(z.object({ id: z.string().uuid().optional() }), await body(c));
  await notifications.markRead(c.get('ctx'), id);
  return c.json({ ok: true });
});
/** Thông báo đẩy: trình duyệt gửi đăng ký của thiết bị sau khi người dùng cho phép; tắt thì gỡ đăng ký. */
const pushSubscriptionSchema = z.object({ endpoint: z.string().url().max(1000), keys: z.object({ p256dh: z.string().min(40).max(200), auth: z.string().min(16).max(100) }) });
meRoutes.get('/push', async (c) => c.json({ ...push.pushConfig(c.get('ctx')), devices: await push.pushDeviceCount(c.get('ctx')) }));
meRoutes.post('/push/subscribe', rateLimit('write', { scope: 'push' }), async (c) => c.json(await push.subscribePush(c.get('ctx'), await parse(pushSubscriptionSchema, await body(c)), c.req.header('user-agent'))));
meRoutes.post('/push/unsubscribe', async (c) => c.json(await push.unsubscribePush(c.get('ctx'), (await parse(z.object({ endpoint: z.string().max(1000) }), await body(c))).endpoint)));
meRoutes.get('/notifications/prefs', async (c) => c.json(await notifications.getPrefs(c.get('ctx'))));
meRoutes.put('/notifications/prefs', async (c) => c.json(await notifications.updatePrefs(c.get('ctx'), await parse(notificationPrefsSchema, await body(c)))));

// Tin nhắn (kênh thời gian thực, không có thì web hỏi lại mỗi 15 giây)
meRoutes.get('/conversations', async (c) => {
  const q = query(c);
  return c.json(await messaging.listConversations(c.get('ctx'), { filter: q.filter as 'all', q: q.q }));
});
meRoutes.get('/conversations/:id/messages', async (c) => {
  const q = query(c);
  return c.json(await messaging.listMessages(c.get('ctx'), c.req.param('id'), { after: q.after, limit: q.limit ? Number(q.limit) : undefined }));
});
meRoutes.post('/conversations/:id/archive', async (c) => {
  const { archived } = await parse(archiveConversationSchema, await body(c));
  await messaging.archiveConversation(c.get('ctx'), c.req.param('id'), archived);
  return c.json({ ok: true });
});
meRoutes.post('/messages', async (c) => {
  const input = await parse(sendMessageSchema, await body(c));
  const ctx = c.get('ctx');
  const media = await attachments.resolveAttachment(ctx, input);
  const msg = await messaging.send(ctx, { recipientUserId: input.recipientUserId, conversationId: input.conversationId, communityId: input.communityId ?? null, body: input.body, ...media, replyToId: input.replyToId ?? null, fileId: input.fileId ?? null });
  return c.json(msg, 201);
});
meRoutes.post('/messages/:id/reaction', async (c) => {
  const { emoji } = await parse(reactMessageSchema, await body(c));
  await messaging.reactToMessage(c.get('ctx'), c.req.param('id'), emoji);
  return c.json({ ok: true });
});
meRoutes.get('/messages/:id/file', async (c) => c.json(await messaging.messageFileUrl(c.get('ctx'), c.req.param('id'))));
meRoutes.post('/messages/:id/recall', async (c) => {
  await messaging.recallMessage(c.get('ctx'), c.req.param('id'));
  return c.json({ ok: true });
});
meRoutes.post('/conversations/:id/pin', async (c) => {
  const { pinned } = await parse(pinConversationSchema, await body(c));
  await messaging.pinConversation(c.get('ctx'), c.req.param('id'), pinned);
  return c.json({ ok: true });
});

// Chặn và báo cáo người dùng (menu ba chấm của khung chat)
meRoutes.post('/users/:id/block', rateLimit('write'), async (c) => {
  await safety.blockUser(c.get('ctx'), c.req.param('id'));
  return c.json({ ok: true });
});
meRoutes.delete('/users/:id/block', async (c) => {
  await safety.unblockUser(c.get('ctx'), c.req.param('id'));
  return c.json({ ok: true });
});
meRoutes.post('/reports', rateLimit('write'), async (c) => c.json(await safety.reportUser(c.get('ctx'), await parse(reportUserSchema, await body(c))), 201));
// Báo lừa đảo về một đơn đã mua trong một hội: vào hàng chờ báo cáo của quản trị, người bị báo là chủ hội.
meRoutes.post('/orders/:id/report-scam', rateLimit('write', { scope: 'report-scam' }), async (c) => c.json(await safety.reportOrderScam(c.get('ctx'), c.req.param('id'), await parse(z.object({ detail: z.string().max(800).optional() }), await body(c))), 201));

meRoutes.get('/id', (c) => c.json({ userId: requireUser(c.get('ctx')) }));
