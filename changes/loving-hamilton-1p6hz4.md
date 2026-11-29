---
bump: minor
---

Báo cáo affiliate theo nguồn traffic cho cộng sự, chủ hội và quản trị. Chủ dự án yêu cầu ngày 28/11/2026. Không có migration.

### Thêm

- **Khách đến từ đâu.** Ba nơi có bảng nguồn traffic: Tài khoản · Affiliate (nguồn của chính cộng sự), Cài đặt · Affiliate (nguồn của mọi affiliate trong hội), Hệ thống · Affiliate nền tảng (nguồn của chương trình nền tảng, kèm từng chỗ đặt link của Hội Mình theo tham số `pl`). Mỗi nguồn ghi lượt bấm, số đơn, tỷ lệ mua, doanh số, hoa hồng và số đơn bị hoàn; chọn 7, 30 hoặc 90 ngày. Mỗi nguồn một dòng gọn nên đọc được trên điện thoại mà không phải kéo ngang. Lượt bấm và đơn trước bản 1.62.0 chưa có nguồn nên tính vào "Nguồn khác".

## Quyết định

**Không làm chống gian lận affiliate** ({version}, chủ dự án chốt ngày 28/11/2026). Gian lận được chấp nhận là một phần của thiết kế; Hội Mình dùng quyền lợi để kêu gọi cộng sự làm thật thay vì đặt luật bắt lỗi. Bảng `affiliate_fraud_flags` có sẵn vẫn để trống.
