'use strict';

/**
 * 시스템 계정(TREASURY)에서 사용자 계좌로 돈이 들어오는 거래(가입 지급금, 입금).
 * 차변(TREASURY) = 대변(사용자) 이므로 원장 합계가 항상 일치한다.
 * 반드시 store.transaction 안에서, 대상 계좌를 잠근 뒤 호출한다.
 */
async function creditFromTreasury(tx, { account, amountCents, type, description, idempotencyKey = null, memo = null }) {
  const treasury = await tx.getSystemLedgerAccount('TREASURY');
  const bal = await tx.addBalance(account.id, amountCents);
  const total = bal.availableCents + bal.reservedCents;
  const ltx = await tx.createLedgerTransaction({ type, idempotencyKey, description, amountCents, feeCents: 0n, memo });
  await tx.addLedgerEntries(ltx.id, [
    { ledgerAccountId: treasury.id, debitCents: amountCents, creditCents: 0n, balanceAfterCents: null },
    { ledgerAccountId: account.ledgerAccountId, debitCents: 0n, creditCents: amountCents, balanceAfterCents: total },
  ]);
  return { ltx, balanceAfterCents: total };
}

module.exports = { creditFromTreasury };
