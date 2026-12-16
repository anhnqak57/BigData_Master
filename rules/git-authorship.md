# Ghi nhận tác giả khi dùng AI

**Chỉ ghi nhận người thực sự đóng góp vào dự án.** Claude, Codex, Gemini
và các AI agent khác không được đứng tên tác giả (`Author`), người tạo
commit (`Committer`) hoặc đồng tác giả (`Co-authored-by`) trong các commit
do nhóm tạo. Phải giữ lại ghi nhận hợp lệ của những người cùng làm việc.

Git lưu danh tính khi tạo commit. Đổi tài khoản dùng để push hoặc sửa
`user.email` sau đó không sửa được commit cũ. GitHub có thể ghi nhận
[đồng tác giả từ nội dung commit](https://docs.github.com/en/pull-requests/how-tos/commit-changes/creating-a-commit-with-multiple-authors).
Vì vậy cần kiểm tra cả danh tính lẫn thông điệp commit trước khi push.
Việc mô tả cách dùng AI trong PR vẫn được phép và phải tuân thủ yêu cầu
công khai của dự án hoặc tổ chức, nếu có.

## 1. Kiểm tra Git trên từng máy hoặc môi trường làm việc

Chạy trong repo, từ đúng terminal hoặc môi trường mà công cụ dùng để commit.

```bash
git var GIT_AUTHOR_IDENT
git var GIT_COMMITTER_IDENT
```

Với commit mới do bạn tự viết và tạo, cả hai dòng phải hiển thị tên và
email của bạn. Dùng [email liên kết với tài khoản GitHub](https://docs.github.com/en/account-and-profile/how-tos/email-preferences/setting-your-commit-email-address)
hoặc địa chỉ `noreply` do GitHub cấp trong **Settings → Emails**.
Khi áp dụng commit của người khác, giữ nguyên tác giả gốc.

Nếu thiếu hoặc sai, người dùng tự thay hai giá trị mẫu dưới đây rồi chạy
lệnh. `--local` giới hạn thay đổi trong repo hiện tại.

```bash
git config --local user.name "Tên của bạn"
git config --local user.email "email-cua-ban@example.com"
```

Chạy lại hai lệnh [`git var`](https://git-scm.com/docs/git-var).
Nếu vẫn sai, kiểm tra biến môi trường `GIT_AUTHOR_NAME`, `GIT_AUTHOR_EMAIL`,
`GIT_COMMITTER_NAME`, `GIT_COMMITTER_EMAIL` và tùy chọn `--author` của công cụ.
Agent không được tự đặt tên, email hoặc dùng tài khoản của người khác.

## 2. Cấu hình công cụ

Các file dưới đây nằm ở thư mục gốc của repo. Mở phiên mới sau khi cập nhật
để công cụ nạp lại hướng dẫn.

| Công cụ | Cấu hình của repo và cách kiểm tra |
| --- | --- |
| [Claude Code](https://code.claude.com/docs/en/settings-reference#attribution) | [`.claude/settings.json`](../.claude/settings.json) đặt `attribution.commit` thành chuỗi rỗng để tắt phần ghi công tự động trong commit. [CLAUDE.md](../CLAUDE.md) nhập hướng dẫn chung. Kiểm tra nguồn cấu hình bằng `/status` nếu vẫn thấy dòng ghi công. |
| [Codex](https://developers.openai.com/codex/guides/agents-md/) | [AGENTS.md](../AGENTS.md) quy định cách tạo và kiểm tra commit. Yêu cầu Codex tóm tắt quy tắc tác giả trước khi giao việc Git. Nếu thiếu, kiểm tra `AGENTS.override.md` và hướng dẫn trong thư mục con. |
| [Gemini CLI](https://geminicli.com/docs/cli/gemini-md/) | [GEMINI.md](../GEMINI.md) nhập `@./AGENTS.md`. Dùng `/memory show` để xác nhận quy tắc đã được nạp. |
| Agent, IDE hoặc bot khác | Nạp [AGENTS.md](../AGENTS.md) vào hướng dẫn dự án. Tắt tùy chọn tự thêm đồng tác giả AI trong công cụ, tiện ích tạo commit hoặc mẫu commit nếu có. |

Nếu công cụ chạy trên cloud, bắt buộc dùng danh tính bot hoặc tự thêm
đồng tác giả AI mà không thể tắt, chỉ dùng công cụ để đề xuất bản sửa.
Người đóng góp xem lại diff, kiểm thử rồi tự tạo commit từ các thay đổi
đã duyệt trong môi trường có danh tính đúng. Không dùng tài khoản agent
để mở PR nếu nền tảng sẽ lấy tài khoản đó làm tác giả commit squash.

## 3. Kiểm tra trước khi push và merge

Với nhánh làm việc dựa trên `main`, cập nhật thông tin remote rồi đọc
toàn bộ commit riêng của nhánh, kể cả khi nhánh chưa có upstream.

```bash
git fetch origin
git log --format=fuller origin/main..HEAD
```

- [ ] Đối chiếu tên và email trên hai dòng `Author` và `Commit` của từng commit. Dòng `Commit` là người tạo commit.
- [ ] Đọc toàn bộ thông điệp, kể cả các dòng `Co-authored-by:` ở cuối, bất kể cách viết hoa. Chỉ giữ đồng tác giả là người thực sự đóng góp.
- [ ] Nếu chưa xác định được một danh tính, dừng push và xác minh với người đóng góp.
- [ ] Trước khi xác nhận [Squash and merge](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/configuring-commit-squashing-for-pull-requests), kiểm tra lại tác giả và thông điệp GitHub đề xuất. Nội dung có thể được tổng hợp từ nhiều commit hoặc mô tả PR.

Các lệnh trên chỉ hiển thị thông tin để kiểm tra. Repo chưa cài hook chặn push.

## 4. Nếu đã ghi nhầm agent

Chỉ áp dụng cách sau cho **commit mới nhất của chính bạn, chưa push**.
Chạy `git diff --cached` và bảo đảm không có thay đổi đang chờ commit.

- Nếu chỉ sai dòng đồng tác giả, chạy `git commit --amend`, xóa đúng dòng ghi tên AI và lưu. Giữ các đồng tác giả thật.
- Nếu chính bạn là tác giả nhưng Git đã ghi tên agent, sửa cấu hình ở bước 1 rồi chạy [`git commit --amend --reset-author`](https://git-scm.com/docs/git-commit). Kiểm tra cả nội dung trong trình soạn thảo trước khi lưu.

Chạy lại bước 3. Nếu lỗi nằm ở commit cũ hơn hoặc đã push, báo người
phụ trách nhánh trước khi xử lý. Không tự viết lại lịch sử chung hoặc
force-push. Thay đổi cấu hình chỉ có hiệu lực với các commit sau đó.
