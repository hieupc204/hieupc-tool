# {{repoName}}

## Stack
- React Native (Expo) (Expo SDK 52), TypeScript

## Lệnh
- Chạy dev: `npx expo start`
- Build: `eas build`
- Test: `npm test`
- Lint: `npm run lint`

## Cấu trúc
- `app/` expo-router
- `components/`
- `hooks/`
- `services/`
- `assets/`

## Quy tắc
- Đọc @docs/01_ARCHITECTURE.md và @docs/02_CODING_CONVENTIONS.md trước khi sửa code
- Route theo thư mục app/ (expo-router)
- Style bằng StyleSheet hoặc token dùng chung
- Gọi API qua services/
- Không commit .env, không sửa .expo/

## Khi xong việc
- Chạy test và lint, sửa hết lỗi rồi mới báo xong