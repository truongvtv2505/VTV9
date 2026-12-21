# Kiểm duyệt video trước phát sóng

Ứng dụng chạy hoàn toàn trên máy, không cần tài khoản hay internet. FFmpeg và các mô hình AI đã nằm trong gói.

## Tạo bộ cài (làm một lần, cần người có tài khoản GitHub)
1. Tạo kho lưu trữ riêng tư trên GitHub và tải toàn bộ thư mục này lên.
2. Vào tab Actions, chọn "build", bấm "Run workflow".
3. Khi chạy xong, tải tệp .exe (Windows) hoặc .dmg (Mac) ở mục Artifacts rồi chuyển cho mọi người.

Người dùng chỉ cần bấm đúp bộ cài. Windows có thể hiện cảnh báo SmartScreen, chọn "More info" rồi "Run anyway"; Mac chọn chuột phải, Open ở lần đầu, vì bộ cài chưa ký số.

## Chạy thử trên máy lập trình
`npm install` rồi `npm start`. Thử không giao diện: `node core.js video.mp4 3 "Nguyễn Văn Ánh"`.
