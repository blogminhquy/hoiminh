// Đăng ký handler nghiệp vụ cho event bus: entitlement, hoa hồng, thông báo, email, webhook gửi đi, tin nhắn chào.
import { formatMoney, isPlanKey, planCycleSchema, refundRouteNote, type PlanCycle, type PlanKey } from '@hoiminh/contracts';
import { templates } from '@hoiminh/email';
import { and, eq, sql } from 'drizzle-orm';
import { comments, communities, communityMembers, courses, orders, posts, products, spaces, users, workspaces } from '@hoiminh/db';
import { systemCtx, type AppContext, type Ctx } from '../context';
import { scheduleJob } from '../jobs/scheduled';
import type { EventMeta } from './bus';
import { raw } from '../lib/db';
import { createCommissionForPayment, reverseCommissionForPayment, attachAttribution, defaultPlatformReferrer } from '../services/affiliate';
import { pendingClaimOf, sendClaimEmail } from '../auth/claims';
import { applyPendingGrantsForUser, elevated } from '../services/automation-engine';
import { grant } from '../services/entitlements';
import { notify } from '../services/notifications';
import { activatePlatformPurchase } from '../services/platform-billing';
import { recordFeeForOrder, settleFeesForOrder } from '../services/platform-fees';
import { activateTierPurchase } from '../services/subscriptions';
import { dispatch } from '../services/webhooks-out';

async function userOf(ctx: Ctx, id: string) {
  return ctx.db.query.users.findFirst({ where: eq(users.id, id) });
}
async function communityOf(ctx: Ctx, id: string | null) {
  return id ? ctx.db.query.communities.findFirst({ where: eq(communities.id, id) }) : null;
}

/** Kỳ của một đơn mua gói Hội Mình, đọc từ metadata của đơn. Đơn cũ không ghi kỳ hợp lệ thì tính 3 tháng như trước. */
function planCycle(v: unknown): PlanCycle {
  const r = planCycleSchema.safeParse(v);
  return r.success ? r.data : 'quarterly';
}

/**
 * Bài hoặc bình luận này do chính API key (trợ lý AI, tích hợp) vừa tạo dưới tên chủ hội. Bên nhận webhook dùng cờ này
 * để bỏ qua nội dung của chính mình: trợ lý tự trả lời mọi bình luận mà không lọc thì sẽ trả lời chính nó mãi.
 */
function viaApiKey(ctx: Ctx, authorUserId: string): boolean {
  return ctx.actor.type === 'api_key' && ctx.actor.userId === authorUserId;
}

