-- Phí giao dịch theo gói (chủ dự án chốt ngày 28/11/2026): cột fee_bps, phần vạn (1000 = 10%). null thì lấy mức mặc định
-- trong code (Miễn phí và Khởi đầu 10%, Chuyên nghiệp 5%, Không giới hạn 3%). Chỉ thêm cột: giá, trần và phí của bảng gói
-- là dữ liệu quản trị, cập nhật ở Hệ thống, Gói nền tảng (hoặc bằng câu lệnh riêng lúc merge), không nằm trong migration.
-- Viết IF NOT EXISTS để chạy lại được: migration này được áp dụng tay lên database thật trước khi merge.
ALTER TABLE "plans" ADD COLUMN IF NOT EXISTS "fee_bps" integer;
