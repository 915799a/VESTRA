'use strict';
// 실제 Express로 전체 HTTP 흐름을 검증한다. express가 설치된 환경(npm install 이후)에서만 실행된다.
const test = require('node:test');
const assert = require('node:assert/strict');

let hasExpress = true;
try { require.resolve('express'); } catch { hasExpress = false; }
const skip = !hasExpress && 'express 미설치';

const { loadEnv } = require('../../src/config/env');
const { createLogger } = require('../../src/utils/logger');
const { setup } = require('../helpers/setup');
const { createMarketService } = require('../../src/services/marketService');
const { createMemoryMarketStore } = require('../helpers/memoryMarketStore');

async function withApp(fn) {
  const { createApp } = require('../../src/app');
  const s = setup();
  const app = createApp({
    config: loadEnv({ NODE_ENV: 'test' }),
    logger: createLogger('error'),
    checkDb: async () => ({ status: 'up' }),
    services: {
      auth: s.auth,
      bank: s.bank,
      market: createMarketService({
        store: createMemoryMarketStore()
      }),
      world: s.world,
      admin: s.admin,
      store: s.store
    },
  });

  const server = await new Promise((res) => {
    const x = app.listen(0, '127.0.0.1', () => res(x));
  });

  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    await fn(base);
  } finally {
    await new Promise((res) => server.close(res));
  }
}

