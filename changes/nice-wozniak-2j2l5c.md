---
bump: minor
---

Quản trị hệ thống ghim được hội bất kỳ lên đầu trang Khám phá (chủ dự án yêu cầu ngày 02/12/2026). **Có migration** `0027_discover_pins`: thêm cột `communities.pinned_at`, để trống được, không đụng dữ liệu cũ. Chạy migration lên database thật trước khi merge.

### Thêm

- **Ghim hội lên đầu Khám phá.** Ở Quản trị hệ thống > Hội, mỗi hội đang hoạt động có nút Ghim; hội đã ghim có nhãn "Đang ghim" và nút Bỏ ghim. Hội ghim luôn đứng đầu danh sách Cộng đồng nổi bật, ghim trước đứng trước; bỏ ghim thì hội về chỗ cũ. Chip "Đang ghim" lọc ra các hội đang ghim theo đúng thứ tự hiện ở Khám phá. Hội đang ẩn khỏi Khám phá vẫn ghim được, trang báo rõ là chưa hiện; hội hiện lại thì lên đầu ngay. Khách chưa đăng nhập thấy thứ tự mới sau khoảng 1 phút (bộ nhớ đệm của trang Khám phá).

## Quyết định

**Ghim hội ở Khám phá do quản trị hệ thống làm, lưu bằng mốc thời gian ghim** ({version}, chủ dự án yêu cầu ngày 02/12/2026). Chủ dự án muốn tự chọn hội nào đứng đầu trang Khám phá, ghim hay bỏ ghim lúc nào cũng được, thay vì sửa tay trong database. Cột `communities.pinned_at`: null là không ghim, có giá trị thì hội đứng đầu, xếp theo mốc ghim (ghim trước đứng trước), sau đó mới tới thứ tự cũ (hoạt động 7 ngày, số thành viên). Ghim chỉ đổi thứ tự: hội vẫn phải đang hoạt động và cho hiện ở Khám phá mới có trong danh sách. Chỉ quản trị hệ thống ghim được; mỗi lần ghim, bỏ ghim ghi vào nhật ký (`community.pin`, `community.unpin`).
