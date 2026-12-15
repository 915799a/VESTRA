# VESTRA UNIVERSE

완전히 가상으로 구성된 금융·경제·사회 시뮬레이션 플랫폼입니다.
기준 문서: `VESTRA 통합 기획서 PRD v0.4`

> 현재 단계: **PHASE 2.5 (입출금 제거) — PHASE 2 (가상 기업 55개·종목 데이터)** 기반 — 주문·체결(PHASE 3), 경제·뉴스 엔진은 아직 구현하지 않았습니다.

## PHASE 0에 포함된 것

- Node.js + Express 서버 (`src/`)
- 환경변수 검증 (`src/config/env.js`) — 잘못된 설정이면 서버가 시작 전에 이유를 알려주고 종료
- JSON 로깅(민감값 자동 가림), 요청 ID, 공통 오류 응답 형식
- PostgreSQL 연결 확인 + Prisma 초기 설정 (`prisma/`)
- `GET /api/v1/health` 상태 확인 API
- 모바일 우선 상태 확인 화면 (`public/index.html`)
- 자동 테스트 (`tests/`)

## PHASE 1에 포함된 것

- 회원가입/로그인/로그아웃/비밀번호 변경 (HTTP-only 쿠키 세션, 7일)
- 가입 시 가상 은행 계좌(12자리) 자동 발급 + 가입 지급금(기본 1,000,000 VL)
- 사용자 간 송금 (계좌번호 또는 닉네임), 거래 내역(필터·페이지), 거래 명세서
- **입금·출금 기능은 제공하지 않습니다** (PHASE 2.5에서 제거). 가상 화폐는 가입 지급금으로만 새로 발행되고, 이후에는 사용자 간 송금으로만 이동합니다 (기획서 4.3·4.4와 다른 의도적 변경)
- 복식부기 거래 원장: 모든 거래는 차변=대변으로 기록, 계좌 잔액은 원장과 항상 일치해야 함
- 중복 요청 방지(Idempotency-Key), 행 잠금과 DB 트랜잭션으로 동시 송금·이중 출금 방지
- 모바일 우선 화면: 로그인, 회원가입, 홈, 은행(송금 + 확인창), 거래내역, 시스템 상태

## PHASE 2에 포함된 것

- 가상 국가 6개, 업종 12개(기획서 배분 5/5/4/5/4/5/5/4/4/4/5/5), **가상 상장 기업 정확히 55개**
- 기업별 CEO, 종목 코드, 사업 설명, 설립일, 경영 상태, 신용등급, 평판, 발행 주식 수, 2개 연도 재무정보
- 모든 사용자가 같은 종목 데이터를 봄 (사용자별 시장 없음). 현재가는 초기 상장가이며 가격 변동은 PHASE 3~4에서 시작
- 시장 목록(검색·업종 필터·정렬·더 보기)과 종목 상세 화면
- 초기 데이터는 서버 시작 시 `companies` 테이블이 **비어 있을 때만** 한 번 생성됩니다 (이후 상장폐지·신규 상장 기록을 덮어쓰지 않음). 수동 실행: `npm run seed`

### 시장·기업 API (`/api/v1`, 로그인 필요)

| 경로 | 설명 |
|---|---|
| `GET /market/summary`, `/market/industries` | 상장 수 요약, 업종 목록 |
| `GET /market/stocks?q=&industry=&sort=&order=&page=&pageSize=` | 종목 목록 (sort: marketCap, changeRate, price, name) |
| `GET /market/stocks/:ticker` | 종목 상세 (재무·지표 포함) |
| `GET /companies`, `/companies/:id`, `/companies/:id/financials`, `/companies/:id/executives` | 기업 정보 (상장폐지 기업 포함) |

### API (`/api/v1`)

| 구분 | 경로 |
|---|---|
| 인증 | `POST /auth/register`, `/auth/login`, `/auth/logout`, `/auth/change-password`, `GET /auth/me` |
| 은행 | `GET /bank/accounts`, `/bank/accounts/:id`, `/bank/policy`, `/bank/lookup?q=`, `/bank/transactions`, `/bank/statement?from=&to=` |
| 은행(쓰기) | `POST /bank/transfer` (헤더 `Idempotency-Key` 권장) |
| 상태 | `GET /health` |

### 운영 설정 (`system_settings` 테이블, 없으면 기본값)

| 키 | 기본값 | 설명 |
|---|---|---|
| `bank.signupGrant` | 1000000.00 | 가입 지급금 (기획서 추천값) |
| `bank.transferFeeRate` | 0 | 송금 수수료율 (기획서 미확정, 수수료는 FEE_REVENUE 시스템 계정으로 이동) |

### 원장 검증

`npm run ledger:verify` — 모든 거래의 차변·대변 합계와 계좌 잔액이 원장과 일치하는지 DB에서 직접 검사합니다.

### 보안 메모

- 비밀번호 해시는 Node 내장 **scrypt**(메모리 하드 KDF)를 사용합니다. 기획서는 Argon2/bcrypt를 명시했으므로, 필요하면 해시 형식이 버전화되어 있어 나중에 교체할 수 있습니다.
- 로그인 5회 실패 시 15분 잠금(닉네임+IP 기준), 가입은 IP당 시간당 10회 제한 (서버 1대 기준 메모리 방식).
- 상태 변경 요청은 Origin 검사 + `SameSite=Lax` 쿠키로 CSRF를 방어합니다.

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

- 빌드 명령: `npm install && npm run build` (빌드 중 자동 테스트가 실행되며, 실패하면 배포되지 않고 기존 버전이 유지됩니다)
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
