// Ô kiểm tra đường dẫn lúc tạo hội (chủ dự án báo ngày 02/12/2026): hội tạo hôm trước còn chờ thanh toán gói giữ đường
// dẫn, ô kiểm tra lại báo "Đường dẫn đã có hội khác dùng". Nay đường dẫn thuộc hội của chính mình thì nói rõ hội nào,
// đang ở trạng thái gì; người khác vẫn chỉ thấy "hội khác dùng". Luật giữ chỗ không đổi.
import { communities as communitiesTable } from '@hoiminh/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as communities from '../services/communities';
import { createTestApp, type TestApp } from './setup';

let app: TestApp;

beforeAll(async () => {
  app = await createTestApp();
});

afterAll(async () => {
  await app.close();
});

const input = { shortDescription: '', description: '', category: 'kinh-doanh' as const, pricingMode: 'free' as const, template: 'blank' as const };

describe('kiểm tra đường dẫn lúc tạo hội', () => {
  it('đường dẫn còn trống thì báo trống', async () => {
    expect(await communities.slugAvailability(await app.as('minhquy'), 'chua-ai-dung-x9')).toEqual({ available: true });
  });

  it('hội đang chạy của chính mình: nói rõ là hội của bạn', async () => {
    const r = await communities.slugAvailability(await app.as('minhquy'), 'minhquy');
    expect(r).toMatchObject({ available: false, own: { name: 'Kinh Doanh Online Cùng AI', slug: 'minhquy', state: 'active' } });
    expect(r.available === false && r.reason).toMatch(/của bạn đang dùng/);
  });

  it('hội của người khác: vẫn chỉ báo hội khác dùng, không lộ tên hội', async () => {
    const r = await communities.slugAvailability(await app.as('hoangvu'), 'minhquy');
    expect(r).toEqual({ available: false, reason: 'Đường dẫn đã có hội khác dùng' });
  });

  it('hội thứ hai còn chờ thanh toán gói: báo hội đó của bạn chưa thanh toán, kèm đường dẫn để mở trang gói', async () => {
    const mq = await app.as('minhquy');
    const c = await communities.createCommunity(mq, { ...input, name: 'Cộng Đồng Chủ Hội', slug: 'cong-dong-chu-hoi-x1' });
    expect(c).toMatchObject({ status: 'draft', lockedReason: 'plan_required' });
    const r = await communities.slugAvailability(mq, 'cong-dong-chu-hoi-x1');
    expect(r).toMatchObject({ available: false, own: { name: 'Cộng Đồng Chủ Hội', slug: 'cong-dong-chu-hoi-x1', state: 'waiting_plan' } });
    expect(r.available === false && r.reason).toMatch(/chưa thanh toán gói/);
    // Luật giữ chỗ không đổi: vẫn không tạo được hội thứ hai trùng đường dẫn.
    await expect(communities.createCommunity(mq, { ...input, name: 'Trùng', slug: 'cong-dong-chu-hoi-x1' })).rejects.toThrow(/đã có hội khác dùng/);
  });

  it('hội đã lưu trữ: báo hội của bạn đã đóng, không chỉ đường vào', async () => {
    const mq = await app.as('minhquy');
    const c = await communities.createCommunity(mq, { ...input, name: 'Hội sẽ đóng', slug: 'hoi-se-dong-x1' });
    await app.ctx.db.update(communitiesTable).set({ status: 'archived' }).where(eq(communitiesTable.id, c.id));
    expect(await communities.slugAvailability(mq, 'hoi-se-dong-x1')).toMatchObject({ available: false, own: { state: 'closed' } });
  });

  it('đường dẫn cũ của hội mình: báo là đường dẫn cũ, chỉ về đường dẫn mới', async () => {
    const mq = await app.as('minhquy');
    const id = await app.ids('community:aiagent');
    await communities.updateGeneral(mq, id, { slug: 'ai-agent-shop-moi' });
    const r = await communities.slugAvailability(mq, 'ai-agent-shop');
    expect(r).toMatchObject({ available: false, own: { slug: 'ai-agent-shop-moi', state: 'old_slug' } });
    expect(r.available === false && r.reason).toMatch(/đường dẫn cũ/);
  });

  it('đường dẫn hệ thống giữ: báo như cũ', async () => {
    const r = await communities.slugAvailability(await app.as('minhquy'), 'dieu-khoan');
    expect(r).toMatchObject({ available: false, reason: expect.stringMatching(/được hệ thống dùng/) });
    expect(r.available === false && r.own).toBeUndefined();
  });
});
