---
bump: minor
---

Thêm nút đổi sáng/tối trên header và chân trang có điều khoản, chính sách ở trang chủ; bảng gói nằm giữa trang; chữ ví dụ trong các ô nhập viết chung cho mọi hội; ô đường dẫn lúc tạo hội nhận ra hội của chính mình (chủ dự án yêu cầu ngày 02/12/2026). Không có migration.

### Thêm

- **Nút đổi sáng/tối trên header.** Một chạm là đổi giữa giao diện sáng và tối, nhớ trên máy đó. Có ở header trang công khai, khung hội (máy tính trên header, điện thoại trong menu trượt), Hội của tôi, Khu học tập và Quản trị hệ thống. Mục Giao diện trong Tài khoản (Sáng, Tối, Theo máy) vẫn còn, và đổi ở chỗ nào thì chỗ kia cập nhật theo.
- **Chân trang ở trang chủ.** Có lối tới Khám phá cộng đồng, Dành cho chủ hội, Bảng giá, Điều khoản sử dụng, Chính sách quyền riêng tư, Đăng nhập/Đăng ký (đã đăng nhập thì Hội của tôi, Tài khoản).

### Sửa

- **Ô đường dẫn báo "hội khác dùng" khi chính mình đang giữ.** Hội thứ hai trở đi tạo xong mà chưa thanh toán gói vẫn giữ đường dẫn, nên lần tạo lại với cùng đường dẫn bị báo "Đường dẫn đã có hội khác dùng", dù không có hội nào khác. Nay ô kiểm tra nói rõ hội nào của bạn đang giữ và đang ở trạng thái gì (đang chạy, chờ thanh toán gói, đã đóng, hay là đường dẫn cũ), kèm lối mở hội đó hoặc trang thanh toán gói. Người khác vẫn chỉ thấy "Đường dẫn đã có hội khác dùng". Luật giữ chỗ đường dẫn và luật gói không đổi.
- **Bảng gói lệch trái.** Trang Bảng giá dựng lưới bốn cột cố định, nên khi chỉ bán ba gói thì cột thứ tư bỏ trống và cả hàng lệch sang trái. Nay số cột theo đúng số gói đang bán, hàng thẻ nằm giữa trang; trên máy tính bảng, thẻ lẻ cuối cùng nằm giữa hàng.
- **Chữ ví dụ thiên về một chủ đề.** Các ô nhập ví dụ theo một chủ đề riêng (AI Agent cho chủ shop, khóa Facebook Ads, tên và mã của chủ dự án). Nay ví dụ viết chung, hướng về hội của người đang dùng: tên hội, mô tả hội, tên khóa học, tên nguồn đồng bộ, tên quy tắc tự động, mã giới thiệu, họ tên lúc đăng ký, lời chứng thực ở trang đăng nhập.
