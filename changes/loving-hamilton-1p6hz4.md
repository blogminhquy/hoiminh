---
bump: minor
---

Báo cáo affiliate theo nguồn traffic, bảng gói mới có phí giao dịch theo gói, sổ phí giao dịch có công tắc thu phí (mặc định tắt), thẻ hay ví chỉ mở cho gói trả phí, điều khoản mới và nút báo lừa đảo cho người mua. Chủ dự án yêu cầu ngày 28/11/2026. Có migration `0026_platform_fees` (thêm cột `plans.fee_bps` và bảng `platform_fee_entries`).

### Thêm

- **Khách đến từ đâu.** Ba nơi có bảng nguồn traffic: Tài khoản · Affiliate (nguồn của chính cộng sự), Cài đặt · Affiliate (nguồn của mọi affiliate trong hội), Hệ thống · Affiliate nền tảng (nguồn của chương trình nền tảng, kèm từng chỗ đặt link của Hội Mình theo tham số `pl`). Mỗi nguồn ghi lượt bấm, số đơn, tỷ lệ mua, doanh số, hoa hồng và số đơn bị hoàn; chọn 7, 30 hoặc 90 ngày. Mỗi nguồn một dòng gọn nên đọc được trên điện thoại mà không phải kéo ngang. Lượt bấm và đơn trước bản 1.62.0 chưa có nguồn nên tính vào "Nguồn khác".
- **Phí giao dịch theo gói.** Mỗi gói có mức phí giao dịch trên mỗi đơn của hội: Miễn phí 10%, Chuyên nghiệp 5%, Không giới hạn 3%. Quản trị nhập ở Hệ thống, Gói nền tảng (ô "Phí giao dịch mỗi đơn (%)", nhận số lẻ như 2,5). Thẻ gói, bảng so sánh gói và trang tạo hội ghi đúng mức phí của từng gói.
- **Sổ phí giao dịch.** Mỗi đơn đã trả của hội (gói thành viên, sản phẩm) ghi một dòng phí theo gói của hội lúc đơn được xác nhận, tính trên toàn bộ tiền đơn. Đơn bị hoàn thì phí giữ nguyên.
- **Công tắc thu phí** ở Hệ thống, Gói nền tảng, mặc định tắt. Tắt: phí chỉ ghi "tạm tính" để chủ hội và quản trị biết trước. Bật: phí của đơn mới thành nợ.
  - Gói Miễn phí: phí cộng dồn, không có hạn; nợ chạm 1 triệu thì hội tạm dừng nhận đơn mới cho tới khi trả hoặc lên gói.
  - Gói trả phí: phí của tháng hạn trả tới hết ngày 7 tháng sau; nợ vượt 2 triệu thì hạn còn 7 ngày; quá hạn thì tạm dừng nhận đơn mới.
  - Thành viên đang có quyền vẫn dùng bình thường khi hội tạm dừng; người mua chỉ thấy "Hội đang tạm dừng nhận đơn mới".
- **Trả phí.** Chủ hội bấm "Trả phí" ở trang Quản lý đơn hàng, trả qua cổng của Hội Mình như mua gói. Mua, gia hạn hay nâng gói thì nợ phí gộp vào cùng một đơn. Mã giảm giá chỉ giảm phần tiền gói, không giảm phần phí.
- **Hoa hồng nền tảng trừ vào nợ phí.** Hoa hồng affiliate nền tảng đã qua thời gian giữ của chủ hội tự trừ vào nợ trước (từng dòng, cũ trước), phần còn lại mới phải chuyển khoản. Ví affiliate có bút toán trừ ghi rõ "Trừ vào phí giao dịch của hội".
- **Màn xem phí.** Chủ hội: thẻ "Phí giao dịch Hội Mình" ở trang Quản lý đơn hàng (tạm tính hoặc đang nợ, hạn trả, tạm dừng nhận đơn, hoa hồng sẽ được trừ, phí của từng đơn gần đây); khung thanh toán gói ghi thêm dòng phí đang nợ. Quản trị: thẻ "Phí giao dịch" ở Gói nền tảng (công tắc, tạm tính, đã ghi nợ, đã thu tháng này, đang nợ, hội nợ nhiều nhất).
- **Báo lừa đảo.** Người mua bấm "Báo lừa đảo" cạnh đơn đã mua trong một hội ở trang Gói và thanh toán. Báo cáo vào hàng chờ báo cáo của quản trị (lý do lừa đảo, người bị báo là chủ hội, kèm mã đơn, tên hội và số tiền); quản trị xem xét và có thể khóa hội. Khung báo cáo nói rõ Hội Mình không giữ tiền nên không hoàn tiền thay người bán.
- **Trang mua ghi rõ người bán.** Bước thanh toán ghi "Người bán là chủ hội ..., tiền chuyển thẳng tới người bán, Hội Mình không giữ tiền; hoàn tiền do người bán thực hiện theo chính sách của hội".
- Cron hằng ngày (khi đang thu phí): trừ hoa hồng vào nợ, ngày 1 nhắc phí tháng của gói trả phí, ngày 8 báo hội quá hạn đã tạm dừng nhận đơn.

### Thay đổi

