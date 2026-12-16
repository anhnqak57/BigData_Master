# Quy trình Git

Mỗi thay đổi đi từ một nhánh riêng qua pull request (PR) vào `main`.
Không được commit hoặc push trực tiếp lên `main`.

## 1. Chọn loại thay đổi và đặt tên nhánh

Dùng cùng bộ loại (`type`) cho nhánh, commit và tiêu đề PR.
Chọn loại của mục tiêu chính cho nhánh và PR. Từng commit có thể có loại riêng.

| Loại | Dùng khi | Ví dụ nhánh |
| --- | --- | --- |
| `feat` | Thêm tính năng | `feat/import-csv` |
| `fix` | Sửa lỗi | `fix/skip-empty-rows` |
| `docs` | Cập nhật tài liệu hoặc chỉ sửa comment | `docs/development-rules` |
| `refactor` | Đổi cấu trúc, giữ nguyên hành vi | `refactor/split-parser` |
| `perf` | Cải thiện hiệu năng | `perf/reduce-shuffle` |
| `test` | Bổ sung hoặc sửa kiểm thử | `test/invalid-dates` |
| `build` | Đổi cách build hoặc thư viện phụ thuộc | `build/update-spark` |
| `ci` | Đổi quy trình kiểm tra tự động | `ci/run-unit-tests` |
| `chore` | Bảo trì công cụ hoặc cấu hình khác | `chore/configure-linter` |

Tên nhánh phải theo mẫu `<type>/<mô-tả>`. Viết mô tả ngắn bằng tiếng Anh,
dùng chữ thường `a-z`, chữ số và dấu gạch nối đơn giữa các từ.
Nếu có mã issue, có thể đặt số ở đầu mô tả, ví dụ `fix/42-skip-empty-rows`.
Tránh tên mơ hồ như `fix/update` hoặc tên riêng như `quoc-working`.

## 2. Tạo nhánh và đồng bộ

Kiểm tra `git status --short --branch` trước khi chuyển nhánh. Nếu có thay đổi
chưa lưu vào commit, xác định chúng thuộc phần việc nào trước khi tiếp tục.
Không được tự ý xóa hoặc cất thay đổi của người khác.

Ví dụ tạo nhánh từ `main` đã cập nhật khi thư mục làm việc sạch.

```bash
git switch main
git pull --ff-only origin main
git switch -c fix/skip-empty-rows
```

Nếu pull thất bại vì lịch sử phân kỳ, kiểm tra các commit khác biệt bằng
`git log --oneline --left-right main...origin/main` trước khi xử lý.
Không dùng `reset --hard` để ép đồng bộ.

Khi cần cập nhật nhánh công việc theo `main`, chạy các lệnh sau **trên nhánh công việc**.

```bash
git fetch origin
git merge origin/main
```

Nếu có xung đột, dùng `git status` để xác định file, đọc cả hai phía,
sửa từng phần và chạy lại kiểm thử. Dùng `git add <file>` cho từng file đã sửa,
rồi `git merge --continue`. Nếu chưa rõ hành vi cần giữ, hỏi tác giả phần liên quan
hoặc dùng `git merge --abort` để hủy lần merge đang dở.
Không được force-push lên `main` hoặc nhánh dùng chung.

## 3. Viết commit

Trước khi commit, phải kiểm tra danh tính Git theo
[hướng dẫn ghi nhận tác giả khi dùng AI](git-authorship.md).
Giữ đúng tên và email của người đóng góp, không thêm AI làm đồng tác giả.

Tiêu đề theo dạng Conventional Commits, với phạm vi (`scope`) tùy chọn.

```text
<type>[(<scope>)][!]: <mô tả>
```

- Dùng loại trong bảng trên. Nếu có scope, dùng tên ngắn của phần bị ảnh hưởng như `parser` hoặc `rules`.
- Viết mô tả bằng tiếng Việt hoặc tiếng Anh, bắt đầu bằng động từ, nêu rõ thay đổi và bỏ dấu chấm cuối. Nên giữ cả tiêu đề trong 72 ký tự.
- Nếu thay đổi làm mất tương thích, thêm `!` trước dấu hai chấm và ghi cách chuyển đổi trong phần `BREAKING CHANGE:` sau một dòng trống.
- Mỗi commit nên có một mục đích và có thể kiểm tra độc lập. Quy ước tiêu đề áp dụng cho commit do người đóng góp tự viết. Giữ thông điệp mặc định cho commit đồng bộ hoặc hoàn tác do Git tạo.