/** Gắn toàn bộ handler vào bus. Gọi một lần khi khởi động. */
export function registerHandlers(app: AppContext): void {
  const bus = app.events;
  // Ưu tiên ngữ cảnh của bên phát: handler phải chạy chung transaction và chung biến
  // phiên RLS với request đã tạo ra sự kiện. Cron/queue không truyền gì thì dùng hệ thống.
  const ctx = (meta?: EventMeta): Ctx => (meta?.ctx as Ctx | undefined) ?? systemCtx(app);

  bus.on('user.registered', async (p, ev) => {
    const c = ctx(ev);
    await attachAttribution(c, p.userId, null, p.ref);
  });

  bus.on('user.email_verified', async (p, ev) => {
    const c = ctx(ev);
    const user = await userOf(c, p.userId);
    // Người vừa xác minh email không thuộc workspace của chủ hội nên phải đọc bảng liên hệ bằng quyền hệ thống.
    if (user) await elevated(c, () => applyPendingGrantsForUser(c, user));
  });

  bus.on('member.joined', async (p, ev) => {
    const c = ctx(ev);
    const community = await communityOf(c, p.communityId);
    const user = await userOf(c, p.userId);
    if (!community || !user) return;
    // Người vào hội mà chưa có người giới thiệu nền tảng thì mặc định là chủ hội này.
    await defaultPlatformReferrer(c, { userId: p.userId, communityId: p.communityId });
    const plugin = await raw(c.db, sql`select enabled, config from community_plugins where community_id = ${p.communityId} and plugin_key = 'welcome_dm'`);
    const row = plugin[0] as { enabled: boolean; config: { delayMinutes?: number } } | undefined;
    if (row?.enabled) {
      const delay = Number(row.config?.delayMinutes ?? 2);
      // Hẹn bằng delay của Queue (đi sau commit); dòng scheduled_jobs là sổ gốc, bộ quét cứu nếu message bị lọt.
      await scheduleJob(c, { kind: 'welcome_dm.send', payload: { communityId: p.communityId, userId: p.userId }, dedupeKey: `welcome_dm:${p.communityId}:${p.userId}`, runAt: new Date(c.now().getTime() + delay * 60_000) });
    }
    // Người mua bằng email chưa tạo tài khoản: email báo đã nhận tiền đã mời tạo tài khoản, link "Vào hội" lúc này chưa vào được.
    if (!(await elevated(c, () => pendingClaimOf(c, user.id)))) await c.email.send(templates.welcomeMember(user.email, user.name, community.name, `${c.env.APP_URL}/${community.slug}/bang-tin`));
    const owner = await c.db.query.workspaces.findFirst({ where: eq(workspaces.id, community.workspaceId), columns: { ownerUserId: true } });
    if (owner && owner.ownerUserId !== p.userId) await notify(c, { userId: owner.ownerUserId, communityId: p.communityId, kind: 'member.joined', category: 'all', title: `${user.name} vừa tham gia ${community.name}`, body: p.referredByAffiliateId ? 'qua link affiliate' : '', actorUserId: p.userId, link: `/${community.slug}/thanh-vien` });
    await dispatch(c, community.workspaceId, 'member.joined', { communityId: p.communityId, userId: p.userId, memberId: p.memberId, email: user.email, name: user.name, source: p.source });
  });

  bus.on('member.tier_changed', async (p, ev) => {
    const c = ctx(ev);
    const community = await communityOf(c, p.communityId);
    if (!community) return;
    await dispatch(c, community.workspaceId, 'member.tier_changed', { communityId: p.communityId, userId: p.userId, fromTierId: p.fromTierId, toTierId: p.toTierId, reason: p.reason });
  });

  for (const name of ['member.removed', 'member.banned'] as const) {
    bus.on(name, async (p, ev) => {
      const c = ctx(ev);
      const community = await communityOf(c, p.communityId);
      const user = await userOf(c, p.userId);
      if (!community) return;
      await dispatch(c, community.workspaceId, name, { communityId: p.communityId, userId: p.userId, memberId: p.memberId, email: user?.email ?? null, name: user?.name ?? null });
    });
  }

  bus.on('payment.succeeded', async (p, ev) => {
    const c = ctx(ev);
    const order = await c.db.query.orders.findFirst({ where: eq(orders.id, p.orderId) });
    const user = await userOf(c, p.userId);
    if (!order || !user) return;
    const meta = order.metadata as { cycle?: 'monthly' | 'yearly' | 'one_time' | 'quarterly' | 'semiannual'; months?: number; title?: string; communitySlug?: string; productSlug?: string; kind?: string; planKey?: string; planCommunityId?: string; feeEntryIds?: unknown; feeMinor?: unknown };
    // Phần phí giao dịch gộp trong đơn trả cho Hội Mình (đơn trả phí, hoặc đơn mua gói kèm phí).
    const feeIds = Array.isArray(meta.feeEntryIds) ? meta.feeEntryIds.filter((x): x is string => typeof x === 'string') : [];
    const feeMinor = Number(meta.feeMinor ?? 0) || 0;
    const isFeeOrder = p.targetType === 'platform' && meta.kind === 'fee';
    const paidAt = order.paidAt ?? c.now();
    if (p.targetType === 'tier' && p.communityId) {
      await activateTierPurchase(c, { orderId: order.id, userId: p.userId, communityId: p.communityId, tierId: p.targetId, cycle: meta.cycle === 'yearly' || meta.cycle === 'one_time' ? meta.cycle : 'monthly', months: Number.isInteger(meta.months) ? meta.months : null, amountMinor: p.amountMinor, provider: p.provider, affiliateAccountId: p.affiliateAccountId, paidAt });
    } else if (p.targetType === 'product' && p.communityId) {
      const product = await c.db.query.products.findFirst({ where: eq(products.id, p.targetId) });
      await grant(c, { userId: p.userId, workspaceId: p.workspaceId, communityId: p.communityId, resourceType: 'product', resourceId: p.targetId, sourceType: 'purchase', sourceId: order.id });
      if (product?.kind === 'bundle') {
        const items = await raw(c.db, sql`select item_product_id from bundle_items where bundle_product_id = ${product.id}`);
        for (const r of items as Array<{ item_product_id: string }>) await grant(c, { userId: p.userId, workspaceId: p.workspaceId, communityId: p.communityId, resourceType: 'product', resourceId: r.item_product_id, sourceType: 'community_bundle', sourceId: order.id });
      }
      // V2 (mục 153): người ngoài hội mua lẻ KHÔNG bị tự thêm vào hội nữa. Quyền học đã nằm ở entitlement,
      // và Khu học tập /hoc phục vụ được người có 0 hội. Muốn vào hội thì tự bấm ở lời mời trên Khu học tập.
    } else if (isFeeOrder) {
      // Đơn trả phí giao dịch: các dòng phí của đơn chuyển sang đã trả. Không kích hoạt gói.
      await settleFeesForOrder(c, order.id, feeIds);
    } else if (p.targetType === 'platform' && meta.planCommunityId && isPlanKey(meta.planKey ?? '')) {
      // Gói Hội Mình cho một hội: hội và gói nằm trong metadata của đơn (đơn gói không gắn community_id để không lẫn vào doanh thu của hội).
      await activatePlatformPurchase(c, { communityId: meta.planCommunityId, planKey: meta.planKey as PlanKey, cycle: planCycle(meta.cycle), orderId: order.id, paidAt, provider: p.provider, userId: p.userId });
      if (feeIds.length) await settleFeesForOrder(c, order.id, feeIds);
    }
    // Phí giao dịch của Hội Mình trên đơn của hội. Lỗi ở đây không được làm hỏng việc mở quyền cho người mua.
    if ((p.targetType === 'tier' || p.targetType === 'product') && p.communityId) {
      await recordFeeForOrder(c, order.id).catch((err) => c.log.warn('fees.record_failed', { orderId: order.id, err: String(err) }));
    }
    // Hoa hồng affiliate nền tảng chỉ tính trên tiền gói, không bao giờ trên phí giao dịch (chủ dự án chốt ngày 28/11/2026).
    if (!isFeeOrder) await createCommissionForPayment(c, { paymentId: p.paymentId, orderId: p.orderId, userId: p.userId, communityId: p.communityId, workspaceId: p.workspaceId, amountMinor: Math.max(0, p.amountMinor - feeMinor), targetType: p.targetType, affiliateAccountId: p.affiliateAccountId });
    const community = await communityOf(c, p.communityId);
    // Người mua lẻ không phải thành viên: gửi về Khu học tập, vì khung hội sẽ chặn họ ở cửa.
    const isMember = p.communityId
      ? Boolean(await c.db.query.communityMembers.findFirst({ where: and(eq(communityMembers.communityId, p.communityId), eq(communityMembers.userId, p.userId)) }))
      : false;
    const link = p.targetType === 'platform'
      ? `${c.env.APP_URL}/admin${meta.communitySlug ? `/goi?hoi=${meta.communitySlug}` : ''}`
      : p.targetType === 'product'
        ? (isMember ? `${c.env.APP_URL}/${community?.slug}/cua-hang/${meta.productSlug ?? ''}` : `${c.env.APP_URL}/hoc`)
        : `${c.env.APP_URL}/${community?.slug}/khoa-hoc`;
    // Người mua bằng email chưa tạo tài khoản (mua trước, tạo tài khoản sau): email báo đã nhận tiền kèm link tạo tài khoản
    // để vào đúng chỗ vừa mua, thay cho email thường. Chưa tạo thì cron nhắc lại sau vài ngày.
    const sentClaim = await elevated(c, () => sendClaimEmail(c, user, 'paid', order));
    if (!sentClaim) await c.email.send(templates.paymentSucceeded(user.email, user.name, meta.title ?? 'đơn hàng', formatMoney(p.amountMinor, p.currency as 'VND'), link));
    await notify(c, { userId: p.userId, communityId: p.communityId, kind: 'payment.succeeded', category: 'payment', title: `Thanh toán ${formatMoney(p.amountMinor, p.currency as 'VND')} thành công · ${meta.title ?? ''}`, body: 'Quyền truy cập đã được mở', link: link.replace(c.env.APP_URL, ''), actionLabel: 'Vào học' });
    if (community) {
      const owner = await c.db.query.workspaces.findFirst({ where: eq(workspaces.id, community.workspaceId), columns: { ownerUserId: true } });
      if (owner && owner.ownerUserId !== p.userId) await notify(c, { userId: owner.ownerUserId, communityId: p.communityId, kind: 'member.paid', category: 'payment', title: `${user.name} đã thanh toán ${formatMoney(p.amountMinor)} · ${meta.title ?? ''}`, body: p.affiliateAccountId ? 'qua link affiliate' : '', actorUserId: p.userId, link: `/${community.slug}/doanh-thu` });
    }
    await dispatch(c, p.workspaceId, 'payment.succeeded', { paymentId: p.paymentId, orderId: p.orderId, userId: p.userId, email: user.email, amountMinor: p.amountMinor, currency: p.currency, provider: p.provider, targetType: p.targetType, targetId: p.targetId, title: meta.title });
  });

  bus.on('payment.refunded', async (p, ev) => {
    const c = ctx(ev);
    await reverseCommissionForPayment(c, p.paymentId);
    const order = await c.db.query.orders.findFirst({ where: eq(orders.id, p.orderId) });
    await notify(c, { userId: p.userId, communityId: p.communityId, kind: 'payment.refunded', category: 'payment', title: `Đã hoàn ${formatMoney(p.amountMinor)} cho ${(order?.metadata as { title?: string } | undefined)?.title ?? 'đơn hàng'}`, body: refundRouteNote(p.route) });
    await dispatch(c, order?.workspaceId ?? null, 'payment.refunded', { paymentId: p.paymentId, orderId: p.orderId, userId: p.userId, amountMinor: p.amountMinor });
  });

  bus.on('subscription.cancelled', async (p, ev) => {
    const c = ctx(ev);
    const community = await communityOf(c, p.communityId);
    await dispatch(c, community?.workspaceId ?? null, 'subscription.cancelled', { subscriptionId: p.subscriptionId, userId: p.userId, communityId: p.communityId, periodEnd: p.periodEnd });
  });

  bus.on('lesson.completed', async (p, ev) => {
    const c = ctx(ev);
    const community = await communityOf(c, p.communityId);
    await dispatch(c, community?.workspaceId ?? null, 'lesson.completed', { userId: p.userId, lessonId: p.lessonId, courseId: p.courseId, percent: p.percent });
  });
  bus.on('course.completed', async (p, ev) => {
    const c = ctx(ev);
    const community = await communityOf(c, p.communityId);
    const course = await c.db.query.courses.findFirst({ where: eq(courses.id, p.courseId), columns: { certificateEnabled: true } });
    await notify(c, { userId: p.userId, communityId: p.communityId, kind: 'course.completed', category: 'system', title: 'Chúc mừng, bạn đã hoàn thành khóa học', body: course?.certificateEnabled ? 'Chứng nhận có tên bạn đã sẵn sàng' : undefined, link: course?.certificateEnabled ? `/chung-nhan/${p.courseId}/${p.userId}` : community ? `/${community.slug}/khoa-hoc/${p.courseId}` : null, actionLabel: course?.certificateEnabled ? 'Xem chứng nhận' : 'Xem' });
    await dispatch(c, community?.workspaceId ?? null, 'course.completed', { userId: p.userId, courseId: p.courseId });
  });

  bus.on('post.created', async (p, ev) => {
    const c = ctx(ev);
    const community = await communityOf(c, p.communityId);
    if (!community) return;
    const post = await c.db.query.posts.findFirst({ where: eq(posts.id, p.postId), columns: { contentMd: true, videoUrl: true, linkUrl: true, createdAt: true } });
    const author = await userOf(c, p.authorUserId);
    const space = await c.db.query.spaces.findFirst({ where: eq(spaces.id, p.spaceId), columns: { id: true, name: true, slug: true } });
    // Webhook mang đủ nội dung bài để bên nhận (trợ lý AI, n8n) xử lý ngay, không phải gọi lại API. Bốn trường đầu giữ nguyên từ bản cũ.
    await dispatch(c, community.workspaceId, 'post.created', {
      postId: p.postId, communityId: p.communityId, authorUserId: p.authorUserId, title: p.title,
      communitySlug: community.slug, author: author ? { id: author.id, name: author.name, handle: author.handle } : null, space: space ?? null,
      contentMd: post?.contentMd ?? '', videoUrl: post?.videoUrl ?? null, linkUrl: post?.linkUrl ?? null, broadcast: p.broadcast,
      url: `${c.env.APP_URL}/${community.slug}/bai-viet/${p.postId}`, viaApiKey: viaApiKey(c, p.authorUserId),
    });
    const handles = post ? [...post.contentMd.matchAll(/(^|\s)@([a-z0-9][a-z0-9-]{2,31})/g)].map((m) => m[2]!) : [];
    for (const h of new Set(handles)) {
      const u = await c.db.query.users.findFirst({ where: eq(users.handle, h) });
      if (u && u.id !== p.authorUserId) await notify(c, { userId: u.id, communityId: p.communityId, kind: 'mention', category: 'mention', title: `${author?.name ?? 'Ai đó'} đã nhắc đến bạn trong “${p.title}”`, actorUserId: p.authorUserId, link: `/${community.slug}/bai-viet/${p.postId}`, actionLabel: 'Xem' });
    }
  });

  bus.on('comment.created', async (p, ev) => {
    const c = ctx(ev);
    const community = await communityOf(c, p.communityId);
    const author = await userOf(c, p.authorUserId);
    if (!community || !author) return;
    const post = p.targetType === 'post' ? await c.db.query.posts.findFirst({ where: eq(posts.id, p.targetId) }) : null;
    const link = p.targetType === 'post' ? `/${community.slug}/bai-viet/${p.targetId}` : p.targetType === 'event' ? `/${community.slug}/su-kien/${p.targetId}` : `/${community.slug}/khoa-hoc`;
    if (post && post.authorUserId !== p.authorUserId) await notify(c, { userId: post.authorUserId, communityId: p.communityId, kind: 'comment', category: 'comment', title: `${author.name} đã bình luận về bài của bạn`, actorUserId: p.authorUserId, link, actionLabel: 'Trả lời' });
    if (p.parentCommentId) {
      const parent = await raw(c.db, sql`select author_user_id from comments where id = ${p.parentCommentId}`);
      const pid = (parent[0] as { author_user_id: string } | undefined)?.author_user_id;
      if (pid && pid !== p.authorUserId && pid !== post?.authorUserId) await notify(c, { userId: pid, communityId: p.communityId, kind: 'reply', category: 'comment', title: `${author.name} đã trả lời bình luận của bạn`, actorUserId: p.authorUserId, link, actionLabel: 'Xem' });
    }
    for (const h of p.mentionedHandles) {
      const u = await c.db.query.users.findFirst({ where: eq(users.handle, h) });
      if (u && u.id !== p.authorUserId) await notify(c, { userId: u.id, communityId: p.communityId, kind: 'mention', category: 'mention', title: `${author.name} đã nhắc đến bạn trong một bình luận`, actorUserId: p.authorUserId, link, actionLabel: 'Xem' });
    }
    // Webhook đặt sau cùng: gửi webhook có lỗi thì các thông báo ở trên vẫn đã được tạo.
    const comment = await c.db.query.comments.findFirst({ where: eq(comments.id, p.commentId), columns: { contentMd: true, imageUrl: true, createdAt: true } });
    await dispatch(c, community.workspaceId, 'comment.created', {
      commentId: p.commentId, communityId: p.communityId, communitySlug: community.slug, authorUserId: p.authorUserId,
      author: { id: author.id, name: author.name, handle: author.handle },
      targetType: p.targetType, targetId: p.targetId, parentCommentId: p.parentCommentId,
      post: post ? { id: post.id, title: post.title, authorUserId: post.authorUserId } : null,
      contentMd: comment?.contentMd ?? '', imageUrl: comment?.imageUrl ?? null, mentionedHandles: p.mentionedHandles,
      url: `${c.env.APP_URL}${link}`, viaApiKey: viaApiKey(c, p.authorUserId),
    });
  });

  bus.on('event.registered', async (p, ev) => {
    const c = ctx(ev);
    const community = await communityOf(c, p.communityId);
    await dispatch(c, community?.workspaceId ?? null, 'event.registered', { eventId: p.eventId, communityId: p.communityId, userId: p.userId });
  });

  bus.on('affiliate.commission_available', async (p, ev) => {
    const c = ctx(ev);
    const user = await userOf(c, p.userId);
    if (!user) return;
    const program = await raw(c.db, sql`select community_id, workspace_id from affiliate_programs where id = ${p.programId}`);
    const pr = program[0] as { community_id: string | null; workspace_id: string | null } | undefined;
    await notify(c, { userId: p.userId, communityId: pr?.community_id ?? null, kind: 'affiliate.commission_available', category: 'affiliate', title: `Hoa hồng ${formatMoney(p.amountMinor)} từ giới thiệu của bạn đã được duyệt sau thời gian giữ`, link: '/tai-khoan/cong-su', actionLabel: 'Xem ví' });
    await c.email.send(templates.commissionAvailable(user.email, user.name, formatMoney(p.amountMinor), `${c.env.APP_URL}/tai-khoan/cong-su`));
    await dispatch(c, pr?.workspace_id ?? null, 'affiliate.commission_available', { commissionId: p.commissionId, affiliateAccountId: p.affiliateAccountId, userId: p.userId, amountMinor: p.amountMinor });
  });

  bus.on('affiliate.withdrawal_requested', async (p, ev) => {
    const c = ctx(ev);
    const program = await raw(c.db, sql`select payer_user_id, community_id, workspace_id, name from affiliate_programs where id = ${p.programId}`);
    const pr = program[0] as { payer_user_id: string | null; community_id: string | null; workspace_id: string | null; name: string } | undefined;
    if (pr?.payer_user_id) await notify(c, { userId: pr.payer_user_id, communityId: pr.community_id, kind: 'affiliate.withdrawal_requested', category: 'affiliate', title: `Yêu cầu rút ${formatMoney(p.amountMinor)} mới từ affiliate`, link: pr.community_id ? `/${(await communityOf(c, pr.community_id))?.slug}/cai-dat/cong-su/rut-tien` : '/he-thong/cong-su', actionLabel: 'Xử lý' });
    await dispatch(c, pr?.workspace_id ?? null, 'affiliate.withdrawal_requested', { withdrawalId: p.withdrawalId, communityId: pr?.community_id ?? null, affiliateAccountId: p.affiliateAccountId, amountMinor: p.amountMinor });
  });

  bus.on('affiliate.withdrawal_paid', async (p, ev) => {
    const c = ctx(ev);
    const user = await userOf(c, p.userId);
    if (!user) return;
    await c.email.send(templates.withdrawalPaid(user.email, user.name, formatMoney(p.amountMinor), p.transferReference));
    await notify(c, { userId: p.userId, kind: 'affiliate.withdrawal_paid', category: 'affiliate', title: `Đã chuyển ${formatMoney(p.amountMinor)} cho bạn · mã ${p.transferReference}`, link: '/tai-khoan/cong-su' });
    const program = await raw(c.db, sql`select workspace_id from affiliate_programs where id = ${p.programId}`);
    await dispatch(c, (program[0] as { workspace_id: string | null } | undefined)?.workspace_id ?? null, 'affiliate.withdrawal_paid', { withdrawalId: p.withdrawalId, userId: p.userId, amountMinor: p.amountMinor, transferReference: p.transferReference });
  });

  bus.on('affiliate.withdrawal_rejected', async (p, ev) => {
    const c = ctx(ev);
    const user = await userOf(c, p.userId);
    if (!user) return;
    await c.email.send(templates.withdrawalRejected(user.email, user.name, formatMoney(p.amountMinor), p.reason));
    await notify(c, { userId: p.userId, kind: 'affiliate.withdrawal_rejected', category: 'affiliate', title: `Yêu cầu rút ${formatMoney(p.amountMinor)} bị từ chối: ${p.reason}`, link: '/tai-khoan/cong-su' });
  });

  bus.on('message.sent', async (p, ev) => {
    const c = ctx(ev);
    // Người nhận thấy tin ngay; người gửi cũng nhận để các tab/thiết bị khác của họ đồng bộ.
    await c.realtime?.publish([...p.recipientUserIds, p.senderUserId], { type: 'message', conversationId: p.conversationId }).catch((err) => c.log.warn('realtime.publish_failed', { err: String(err) }));
    const sender = await userOf(c, p.senderUserId);
    for (const rid of p.recipientUserIds) {
      const r = await userOf(c, rid);
      if (!r) continue;
      const online = r.lastSeenAt && c.now().getTime() - r.lastSeenAt.getTime() < 15 * 60_000;
      if (!online && !p.automated) await c.email.send(templates.newMessage(r.email, sender?.name ?? 'Ai đó', 'Bạn có tin nhắn mới trên Hội Mình', `${c.env.APP_URL}/tin-nhan?c=${p.conversationId}`));
      if (p.automated && !online) await c.email.send(templates.newMessage(r.email, sender?.name ?? 'Chủ hội', 'Chủ hội vừa gửi lời chào cho bạn', `${c.env.APP_URL}/tin-nhan?c=${p.conversationId}`));
    }
  });
}
