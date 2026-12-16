# Comment trong code

Viết comment khi người đọc cần biết **vì sao** code xử lý theo cách này,
điều kiện nào phải luôn đúng hoặc hậu quả nếu thay đổi cách xử lý.
Nếu khó hiểu vì tên biến hoặc cấu trúc, nên sửa tên hoặc tách hàm trước.

Các ví dụ dưới đây dùng Python và SQL để minh họa. Áp dụng cùng nguyên tắc
với cú pháp comment và công cụ sinh tài liệu của ngôn ngữ đang dùng.

## 1. Khi nào cần comment

| Tình huống | Cách viết |
| --- | --- |
| Có quy tắc nghiệp vụ khó suy ra từ code | Nêu lý do, điều kiện áp dụng và nguồn quy định nếu có. |
| Có giả định về dữ liệu | Ghi đơn vị, múi giờ, cách hiểu giá trị thiếu hoặc cách xử lý bản ghi trùng nếu ảnh hưởng đến kết quả. |
| Phải xử lý tạm một lỗi thư viện | Ghi lỗi, phiên bản bị ảnh hưởng và điều kiện để bỏ cách xử lý tạm. |
| Chọn phương án tối ưu khó hiểu | Giải thích chi phí cần tránh và đánh đổi. Chỉ ghi số liệu đã đo. |
| Code đã tự diễn đạt rõ | Bỏ comment chỉ lặp lại tên hàm hoặc từng câu lệnh. |

Ví dụ, cả hai đoạn dưới đây đều giữ lại số lượng bằng 0. Đoạn sau giải thích
vì sao đổi điều kiện thành `if quantity` sẽ làm sai dữ liệu.

```python
# Kiểm tra quantity khác None.
if quantity is not None:
    quantities.append(quantity)
```

```python
# 0 nghĩa là đã kiểm kê và hết hàng. Chỉ None mới là chưa kiểm kê.
if quantity is not None:
    quantities.append(quantity)
```

Với SQL, đặt comment sát điều kiện mà nó giải thích.

```sql
-- Mốc kết thúc thuộc lô tiếp theo để giao dịch ở ranh giới chỉ được tính một lần.
WHERE event_time >= :batch_start
  AND event_time < :batch_end
```

## 2. Cách trình bày và bảo trì

- Dùng ngôn ngữ nhất quán với file hiện có. Với file mới, ưu tiên tiếng Việt có dấu, giữ nguyên tên kỹ thuật và định danh trong code.
- Đặt comment ngay trên khối liên quan, cùng mức thụt lề. Chỉ viết cuối dòng khi chú thích ngắn và gắn với đúng dòng đó.
- Phải cập nhật hoặc bỏ comment sai trong cùng thay đổi khi sửa logic. Nếu chưa xác minh được lý do, hỏi người phụ trách hoặc tra tài liệu trước khi ghi.
- Không được để lại code đã vô hiệu hóa bằng comment, thông tin xác thực, dữ liệu cá nhân hoặc nội dung hội thoại với agent. Dùng Git để xem phiên bản cũ.

## 3. Docstring và tài liệu API

Hàm, lớp hoặc API công khai có hành vi khó suy ra từ chữ ký phải có
docstring hoặc tài liệu tương đương. Ghi mục đích, đầu vào, đầu ra,
lỗi có thể xảy ra và tác dụng phụ khi có. Với hàm xử lý dữ liệu, nêu rõ
cách hiểu giá trị thiếu, đơn vị hoặc định dạng nếu người gọi cần biết.

```python
def mean_quantity(values: list[int | None]) -> float:
    """Tính tồn kho trung bình trên các kho đã kiểm kê.

    Mỗi phần tử là số sản phẩm tại một kho. Bỏ qua None và tính cả số 0.
    Trả về số sản phẩm trung bình mỗi kho đã kiểm kê.
    Ném ValueError nếu không có kho nào đã kiểm kê.
    """
    counts = [value for value in values if value is not None]
    if not counts:
        raise ValueError("Chưa có dữ liệu kiểm kê")
    return sum(counts) / len(counts)
```

## 4. TODO và FIXME

Giữ `TODO` cho việc cải thiện sau này và `FIXME` cho lỗi đã biết.
Phải ghi việc cần làm và điều kiện để hoàn tất. Nếu có issue, thêm mã
để người đọc tra cứu. Các mã bên dưới chỉ là ví dụ.

```python
# TODO(#42): Bỏ bộ đọc CSV cũ khi mọi nguồn đã chuyển sang Parquet.
# FIXME(#57): Xử lý dấu phẩy trong trường có ngoặc kép trước khi nhận dữ liệu từ nguồn B.
```

Không được dùng `FIXME` để bỏ qua lỗi làm sai kết quả trong phạm vi PR.
Nếu lỗi nằm ngoài phạm vi, phải nêu ảnh hưởng trong [mô tả PR](git.md)
và thống nhất cách theo dõi với người review.
