# {{repoName}}

## Stack
- Java Spring Boot (Spring Boot 3 · Java 21), Java

## Lệnh
- Chạy dev: `./mvnw spring-boot:run`
- Build: `./mvnw package -DskipTests`
- Test: `./mvnw test`
- Lint: `./mvnw spotless:check`

## Cấu trúc
- `src/main/java/com/acme/app/`
- `src/main/resources/`
- `src/test/java/`
- `pom.xml`

## Quy tắc
- Đọc @docs/01_ARCHITECTURE.md và @docs/02_CODING_CONVENTIONS.md trước khi sửa code
- controller → service → repository, DTO tách khỏi entity
- Migration bằng Flyway trong db/migration
- Cấu hình theo profile application-<env>.yml
- Không commit .env, không sửa target/

## Khi xong việc
- Chạy test và lint, sửa hết lỗi rồi mới báo xong