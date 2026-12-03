// Ghim hội lên đầu trang Khám phá (chủ dự án yêu cầu ngày 02/12/2026): quản trị hệ thống ghim hội nào thì hội đó đứng
// đầu danh sách, ghim trước đứng trước; bỏ ghim thì về chỗ cũ. Chỉ quản trị hệ thống làm được.
import { communities as communitiesTable } from '@hoiminh/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../context';
import * as admin from '../services/admin';
import * as communities from '../services/communities';
import { createTestApp, type TestApp } from './setup';

let app: TestApp;

beforeAll(async () => {
  app = await createTestApp();
});

afterAll(async () => {
  await app.close();
});

/** Ngữ cảnh lùi hoặc tiến `ms` mili giây so với bây giờ, để hai lần ghim có mốc khác nhau. */
const later = (ctx: Ctx, ms: number): Ctx => ({ ...ctx, now: () => new Date(Date.now() + ms) });
const slugs = async () => (await communities.discover(app.anon(), {})).map((c) => c.slug);

describe('ghim hội lên đầu Khám phá', () => {
  it('quản trị ghim hội nào thì hội đó lên đầu, ghim trước đứng trước, ghim lại không đổi thứ tự', async () => {
    const sa = await app.as('admin');
    const before = await slugs();
    const last = before.at(-1)!;
    const second = before.at(-2)!;
    expect(before[0]).not.toBe(last);

    const lastId = (await app.ctx.db.query.communities.findFirst({ where: eq(communitiesTable.slug, last) }))!.id;
    const secondId = (await app.ctx.db.query.communities.findFirst({ where: eq(communitiesTable.slug, second) }))!.id;

    expect(await admin.pinCommunity(sa, lastId, true)).toMatchObject({ visible: true });
    expect((await slugs())[0]).toBe(last);

    await admin.pinCommunity(later(sa, 60_000), secondId, true);
    expect((await slugs()).slice(0, 2)).toEqual([last, second]);

    // Ghim lại hội đang ghim: giữ mốc cũ, vẫn đứng trước.
    await admin.pinCommunity(later(sa, 120_000), lastId, true);
    expect((await slugs()).slice(0, 2)).toEqual([last, second]);

    // Trang quản trị: lọc "Đang ghim" ra đúng thứ tự ở Khám phá, kèm số đếm.
    const list = await admin.listCommunities(sa, { status: 'pinned' });
    expect(list.items.map((r) => r.slug)).toEqual([last, second]);
    expect(list.counts.pinned).toBe(2);

    // Bỏ ghim: hội về chỗ cũ, hội ghim còn lại lên đầu.
    await admin.pinCommunity(sa, lastId, false);
    const after = await slugs();
    expect(after[0]).toBe(second);
    expect(after.at(-1)).toBe(last);
    await admin.pinCommunity(sa, secondId, false);
    expect(await slugs()).toEqual(before);
  });

  it('hội đang ẩn khỏi Khám phá: ghim vẫn lưu nhưng báo chưa hiện, và không lọt vào danh sách', async () => {
    const sa = await app.as('admin');
    const hidden = (await app.ctx.db.query.communities.findFirst({ where: eq(communitiesTable.slug, 'ai-agent-shop') }))!;
    expect(hidden.status === 'active' && hidden.discoverable).toBe(false);
    const r = await admin.pinCommunity(sa, hidden.id, true);
    expect(r.visible).toBe(false);
    expect(r.pinnedAt).toBeInstanceOf(Date);
    expect(await slugs()).not.toContain('ai-agent-shop');
    await admin.pinCommunity(sa, hidden.id, false);
  });

  it('chỉ quản trị hệ thống ghim được', async () => {
    const id = await app.ids('community:kd');
    await expect(admin.pinCommunity(await app.as('minhquy'), id, true)).rejects.toThrow();
    expect((await app.ctx.db.query.communities.findFirst({ where: eq(communitiesTable.id, id) }))!.pinnedAt).toBeNull();
  });
});