- **Bảng gói mới.** Mặc định bán ba gói: Miễn phí (1.000 thành viên), Chuyên nghiệp 399.000đ/tháng hoặc 3.990.000đ/năm (10.000 thành viên), Không giới hạn 999.000đ/tháng hoặc 9.990.000đ/năm. Gói Khởi đầu ngừng bán: mọi kỳ giá 0 nên không hiện ở trang mua gói, hội đã mua dùng tới hết kỳ rồi về Miễn phí.
- **Gói ngừng bán không hiện cho người mua.** Bảng gói công khai và trang chọn gói chỉ có gói Miễn phí và các gói còn bán ít nhất một kỳ (hội đang dùng gói đã ngừng bán vẫn thấy tên gói của mình). Lúc lưu bảng gói, luật "gói cao hơn không được ít người hơn, không được thu phí cao hơn" chỉ so các gói đang bán.
- **Gói Miễn phí chỉ nhận chuyển khoản QR.** MoMo, VNPAY, PayPal và thẻ qua Stripe có từ gói trả phí. Cổng đã cài ở hội Miễn phí không bị xóa, khóa vẫn giữ; người mua chỉ thấy chuyển khoản QR, chủ hội thấy dòng nhắc ở Cài đặt, Nhận tiền. Lên gói trả phí là hiện lại ngay.
- **Điều khoản sử dụng** (cập nhật ngày 28/11/2026): mục Gói Hội Mình có phần Phí giao dịch (cách tính, đơn hoàn không trả lại phí, trần nợ gói Miễn phí, hạn trả và thu sớm của gói trả phí, tạm dừng nhận đơn, trừ hoa hồng nền tảng, mã giảm giá không giảm phí, báo trước khi bắt đầu thu hay đổi mức phí); ba gói đang bán, Khởi đầu ngừng bán; gói Miễn phí chỉ nhận chuyển khoản QR; trách nhiệm trả phí của chủ hội; quyền đặt hạn mức mở quyền bằng tay về sau; giới thiệu sản phẩm của hội khác trong hội gói Miễn phí; dùng tài nguyên hợp lý; cách báo lừa đảo cạnh đơn hàng.
- Bỏ các câu "không thu phí trên doanh thu" ở trang tạo hội, trang gói, trang tiền, trang đơn hàng, trang thanh toán và trang quản trị. Trang thanh toán của người mua ghi "Tiền của bạn chuyển thẳng tới người bán, Hội Mình không giữ tiền".

## Quyết định

**Gói Khởi đầu ngừng bán bằng giá 0, không xóa khóa gói** ({version}, chủ dự án chốt ngày 28/11/2026). Đặt giá 0 ở mọi kỳ là cách hệ thống đã có để ngừng bán một kỳ, nên ngừng bán cả gói không cần đổi cấu trúc. Khóa `starter` giữ lại để hội đã mua dùng tới hết kỳ (phí giao dịch 10% như gói Miễn phí), quản trị muốn bán lại thì nhập giá. Bảng gói công khai lọc gói không còn bán (`plansOnSale`), vì nhiều chỗ trên web dựng thẻ gói theo thứ tự danh sách ("Mọi thứ của gói ngay bên dưới").

**Giá và trần của bảng gói là dữ liệu quản trị, không nằm trong migration** ({version}). Migration `0026` chỉ thêm cột `plans.fee_bps`. Bảng gói trên database thật được cập nhật bằng câu lệnh riêng lúc merge (hoặc ở Hệ thống, Gói nền tảng). Lý do: bộ test áp migration lên database đã nạp dữ liệu mẫu, nên một lệnh UPDATE trong migration sẽ đổi luôn dữ liệu mẫu mà các test luật nâng gói dựa vào.

**Gói Miễn phí chỉ nhận chuyển khoản QR** ({version}, chủ dự án chốt ngày 28/11/2026). Luật nằm ở `ownerPaymentMethods`, nơi duy nhất quyết định người mua thấy cách trả nào, nên bước thanh toán, nút mua, trang Nhận tiền và việc đặt cách mặc định cùng theo một luật. Không đọc được gói của hội thì cũng chỉ cho chuyển khoản QR. Database thật lúc đổi luật có 3 hội và không hội nào cài cổng riêng, nên không cần thời gian chuyển đổi.

**Phí giao dịch đi qua luồng mua gói Hội Mình có sẵn** ({version}, chủ dự án chốt ngày 28/11/2026). Đơn trả phí là đơn `platform` với `metadata.kind = 'fee'` (đích checkout `platform_fee`), nên dùng lại cổng, QR, đối soát và trang đơn của đơn mua gói, không thêm loại đơn mới vào cơ sở dữ liệu. Các dòng phí của một đơn nằm ở `metadata.feeEntryIds` và được đánh dấu `settlement_order_id` lúc tạo đơn, để không gộp hai lần khi đơn còn chờ; đơn hết hạn thì các dòng đó gộp được vào đơn sau. Hoa hồng affiliate nền tảng tính trên tiền gói trừ phần phí (`metadata.feeMinor`), đơn chỉ trả phí thì không có hoa hồng. Công tắc tắt thì phí ghi trạng thái `preview` và không bao giờ thành nợ, kể cả khi bật công tắc sau đó: bật lúc nào thì tính nợ từ đơn sau lúc đó.

**Sổ phí chỉ người trong workspace của hội đọc được** ({version}). Policy RLS của `platform_fee_entries` theo `workspace_id`, không theo danh sách hội như các bảng có `community_id` khác, vì thành viên thường của hội cũng nằm trong danh sách đó.

**Không làm chống gian lận affiliate** ({version}, chủ dự án chốt ngày 28/11/2026). Gian lận được chấp nhận là một phần của thiết kế; Hội Mình dùng quyền lợi để kêu gọi cộng sự làm thật thay vì đặt luật bắt lỗi. Bảng `affiliate_fraud_flags` có sẵn vẫn để trống.
