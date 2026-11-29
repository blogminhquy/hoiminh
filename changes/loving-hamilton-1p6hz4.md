---
bump: minor
---

Báo cáo affiliate theo nguồn traffic, bảng gói mới có phí giao dịch theo gói, và thẻ hay ví chỉ mở cho gói trả phí. Chủ dự án yêu cầu ngày 28/11/2026. Có migration `0026_plan_fee_bps` (chỉ thêm cột).

### Thêm

- **Khách đến từ đâu.** Ba nơi có bảng nguồn traffic: Tài khoản · Affiliate (nguồn của chính cộng sự), Cài đặt · Affiliate (nguồn của mọi affiliate trong hội), Hệ thống · Affiliate nền tảng (nguồn của chương trình nền tảng, kèm từng chỗ đặt link của Hội Mình theo tham số `pl`). Mỗi nguồn ghi lượt bấm, số đơn, tỷ lệ mua, doanh số, hoa hồng và số đơn bị hoàn; chọn 7, 30 hoặc 90 ngày. Mỗi nguồn một dòng gọn nên đọc được trên điện thoại mà không phải kéo ngang. Lượt bấm và đơn trước bản 1.62.0 chưa có nguồn nên tính vào "Nguồn khác".
- **Phí giao dịch theo gói.** Mỗi gói có mức phí giao dịch trên mỗi đơn của hội: Miễn phí 10%, Chuyên nghiệp 5%, Không giới hạn 3%. Quản trị nhập ở Hệ thống, Gói nền tảng (ô "Phí giao dịch mỗi đơn (%)", nhận số lẻ như 2,5). Thẻ gói, bảng so sánh gói và trang tạo hội ghi đúng mức phí của từng gói.

### Thay đổi

- **Bảng gói mới.** Mặc định bán ba gói: Miễn phí (1.000 thành viên), Chuyên nghiệp 399.000đ/tháng hoặc 3.990.000đ/năm (10.000 thành viên), Không giới hạn 999.000đ/tháng hoặc 9.990.000đ/năm. Gói Khởi đầu ngừng bán: mọi kỳ giá 0 nên không hiện ở trang mua gói, hội đã mua dùng tới hết kỳ rồi về Miễn phí.
- **Gói ngừng bán không hiện cho người mua.** Bảng gói công khai và trang chọn gói chỉ có gói Miễn phí và các gói còn bán ít nhất một kỳ (hội đang dùng gói đã ngừng bán vẫn thấy tên gói của mình). Lúc lưu bảng gói, luật "gói cao hơn không được ít người hơn, không được thu phí cao hơn" chỉ so các gói đang bán.
- **Gói Miễn phí chỉ nhận chuyển khoản QR.** MoMo, VNPAY, PayPal và thẻ qua Stripe có từ gói trả phí. Cổng đã cài ở hội Miễn phí không bị xóa, khóa vẫn giữ; người mua chỉ thấy chuyển khoản QR, chủ hội thấy dòng nhắc ở Cài đặt, Nhận tiền. Lên gói trả phí là hiện lại ngay.
- Bỏ các câu "không thu phí trên doanh thu" ở trang tạo hội, trang gói, trang tiền, trang đơn hàng, trang thanh toán và trang quản trị. Trang thanh toán của người mua ghi "Tiền của bạn chuyển thẳng tới người bán, Hội Mình không giữ tiền".

## Quyết định

**Gói Khởi đầu ngừng bán bằng giá 0, không xóa khóa gói** ({version}, chủ dự án chốt ngày 28/11/2026). Đặt giá 0 ở mọi kỳ là cách hệ thống đã có để ngừng bán một kỳ, nên ngừng bán cả gói không cần đổi cấu trúc. Khóa `starter` giữ lại để hội đã mua dùng tới hết kỳ (phí giao dịch 10% như gói Miễn phí), quản trị muốn bán lại thì nhập giá. Bảng gói công khai lọc gói không còn bán (`plansOnSale`), vì nhiều chỗ trên web dựng thẻ gói theo thứ tự danh sách ("Mọi thứ của gói ngay bên dưới").

**Giá và trần của bảng gói là dữ liệu quản trị, không nằm trong migration** ({version}). Migration `0026` chỉ thêm cột `plans.fee_bps`. Bảng gói trên database thật được cập nhật bằng câu lệnh riêng lúc merge (hoặc ở Hệ thống, Gói nền tảng). Lý do: bộ test áp migration lên database đã nạp dữ liệu mẫu, nên một lệnh UPDATE trong migration sẽ đổi luôn dữ liệu mẫu mà các test luật nâng gói dựa vào.

**Gói Miễn phí chỉ nhận chuyển khoản QR** ({version}, chủ dự án chốt ngày 28/11/2026). Luật nằm ở `ownerPaymentMethods`, nơi duy nhất quyết định người mua thấy cách trả nào, nên bước thanh toán, nút mua, trang Nhận tiền và việc đặt cách mặc định cùng theo một luật. Không đọc được gói của hội thì cũng chỉ cho chuyển khoản QR. Database thật lúc đổi luật có 3 hội và không hội nào cài cổng riêng, nên không cần thời gian chuyển đổi.

**Không làm chống gian lận affiliate** ({version}, chủ dự án chốt ngày 28/11/2026). Gian lận được chấp nhận là một phần của thiết kế; Hội Mình dùng quyền lợi để kêu gọi cộng sự làm thật thay vì đặt luật bắt lỗi. Bảng `affiliate_fraud_flags` có sẵn vẫn để trống.
