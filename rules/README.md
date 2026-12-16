# Quy tắc phát triển

Các quy tắc này áp dụng cho lập trình viên và AI agent trong toàn bộ repo.
Người tạo pull request (PR) chịu trách nhiệm kiểm tra mọi thay đổi trong PR,
kể cả phần do agent tạo.

| Khi cần | Tài liệu |
| --- | --- |
| Đặt tên nhánh, đồng bộ code, commit, tạo PR, review và merge | [Quy trình Git](git.md) |
| Cấu hình Git, Claude Code, Codex, Gemini CLI và kiểm tra tác giả trước khi push | [Ghi nhận tác giả khi dùng AI](git-authorship.md) |
| Quyết định khi nào cần comment, viết docstring và ghi TODO | [Comment trong code](code-comments.md) |

## Cách áp dụng

- **Phải** và **không được** là yêu cầu bắt buộc. **Nên** là khuyến nghị.
- Trước khi sửa, kiểm tra nhánh hiện tại và thay đổi đang có bằng `git status --short --branch`. Giữ nguyên phần việc của người khác.
- Mỗi PR giải quyết một mục tiêu. Nếu cần thay đổi quy tắc, cập nhật tài liệu tương ứng trong `rules/` và giải thích lý do trong PR.
- Nếu cần ngoại lệ, ghi rõ quy tắc, lý do, phạm vi và cách giảm rủi ro trong PR. Người review phải đồng ý trước khi merge.

## Khi giao việc cho AI agent

- Agent tuân theo cùng quy trình với lập trình viên. Nếu yêu cầu và quy tắc mâu thuẫn, agent phải nêu điểm vướng và làm rõ trước khi thực hiện phần bị ảnh hưởng.
- Agent chỉ commit, push, mở PR hoặc merge khi người dùng đã giao quyền thực hiện thao tác tương ứng. Yêu cầu viết hoặc sửa code tự nó chưa bao gồm các thao tác này.
- Khi bàn giao, agent phải nêu thay đổi, cách kiểm tra, kết quả và phần chưa xác minh. Nếu chưa chạy được kiểm thử, ghi rõ nguyên nhân.

## Trước khi gửi review

- [ ] Tên nhánh, commit và tiêu đề PR đúng quy ước.
- [ ] Đã kiểm tra tác giả, người tạo commit và đồng tác giả của từng commit trong PR. Không có AI agent trong các trường này.
- [ ] Đã đọc lại diff, loại bỏ thay đổi ngoài phạm vi, dữ liệu riêng tư và thông tin xác thực.
- [ ] Đã cập nhật comment và tài liệu bị ảnh hưởng.
- [ ] Đã ghi kết quả kiểm tra, giới hạn và rủi ro còn lại vào PR.
