# Hanshin LMS Alert: Cloudflare Pages 통합형

이 버전은 HTML에 Worker 주소나 대시보드 조회 토큰을 입력하지 않습니다. Pages Functions가 동일한 사이트에서 `/api/*` API를 제공합니다.

## 구성
- `index.html`: 대시보드
- `functions/api/activities.js`: D1 조회 API
- `functions/api/sync.js`: LMS 수집 데이터 저장 API
- `schema.sql`: D1 스키마
- `wrangler.toml`: Pages + D1 바인딩 설정
- `bookmarklet/collector-bookmarklet.txt`: LMS 수집 북마클릿

## 배포
1. GitHub 저장소 루트에 이 패키지의 파일을 올리고 Cloudflare Pages에서 저장소를 연결합니다.
2. Framework preset: None, Build command: 비움, Build output directory: `.` 로 설정합니다.
3. Cloudflare Pages 프로젝트의 Settings > Functions > D1 database bindings에서 binding name을 `DB`로 하여 신규 D1을 연결합니다.
4. `schema.sql`을 D1 콘솔에서 실행합니다.
5. Pages 프로젝트의 Settings > Variables and Secrets에 `COLLECTOR_TOKEN`을 Secret으로 추가하고, `ALLOWED_ORIGINS`에 `https://lms.hs.ac.kr`을 입력합니다.
6. `wrangler.toml`을 사용할 경우 `database_id`를 실제 D1 ID로 교체합니다.

## 개인정보 보호
`GET /api/activities`는 별도 조회 토큰을 요구하지 않습니다. LMS 학습정보 보호를 위해 Cloudflare Zero Trust > Access에서 대시보드 도메인과 `/api/activities`를 이메일 인증 등으로 보호해야 합니다. `/api/sync`는 북마클릿의 `COLLECTOR_TOKEN`으로 인증합니다. Access를 경로 단위로 적용할 때 `/api/sync`는 Access 로그인 예외로 두되 토큰 인증은 유지해야 LMS 브라우저에서 전송할 수 있습니다. 공개 상태로 두면 다른 사람도 학습 데이터를 조회할 수 있습니다.

## 북마클릿
`bookmarklet/collector-bookmarklet.txt`에서 Pages 주소와 `COLLECTOR_TOKEN`을 바꾸고 한 줄 전체를 북마크 URL로 저장합니다. LMS 로그인 상태에서 LMS 페이지에서 실행합니다.

## 동작 한계
LMS 로그인 세션은 사용자 브라우저에 남아 있습니다. 북마클릿이 LMS의 `doTodoList.dunet`에서 `proceedable` 항목을 읽어 Pages API로 전송합니다. 비밀번호, 쿠키, 세션 ID, access token, 원본 HTML은 전송하지 않습니다. 대시보드는 5초마다 새 데이터를 확인하지만 LMS 데이터 수집 자체는 북마클릿을 실행할 때 이뤄집니다. 브라우저 내 화면 알림만 구현했으며 Web Push는 포함하지 않습니다.
