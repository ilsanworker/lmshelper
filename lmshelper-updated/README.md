# Hanshin LMS Alert · Cloudflare Workers (GitHub 연동)

이 프로젝트는 **Cloudflare Workers + Static Assets + D1** 구성입니다. Pages Functions를 사용하지 않습니다.

## 파일 구조

- `src/index.js`: Worker 진입점 및 API 라우팅
- `public/index.html`: 대시보드
- `schema.sql`: D1 테이블 생성 SQL
- `wrangler.toml`: Worker 및 정적 자산 설정
- `bookmarklet/collector-bookmarklet.txt`: LMS 로그인 브라우저에서 실행할 수집 북마클릿

## 1. GitHub 저장소 업데이트

ZIP의 파일과 폴더를 저장소 최상위(root)에 그대로 올립니다. 저장소 최상위에 `wrangler.toml`, `src/`, `public/`가 있어야 합니다. `hanshin-lms-alert/` 같은 추가 상위 폴더 안에 넣지 마세요.

커밋하고 푸시합니다.

## 2. Cloudflare Git 배포 설정

Cloudflare 대시보드에서 GitHub 저장소에 연결된 **Worker**를 선택하고 Build 설정을 다음과 같이 지정합니다.

- Root directory: `/` 또는 비워두기
- Build command: 비워두기
- Deploy command: `npx wrangler deploy`

`--assets=./dist`를 추가하지 마세요. 정적 파일 디렉터리는 `wrangler.toml`의 `./public`으로 지정되어 있습니다.

첫 배포에서는 D1 바인딩을 아직 추가하지 않습니다. 첫 배포가 성공해 Worker 스크립트가 생성된 다음 단계에서 연결합니다.

## 3. D1 생성 및 스키마 적용

1. Cloudflare D1에서 `hanshin-lms-alert-db` 데이터베이스를 생성합니다.
2. 해당 데이터베이스의 SQL Console에서 이 저장소의 `schema.sql` 전체를 실행합니다.
3. 테이블 `activities`, `sync_state`가 생성됐는지 확인합니다.

## 4. Worker에 D1 바인딩 추가

첫 배포가 성공한 뒤 Worker의 Settings → Bindings에서 D1 database binding을 추가합니다.

- Variable name: `DB`
- D1 database: `hanshin-lms-alert-db`
- Production 값 사용: 체크

**`DB`라는 바인딩은 대시보드에서 한 번만 추가합니다.** `wrangler.toml`에는 D1 블록을 넣지 않았으므로 Database ID를 복사하거나 파일에 붙여넣을 필요가 없습니다. 저장 후 재배포하거나 설정 변경을 적용합니다.

## 5. Worker 환경변수

Settings → Variables and Secrets에서 다음을 설정합니다.

- `COLLECTOR_TOKEN`: Secret. 충분히 길고 무작위인 문자열
- `ALLOWED_ORIGINS`: Text/Variable. 값은 `https://lms.hs.ac.kr`

설정 후 배포를 다시 실행합니다.

## 6. 확인

Worker 주소를 `https://YOUR-WORKER.workers.dev`라고 가정하면 다음을 확인합니다.

- `/` : 대시보드 HTML 표시
- `/api/activities` : D1이 연결되고 스키마가 적용됐다면 JSON 응답. 아직 연결되지 않았다면 `database_not_configured` 또는 스키마 관련 오류가 표시됩니다.

## 7. 북마클릿 설정

`bookmarklet/collector-bookmarklet.txt`에서 다음 두 값을 교체합니다.

- `https://YOUR-WORKER-DOMAIN/api/sync` → 실제 Worker 주소 + `/api/sync`
- `REPLACE_WITH_COLLECTOR_TOKEN` → Worker에 설정한 `COLLECTOR_TOKEN` 값

내용 전체를 북마크 URL로 저장하고, 한신대 LMS에 로그인한 상태에서 해당 북마크를 실행합니다.

## 보안 및 동작 한계

- `/api/activities`는 별도 로그인 인증을 구현하지 않았습니다. 실제 강의/학습 정보가 들어가기 전에 Cloudflare Access 등으로 대시보드와 조회 API를 보호하세요.
- `/api/sync`는 LMS origin 허용 목록과 `COLLECTOR_TOKEN`을 확인합니다. Access로 보호할 경우 `/api/sync` 경로는 Access 로그인 예외로 두어야 북마클릿의 교차 출처 요청이 동작합니다.
- CORS는 인증 수단이 아닙니다. 북마클릿 안의 토큰도 사용자 브라우저에 존재하므로 강력한 비밀 저장소로 간주하면 안 됩니다.
- 대시보드는 5초마다 Worker API를 조회합니다. LMS 데이터 자체는 LMS에 로그인한 브라우저에서 북마클릿을 실행할 때만 수집됩니다.
- LMS 비밀번호, 쿠키, 세션 ID, 원본 HTML은 Worker로 전송하지 않습니다.
- Web Push 알림은 포함하지 않습니다.
