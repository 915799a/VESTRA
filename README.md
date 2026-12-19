# VESTRA UNIVERSE

완전히 가상으로 구성된 금융·경제·사회 시뮬레이션 플랫폼입니다.
기준 문서: `VESTRA 통합 기획서 PRD v0.4`

> 현재 단계: **PHASE 3.6 (가격이 스스로 움직임·돈/주식만 초기화) — PHASE 3.5 (쉬운 시장가 거래·관리자 페이지·일시정지·전체 초기화)** 기반 — 게임 시간·경제 엔진(PHASE 4)과 뉴스 엔진은 아직 구현하지 않았습니다.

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

## PHASE 3.6에 포함된 것

- **가격이 스스로 움직임**: 아무도 사지 않아도 몇 초마다(기본 10초) 모든 종목의 가격이 오르내립니다. 경영 상태가 불안한 회사(위기·구조조정)일수록 크게 움직이고, 처음 가격(anchor)의 50%~200% 범위 안에서 기준 가격으로 되돌아오는 힘이 있어 한없이 오르거나 떨어지지 않습니다. **방향(추세)은 일부러 넣지 않았습니다** → 가상 시장 참여자에게서 꾸준히 돈을 벌어가는 구조가 되지 않게. 경제·뉴스 기반 변동은 PHASE 4~5에서 이 모델을 대체합니다.
- 현재가 = 기준가입니다. 체결은 거래량·거래대금만 늘리고 현재가를 바꾸지 않습니다. 사고팔 때는 가상 시장 참여자의 호가(기준가 ±0.2%~)로 체결되며, **주문 직전에 호가가 현재 기준가에 맞춰져** 오래된 싼 호가로 거래할 수 없습니다.
- 하루(기본 144틱 ≈ 24분)가 지나면 "전일 종가"가 갱신됩니다. 진행한 틱 수는 DB(`sim.state`)에 저장되어 서버를 다시 켜도 이어지고, 서버가 둘이어도 한 번만 처리됩니다.
- **서버 일시정지 중에는 틱이 진행되지 않아 가격도, 시간도 멈춥니다.**
- 종목·주식 목록 화면은 몇 초마다 자동으로 새로 고쳐지고, 종목 화면에는 가격 그래프(1시간/하루)가 있습니다.
- 관리자 설정: `sim.tickSeconds`(갱신 간격 초, 기본 10), `sim.dayTicks`(하루 틱 수, 기본 144), `sim.volatility`(출렁임 배율 0~5, 기본 1).
- **돈·주식만 초기화(계정 유지)**: 관리자 페이지 위험 구역의 노란 버튼. 닉네임·비밀번호·계좌번호·로그인 상태는 그대로 두고, 모든 사용자의 돈을 가입 지급금으로, 주식·주문·거래·원장 기록은 지우며 가격은 처음으로 돌립니다. (전체 초기화는 계정까지 삭제) 둘 다 서버 일시정지 + `초기화` 입력이 필요합니다.
- 새 마이그레이션: 종목에 `anchor_price`(되돌아오는 기준 가격) 컬럼.

## PHASE 3.5에 포함된 것

- **쉬운 사기/팔기**: 종목 화면에서 `사기/팔기` → 몇 주인지 고르기(＋/−, 한 번에 더하기, 최대) → 확인 한 번. **시장가만** 사용합니다(지정가 화면·API 비활성: `LIMIT_DISABLED`). `type`을 생략하면 시장가입니다.
- **소수점 없는 돈**: 화면은 모두 정수 VL로만 표시합니다. 송금은 정수만 입력할 수 있고, 가격(호가 단위 1 VL 이상)과 수수료(1 VL 단위 내림)도 항상 정수입니다.
- **간단한 기업 정보**: 종목 화면에는 한 줄 소개, 하는 일, 사장님(CEO), 요즘 상태만 보여줍니다(상세 재무 API는 그대로 있음).
- **관리자 페이지 `/admin`**: 사용자 로그인과 별도(쿠키 `vestra_admin`, SameSite=Strict)입니다. 첫 비밀번호는 환경변수 `ADMIN_INITIAL_PASSWORD`로 한 번만 정하고, 첫 로그인 때 반드시 바꿔야 하며, 비밀번호는 해시로만 저장됩니다. 현황(사용자·돈·체결·상태), 사용자 정지/복구, 시장 설정, 종목 거래 정지/재개, 호가 다시 채우기, 원장 검사, 활동 기록(감사 로그)을 제공합니다.
- **서버 일시정지**: 관리자 페이지의 `⏸ 서버 일시정지`를 누르면 사용자의 **모든 쓰기 요청(가입·송금·주문)이 막히고**(읽기와 로그인은 가능, 화면 위에 안내 표시) 시간도 흐르지 않습니다. 게임 시간·스케줄러(PHASE 4)는 이 상태(`world.paused`)를 확인해 멈추도록 만들 예정입니다.
- **전체 초기화**: 서버를 일시정지한 뒤 `초기화`를 직접 입력해야 실행됩니다. 모든 사용자 계정·돈·주식·주문·체결·원장 기록이 삭제되고 종목 가격과 거래량이 처음으로 돌아갑니다. 기업·종목 데이터와 관리자 계정·활동 기록은 유지됩니다. 실행 뒤에도 일시정지 상태가 유지됩니다.
- 새 환경변수: `ADMIN_INITIAL_PASSWORD`(관리자 첫 비밀번호, 10자 이상). 새 마이그레이션: 관리자 계정·세션·활동 기록 테이블.

