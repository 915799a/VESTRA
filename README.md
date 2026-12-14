# VESTRA UNIVERSE

완전히 가상으로 구성된 금융·경제·사회 시뮬레이션 플랫폼입니다.
기준 문서: `VESTRA 통합 기획서 PRD v0.4`

> 현재 단계: **PHASE 0 (개발 기반)** — 은행·주식·경제·뉴스 엔진은 아직 구현하지 않았습니다.

## PHASE 0에 포함된 것

- Node.js + Express 서버 (`src/`)
- 환경변수 검증 (`src/config/env.js`) — 잘못된 설정이면 서버가 시작 전에 이유를 알려주고 종료
- JSON 로깅(민감값 자동 가림), 요청 ID, 공통 오류 응답 형식
- PostgreSQL 연결 확인 + Prisma 초기 설정 (`prisma/`)
- `GET /api/v1/health` 상태 확인 API
- 모바일 우선 상태 확인 화면 (`public/index.html`)
- 자동 테스트 (`tests/`)

## 폴더 구조

```
public/      정적 프런트엔드 (HTML/CSS/JS)
src/         서버 코드 (config, middleware, routes, services, simulation, websocket, utils, db)
prisma/      DB 스키마와 마이그레이션
tests/       자동 테스트
```

## 환경변수

`.env.example` 참고. 실제 값은 **호스팅 대시보드의 환경변수 설정**에 입력합니다. 채팅·저장소에 올리지 마세요.

| 이름 | 설명 | 기본값 |
|---|---|---|
| `NODE_ENV` | development / test / production | development |
| `PORT` | 서버 포트 (호스팅이 자동 지정하는 경우가 많음) | 3000 |
| `HOST` | 바인딩 주소 | 0.0.0.0 |
| `LOG_LEVEL` | debug / info / warn / error | 운영 info, 그 외 debug |
| `DATABASE_URL` | PostgreSQL 접속 주소 | 운영에서는 필수 |

## 호스팅 설정 (Node.js + PostgreSQL을 지원하는 어느 곳이든 가능)

특정 업체에 종속되지 않습니다. 호스팅에서 아래 값만 맞추면 됩니다.

- 빌드 명령: `npm install && npm run build`
- 시작 명령: `npm run start:prod` (DB 마이그레이션 적용 후 서버 시작)
- 환경변수: `NODE_ENV=production`, `DATABASE_URL=<호스팅의 PostgreSQL 주소>`
- 헬스 체크 경로: `/api/v1/health`

## 로컬 실행 (선택 사항 · 일반 사용자는 필요 없음)

```
npm install
npm run build
npm test
npm start
```

## 상태 확인 API

`GET /api/v1/health` → DB 정상 시 200, DB 연결 실패 시 503(`status: degraded`).
DB가 설정되지 않은 개발 환경에서는 `database.status`가 `not_configured`로 표시됩니다.

## 규칙

- 금융·시장 데이터는 서버/DB가 기준이며, 스키마 변경은 마이그레이션으로만 합니다.
- 비밀값은 코드와 저장소에 포함하지 않습니다.