function client(base) {
  let cookie = '';

  return async (method, path, body, headers = {}) => {
    const r = await fetch(base + path, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(cookie ? { cookie } : {}),
        ...headers
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

    const sc = r.headers.get('set-cookie');

    if (sc) {
      cookie =
        sc.startsWith('vestra_sid=;') ||
        /Expires=Thu, 01 Jan 1970/.test(sc)
          ? ''
          : sc.split(';')[0];
    }

    const json = await r.json().catch(() => null);

    return {
      status: r.status,
      json,
      setCookie: sc
    };
  };
}

test('HTTP 전체 흐름: 가입 → 내 정보 → 송금 → 내역 → 로그아웃', { skip }, async () => {
  await withApp(async (base) => {
    const a = client(base);
    const b = client(base);

    const r1 = await a('POST', '/api/v1/auth/register', {
      username: 'Alice',
      email: 'a@t.com',
      password: 'password123'
    });

    assert.equal(r1.status, 201);
    assert.match(r1.setCookie, /HttpOnly/i);
    assert.match(r1.setCookie, /SameSite=Lax/i);

    const r2 = await b('POST', '/api/v1/auth/register', {
      username: 'Bob',
      email: 'b@t.com',
      password: 'password123'
    });

    assert.equal(r2.status, 201);

    assert.equal(
      (await a('GET', '/api/v1/auth/me')).json.data.user.username,
      'Alice'
    );

    assert.equal(
      (await a('POST', '/api/v1/bank/deposit', { amount: '100' })).status,
      404
    ); // 입금 기능 없음

    assert.equal(
      (await a('POST', '/api/v1/bank/withdraw', { amount: '100' })).status,
      404
    ); // 출금 기능 없음

    const look = await a('GET', '/api/v1/bank/lookup?q=bob');
    assert.equal(look.json.data.username, 'Bob');

    const tr = await a(
      'POST',
      '/api/v1/bank/transfer',
      {
        toUsername: 'Bob',
        amount: '50',
        memo: 'hi'
      },
      { 'idempotency-key': 'tr-key-00001' }
    );

    assert.equal(tr.status, 201);
    assert.equal(tr.json.data.balanceAfter, '999950.00');

    const hist = await b('GET', '/api/v1/bank/transactions?pageSize=5');
    assert.equal(hist.json.data.items[0].counterparty, 'Alice');
    assert.equal(hist.json.data.items[0].direction, 'IN');

    const accs = await a('GET', '/api/v1/bank/accounts');
    assert.equal(
      accs.json.data.accounts[0].availableBalance,
      '999950.00'
    );

    assert.equal(
      (await a('POST', '/api/v1/auth/logout', {})).status,
      200
    );

    assert.equal(
      (await a('GET', '/api/v1/auth/me')).status,
      401
    );
  });
});

test('HTTP: 인증 없이 은행 API 접근 401, 잘못된 JSON 400, 다른 출처 403, 잘못된 입력 400', { skip }, async () => {
  await withApp(async (base) => {
    const c = client(base);

    assert.equal(
      (await c('GET', '/api/v1/bank/accounts')).status,
      401
    );

    const bad = await fetch(`${base}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{oops'
    });

    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).error.code, 'INVALID_JSON');

    const evil = await c(
      'POST',
      '/api/v1/auth/login',
      { identifier: 'a', password: 'b' },
      { origin: 'https://evil.example' }
    );

    assert.equal(evil.status, 403);

    const inv = await c('POST', '/api/v1/auth/register', {
      username: 'x',
      email: 'bad',
      password: '1'
    });

    assert.equal(inv.status, 400);
    assert.equal(inv.json.error.code, 'VALIDATION_ERROR');

    assert.equal(
      (await c('GET', '/api/v1/health')).json.data.status,
      'ok'
    );
  });
});

test('HTTP 시장 API: 로그인 필요, 55개 종목, 상세/기업/검색, 잘못된 입력', { skip }, async () => {
  await withApp(async (base) => {
    const c = client(base);

    assert.equal(
      (await c('GET', '/api/v1/market/stocks')).status,
      401
    );

    assert.equal(
      (await c('GET', '/api/v1/companies')).status,
      401
    );

    await c('POST', '/api/v1/auth/register', {
      username: 'Alice',
      email: 'a@t.com',
      password: 'password123'
    });

    const sum = await c('GET', '/api/v1/market/summary');
    assert.equal(sum.json.data.listedCount, 55);

    const list = await c(
      'GET',
      '/api/v1/market/stocks?pageSize=60&sort=name'
    );

    assert.equal(list.json.data.total, 55);

    assert.equal(
      (await c('GET', '/api/v1/market/stocks?q=%EB%A3%A8%EB%AF%B8%EC%98%A8')).json.data.items[0].ticker,
      'LMNT'
    );

    assert.equal(
      (await c('GET', '/api/v1/market/stocks?industry=GAME')).json.data.total,
      5
    );

    assert.equal(
      (await c('GET', '/api/v1/market/stocks?sort=bogus')).status,
      400
    );

    assert.equal(
      (await c('GET', '/api/v1/market/stocks?q[]=a')).json.success,
      true
    ); // 배열 쿼리는 무시

    const d = await c('GET', '/api/v1/market/stocks/lmnt');
    assert.equal(d.json.data.price, '25000.00');

    assert.equal(
      (await c('GET', '/api/v1/market/stocks/NOPE')).status,
      404
    );

    const companies = await c('GET', '/api/v1/companies?pageSize=60');
    assert.equal(companies.json.data.total, 55);

    const id = companies.json.data.items[0].id;

    assert.equal(
      (await c('GET', `/api/v1/companies/${id}`)).status,
      200
    );

    assert.equal(
      (await c('GET', `/api/v1/companies/${id}/financials`)).json.data.financials.length,
      2
    );

    assert.equal(
      (await c('GET', `/api/v1/companies/${id}/executives`)).json.data.executives[0].position,
      'CEO'
    );

    assert.equal(
      (await c('GET', '/api/v1/companies/not-a-uuid')).status,
      404
    );
  });
});

test('HTTP 주식 거래: 주문 → 체결 → 호가창 → 포트폴리오 → 취소, 입력 오류와 권한', { skip }, async () => {
  const { createTradingService } = require('../../src/services/tradingService');
  const { createApp } = require('../../src/app');

  // 이 테스트에서만 지정가 주문을 활성화한다.
  const s = setup({
    withMarket: true,
    settings: { 'market.allowLimit': 'true' }
  });

  const trading = createTradingService({ store: s.store });
  await trading.bootstrap();

  const app = createApp({
    config: loadEnv({ NODE_ENV: 'test' }),
    logger: createLogger('error'),
    checkDb: async () => ({ status: 'up' }),
    services: {
      auth: s.auth,
      bank: s.bank,
      market: createMarketService({
        store: createMemoryMarketStore(s.market)
      }),
      trading,
      world: s.world,
      admin: s.admin,
      store: s.store
    },
  });

  const server = await new Promise((res) => {
    const x = app.listen(0, '127.0.0.1', () => res(x));
  });

  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    const a = client(base);
    const b = client(base);

    assert.equal(
      (await a('POST', '/api/v1/market/orders', {
        ticker: 'LMNT',
        side: 'BUY',
        type: 'MARKET',
        quantity: 1
      })).status,
      401
    );

    await a('POST', '/api/v1/auth/register', {
      username: 'Alice',
      email: 'a@t.com',
      password: 'password123'
    });

    await b('POST', '/api/v1/auth/register', {
      username: 'Bob',
      email: 'b@t.com',
      password: 'password123'
    });

    const ob = await a('GET', '/api/v1/market/stocks/LMNT/orderbook');
    assert.equal(ob.json.data.asks[0].price, '25050.00');

    const o = await a(
      'POST',
      '/api/v1/market/orders',
      {
        ticker: 'LMNT',
        side: 'BUY',
        type: 'MARKET',
        quantity: '5'
      },
      { 'idempotency-key': 'http-order-0001' }
    );

    assert.equal(o.status, 201);
    assert.equal(o.json.data.order.status, 'FILLED');

    const again = await a(
      'POST',
      '/api/v1/market/orders',
      {
        ticker: 'LMNT',
        side: 'BUY',
        type: 'MARKET',
        quantity: '5'
      },
      { 'idempotency-key': 'http-order-0001' }
    );

    assert.equal(again.status, 200);
    assert.equal(again.json.data.replayed, true);

    const pf = await a('GET', '/api/v1/portfolio');
    assert.equal(pf.json.data.holdings[0].quantity, '5');

    assert.equal(
      (await a('GET', '/api/v1/portfolio/transactions')).json.data.total,
      1
    );

    const lim = await a('POST', '/api/v1/market/orders', {
      ticker: 'LMNT',
      side: 'BUY',
      type: 'LIMIT',
      quantity: '2',
      limitPrice: '25000'
    });

    assert.equal(lim.json.data.order.status, 'OPEN');

    assert.equal(
      (await b(
        'POST',
        `/api/v1/market/orders/${lim.json.data.order.id}/cancel`,
        {}
      )).status,
      404
    ); // 남의 주문

    const open = await a('GET', '/api/v1/market/orders?status=open');
    assert.equal(open.json.data.total, 1);

    const cancelled = await a(
      'POST',
      `/api/v1/market/orders/${lim.json.data.order.id}/cancel`,
      {}
    );

    assert.equal(cancelled.json.data.order.status, 'CANCELLED');

    assert.equal(
      (await a('POST', '/api/v1/market/orders', {
        ticker: 'LMNT',
        side: 'BUY',
        type: 'LIMIT',
        quantity: '1',
        limitPrice: '25005'
      })).status,
      400
    );

    assert.equal(
      (await a('POST', '/api/v1/market/orders', {
        ticker: 'LMNT',
        side: 'SELL',
        type: 'MARKET',
        quantity: '999'
      })).status,
      422
    );

    assert.equal(
      (await a('GET', '/api/v1/market/stocks/LMNT/chart?range=1h')).json.data.candles.length,
      1
    );

    assert.equal(
      (await a('GET', '/api/v1/market/stocks/LMNT/executions')).json.data.items.length,
      1
    );

    assert.equal(
      (await a('GET', '/api/v1/market/stocks/NOPE/orderbook')).status,
      404
    );
  } finally {
    await new Promise((res) => server.close(res));
  }
});

test('HTTP 관리자: /admin 화면, 별도 로그인, 일시정지 중에는 쓰기 503(읽기·로그인·관리자는 허용), 초기화', { skip }, async () => {
  const { createApp } = require('../../src/app');

  // 관리자 테스트에서는 기본 설정을 유지한다.
  const s = setup({ withMarket: true });

  await s.trading.bootstrap();
  await s.admin.bootstrap({
    initialPassword: 'first-password-123'
  });

  const app = createApp({
    config: loadEnv({ NODE_ENV: 'test' }),
    logger: createLogger('error'),
    checkDb: async () => ({ status: 'up' }),
    services: {
      auth: s.auth,
      bank: s.bank,
      market: createMarketService({
        store: createMemoryMarketStore(s.market)
      }),
      trading: s.trading,
      world: s.world,
      admin: s.admin,
      store: s.store
    },
  });

  const server = await new Promise((res) => {
    const x = app.listen(0, '127.0.0.1', () => res(x));
  });

  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    const user = client(base);

    const adm = (() => {
      let cookie = '';

      return async (method, path, body) => {
        const r = await fetch(base + path, {
          method,
          headers: {
            'content-type': 'application/json',
            ...(cookie ? { cookie } : {})
          },
          body: body === undefined ? undefined : JSON.stringify(body)
        });

        const sc = r.headers.get('set-cookie');

        if (sc) {
          cookie = sc.split(';')[0];
        }

        return {
          status: r.status,
          json: await r.json().catch(() => null),
          setCookie: sc
        };
      };
    })();

    const page = await fetch(`${base}/admin`);

    assert.equal(page.status, 200);
    assert.match(await page.text(), /VESTRA 관리자/);

    assert.equal(
      (await adm('GET', '/api/v1/admin/dashboard')).status,
      401
    );

    const login = await adm(
      'POST',
      '/api/v1/admin/login',
      {
        username: 'admin',
        password: 'first-password-123'
      }
    );

    assert.equal(login.status, 200);
    assert.match(login.setCookie, /vestra_admin=/);
    assert.match(login.setCookie, /HttpOnly/i);
    assert.match(login.setCookie, /SameSite=Strict/i);

    assert.equal(
      (await adm('GET', '/api/v1/admin/dashboard')).json.error.code,
      'PASSWORD_CHANGE_REQUIRED'
    );

    assert.equal(
      (await adm('POST', '/api/v1/admin/change-password', {
        currentPassword: 'first-password-123',
        newPassword: 'second-password-456'
      })).status,
      200
    );

    await user('POST', '/api/v1/auth/register', {
      username: 'Alice',
      email: 'a@t.com',
      password: 'password123'
    });

    assert.equal(
      (await user('GET', '/api/v1/world')).json.data.paused,
      false
    );

    assert.equal(
      (await user('POST', '/api/v1/market/orders', {
        ticker: 'LMNT',
        side: 'BUY',
        quantity: '1'
      })).status,
      201
    );

    assert.equal(
      (await adm('POST', '/api/v1/admin/world/pause')).status,
      200
    );

    assert.equal(
      (await user('GET', '/api/v1/world')).json.data.paused,
      true
    );

    const blocked = await user('POST', '/api/v1/market/orders', {
      ticker: 'LMNT',
      side: 'BUY',
      quantity: '1'
    });

    assert.equal(blocked.status, 503);
    assert.equal(blocked.json.error.code, 'SERVER_PAUSED');

    assert.equal(
      (await user('POST', '/api/v1/bank/transfer', {
        toUsername: 'x',
        amount: '1'
      })).status,
      503
    );

    assert.equal(
      (await user('GET', '/api/v1/portfolio')).status,
      200
    ); // 읽기는 된다

    assert.equal(
      (await user('POST', '/api/v1/auth/login', {
        identifier: 'alice',
        password: 'password123'
      })).status,
      200
    ); // 로그인은 된다

    assert.equal(
      (await adm('POST', '/api/v1/admin/reset', {
        confirm: '초기화'
      })).status,
      200
    );

    assert.equal(
      (await user('GET', '/api/v1/auth/me')).status,
      401
    ); // 초기화로 사용자 세션도 사라짐

    assert.equal(
      (await adm('POST', '/api/v1/admin/world/resume')).status,
      200
    );

    assert.equal(
      (await user('POST', '/api/v1/auth/register', {
        username: 'Alice',
        email: 'a@t.com',
        password: 'password123'
      })).status,
      201
    );

    assert.equal(
      (await user('POST', '/api/v1/market/orders', {
        ticker: 'LMNT',
        side: 'BUY',
        quantity: '2'
      })).status,
      201
    );
  } finally {
    await new Promise((res) => server.close(res));
  }
});