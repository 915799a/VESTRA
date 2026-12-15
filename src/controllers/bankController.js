'use strict';

function createBankController({ bank }) {
  return {
    accounts: async ({ user }) => ({ body: { accounts: await bank.getAccounts(user) } }),
    account: async ({ user, params }) => ({ body: { account: await bank.getAccount(user, params.id) } }),
    deposit: async ({ user, body, idempotencyKey }) => ({ status: 201, body: await bank.deposit(user, body, idempotencyKey) }),
    withdraw: async ({ user, body, idempotencyKey }) => ({ status: 201, body: await bank.withdraw(user, body, idempotencyKey) }),
    transfer: async ({ user, body, idempotencyKey }) => ({ status: 201, body: await bank.transfer(user, body, idempotencyKey) }),
    policy: async () => ({ body: await bank.policy() }),
    lookup: async ({ user, query }) => ({ body: await bank.lookup(user, typeof query.q === 'string' ? query.q : '') }),
    transactions: async ({ user, query }) => ({ body: await bank.transactions(user, flat(query)) }),
    statement: async ({ user, query }) => ({ body: await bank.statement(user, flat(query)) }),
  };
}

/** 쿼리스트링의 배열/객체 값은 무시한다 (문자열만 허용) */
function flat(q) {
  const out = {};
  for (const [k, v] of Object.entries(q || {})) if (typeof v === 'string') out[k] = v;
  return out;
}

module.exports = { createBankController };