| Tránh | Nên viết |
| --- | --- |
| `update` | `docs(rules): thêm quy tắc review pull request` |
| `fix bug` | `fix(parser): bỏ qua dòng trống khi đọc CSV` |
| `add tests` | `test(parser): kiểm tra tệp CSV chỉ có dòng trống` |

Ví dụ kiểm tra đúng phần sắp commit rồi đẩy nhánh lên remote lần đầu.
Thay đường dẫn và tên nhánh theo công việc thực tế.

```bash
git add -- src/parser.py tests/test_parser.py
git diff --cached
git diff --cached --check
git commit -m "fix(parser): bỏ qua dòng trống khi đọc CSV"
git fetch origin
git log --format=fuller origin/main..HEAD
```

Kiểm tra từng commit theo [quy tắc ghi nhận tác giả](git-authorship.md).
Chỉ push sau khi xác nhận các danh tính và nội dung commit đều đúng.

```bash
git push -u origin fix/skip-empty-rows
```

## 4. Mở pull request

Chọn nhánh đích `main`. Tiêu đề PR phải theo mẫu tiêu đề commit và mô tả
kết quả của toàn bộ PR. Dùng trạng thái Draft khi còn việc cần hoàn thành.
Trước khi yêu cầu review, đọc lại danh sách file và diff trên PR.

Sao chép mẫu dưới đây vào phần mô tả PR. Thay các dòng hướng dẫn bằng thông tin thực tế.

```markdown
## Mục tiêu
Vấn đề cần giải quyết, hành vi mong muốn và liên kết issue nếu có.

## Thay đổi
- Nêu các thay đổi chính và phần nằm ngoài phạm vi nếu dễ gây nhầm lẫn.

## Kiểm tra
- Ghi lệnh hoặc các bước đã chạy, kết quả mong đợi và kết quả thực tế.
- Ghi phần chưa kiểm tra và lý do, nếu có.

## Rủi ro và hoàn tác
Nêu ảnh hưởng đến dữ liệu, tương thích và cách hoàn tác, hoặc giải thích vì sao rủi ro thấp.
```

Với thay đổi xử lý dữ liệu, nên kèm ví dụ đầu vào và đầu ra đã ẩn danh hoặc
dữ liệu giả lập. Với PR chỉ sửa tài liệu, kiểm tra liên kết, ví dụ và định dạng.

## 5. Review và merge

1. Người review kiểm tra tính đúng đắn, trường hợp biên, bằng chứng kiểm thử và [comment trong code](code-comments.md). Phân biệt rõ lỗi cần sửa với gợi ý tùy chọn.
2. Tác giả xử lý các yêu cầu sửa, trả lời nhận xét và chạy lại các kiểm tra bị ảnh hưởng. Nếu logic thay đổi sau khi được duyệt, yêu cầu review lại.
3. Chỉ merge khi PR đã sẵn sàng, hết xung đột, các kiểm tra bắt buộc đều đạt và mọi yêu cầu sửa đã được xử lý. Với nhóm có nhiều người, cần ít nhất một người khác duyệt. Nếu repo chỉ có một người, tự review toàn bộ diff và ghi kết quả vào PR.
4. Chọn **Squash and merge** để mỗi PR tạo một commit trên `main`. Trước khi xác nhận, kiểm tra tác giả, tiêu đề và toàn bộ nội dung commit cuối. Giữ thông tin về thay đổi mất tương thích và đồng tác giả thật. Không merge nếu agent sẽ được ghi nhận là tác giả hoặc đồng tác giả.
5. Xác nhận PR đã merge vào `main` trước khi dọn nhánh. Chỉ xóa nhánh khi không còn ai sử dụng và không còn thay đổi chưa tích hợp.

## 6. Hoàn tác sau khi merge

Tạo nhánh từ `main` mới nhất, ví dụ `fix/revert-csv-import`.
Dùng `git revert <mã-commit-squash>` với mã commit trên `main`, kiểm tra
kết quả và mở PR có tiêu đề theo quy ước, ví dụ
`fix(parser): hoàn tác thay đổi cách đọc CSV`. Liên kết đến PR gốc và nêu
lý do hoàn tác. Nếu đã thay đổi dữ liệu bên ngoài Git, ghi thêm cách khôi phục
dữ liệu trong PR.