## PHASE 3에 포함된 것

- 시장가·지정가 매수/매도, 호가창(10단계), 체결 내역, 부분 체결, 주문 취소, 보유 주식·평균 단가·평가손익(포트폴리오), 1분봉 기반 차트
- **서버가 모든 주문을 처리**합니다. 종목 단위로 주문 처리를 한 줄로 세우고(행 잠금), 계좌를 id 순서로 잠가 동시 주문·교착을 막습니다. 모든 체결은 하나의 DB 트랜잭션입니다.
- **예약**: 지정가 매수는 현금을, 매도는 주식 수량을 주문 시점에 묶어두고(`reserved_balance`, `reserved_quantity`) 체결·취소 때 정확히 풀어줍니다.
- 가격 우선·시간 우선 매칭, 체결가는 먼저 호가를 낸 쪽의 가격. 자기 주문과 체결될 수 있는 주문은 거절(자전거래 방지).
- 모든 체결은 거래 원장에 차변=대변으로 기록됩니다 (구매자 지불액 = 판매자 수령액 + 수수료).
- 지정가는 호가 단위(1,000 VL 미만 0.1 / 10,000 VL 미만 1 / 그 이상 10)와 전일 종가 대비 ±30% 범위를 지켜야 합니다.
- **가상 시장 참여자(기획서 5.9)**: 사용자가 적어도 거래할 수 있도록 시스템 계정(`vex_mm`, 로그인·송금 불가)이 기준가 주변에 매수·매도 5단계 호가를 항상 올려둡니다. 같은 주문 규칙을 쓰고, 보유 현금·주식이 바닥나면 호가를 내지 못합니다(무한 공급 아님). 운영 자금은 시스템 계정(TREASURY)에서 한 번 발행됩니다(원장 유형 `MM_CAPITAL`).
- 현재가는 마지막 체결가이며, 기준가는 PHASE 4(경제 엔진)에서 움직이기 시작합니다. 지금은 호가 사이에서 사용자끼리 거래하며 가격이 움직입니다.
- 차트는 실제(서버) 시간 기준 1분봉이며, 게임 시간 도입(PHASE 4) 때 게임 시간 기준으로 바뀝니다.

### 주문·시세·자산 API (`/api/v1`, 로그인 필요)

| 경로 | 설명 |
|---|---|
| `POST /market/orders` | 주문 `{ticker, side: BUY\|SELL, type: MARKET\|LIMIT, quantity, limitPrice}` (헤더 `Idempotency-Key` 권장) |
| `GET /market/orders?status=open\|closed\|all&ticker=`, `GET /market/orders/:id`, `POST /market/orders/:id/cancel` | 내 주문 |
| `GET /market/stocks/:ticker/orderbook`, `/executions`, `/chart?range=1h\|1d\|1w\|1m\|3m\|6m\|1y\|all` | 공통 시세 (개인 정보 없음) |
| `GET /portfolio`, `GET /portfolio/transactions` | 보유 종목·손익, 체결 내역 |

### 시장 운영 설정 (`system_settings`, 없으면 기본값)

`market.status`(OPEN/HALTED/CLOSED), `market.feeRate`(0), `market.priceBand`(0.3), `market.maxOrderQuantity`(1000000), `market.maxOpenOrders`(50), `market.mm.enabled`(true), `market.mm.capital`(2,000,000,000), `market.mm.levels`(5), `market.mm.halfSpread`/`market.mm.step`(0.002), `market.mm.levelValue`(5,000,000), `market.mm.inventoryValue`(200,000,000). 수수료율·시장 시간은 기획서에서 미확정이라 임시값입니다.

## PHASE 2에 포함된 것

- 가상 국가 6개, 업종 12개(기획서 배분 5/5/4/5/4/5/5/4/4/4/5/5), **가상 상장 기업 정확히 55개**
- 기업별 CEO, 종목 코드, 사업 설명, 설립일, 경영 상태, 신용등급, 평판, 발행 주식 수, 2개 연도 재무정보
- 모든 사용자가 같은 종목 데이터를 봄 (사용자별 시장 없음). 현재가는 초기 상장가에서 시작하며 PHASE 3부터 체결에 따라 움직입니다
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
