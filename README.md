# Hanshin LMS Alert · Cloudflare Workers + GitHub

이 패키지는 Pages Functions가 아닌 **Cloudflare Workers** 배포용입니다.

## 파일 구조
- `src/index.js`: Worker 진입점 및 `/api/activities`, `/api/sync` API
- `public/index.html`: 대시보드 화면
- `schema.sql`: D1 테이블 생성 SQL
- `wrangler.toml`: Worker, 정적 자산, D1 설정
- `bookmarklet/collector-bookmarklet.txt`: LMS 수집 북마클릿

## 설정 순서

1. GitHub 저장소의 기존 파일을 이 ZIP의 구조로 교체하고 커밋/푸시합니다.
2. Cloudflare D1에서 `hanshin-lms-alert-db`를 만들고 SQL 편집기에서 `schema.sql` 전체를 실행합니다.
3. D1 상세 화면에서 Database ID를 복사해 `wrangler.toml`의 `PASTE_D1_DATABASE_ID`를 실제 값으로 교체하고 다시 푸시합니다.
4. Worker > Settings > Bindings에서 D1 database binding을 추가합니다.
   - Variable name: `DB`
   - D1 database: `hanshin-lms-alert-db`
   - Production 값 사용: 체크
5. Worker > Settings > Variables and Secrets에서 추가합니다.
   - `COLLECTOR_TOKEN`: Secret, 길고 무작위인 값
   - `ALLOWED_ORIGINS`: Text/Variable, `https://lms.hs.ac.kr`
6. GitHub 연동 배포가 성공했는지 확인합니다. Worker 주소에서 대시보드가 열리고 `/api/activities`에서 JSON 응답이 오는지 확인합니다.
7. `bookmarklet/collector-bookmarklet.txt`에서 `https://YOUR-WORKER-DOMAIN/api/sync`와 `REPLACE_WITH_COLLECTOR_TOKEN`을 실제 값으로 바꾸고 북마크 URL로 저장합니다. LMS에 로그인한 상태에서 실행합니다.

## 보안 주의
`GET /api/activities`는 현재 별도 인증이 없습니다. 이 API가 공개되면 강의/공지 데이터도 공개됩니다. Cloudflare Access 등으로 대시보드와 `/api/activities`를 보호하세요. 단, 사이트 전체에 Access를 적용하면 북마클릿의 `/api/sync`도 막힐 수 있으므로 `/api/sync`는 Access 인증 예외로 두고 `COLLECTOR_TOKEN` 인증을 유지해야 합니다. CORS는 인증 수단이 아닙니다.

## 동작 한계
대시보드는 API를 5초마다 확인합니다. LMS 데이터 자체는 로그인한 LMS 브라우저에서 북마클릿을 실행할 때 수집됩니다. 비밀번호, 쿠키, 세션 ID, 원본 HTML은 전송하지 않습니다. Web Push는 포함하지 않습니다.
