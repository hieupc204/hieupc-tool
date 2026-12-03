# {{repoName}}

## Stack
- Flutter (Flutter 3.27), Dart

## Lệnh
- Chạy dev: `flutter run`
- Build: `flutter build apk`
- Test: `flutter test`
- Lint: `flutter analyze`

## Cấu trúc
- `lib/`
- `test/`
- `pubspec.yaml`

## Quy tắc
- Đọc @docs/01_ARCHITECTURE.md và @docs/02_CODING_CONVENTIONS.md trước khi sửa code
- Feature-first: data / domain / presentation
- State quản lý bằng Riverpod
- Không gọi API trong widget
- Không commit .env, không sửa build/

## Khi xong việc
- Chạy test và lint, sửa hết lỗi rồi mới báo xong