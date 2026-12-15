-- PHASE 1: 회원, 세션, 은행 계좌, 거래 원장, 송금

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "username" TEXT NOT NULL,
    "username_key" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "account_status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "users_account_status_check" CHECK ("account_status" IN ('ACTIVE', 'SUSPENDED'))
);

-- CreateTable
CREATE TABLE "user_sessions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "session_token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_accounts" (
    "id" UUID NOT NULL,
    "owner_type" TEXT NOT NULL,
    "owner_id" UUID,
    "account_type" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'VL',
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_accounts" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "account_number" TEXT NOT NULL,
    "account_type" TEXT NOT NULL DEFAULT 'CHECKING',
    "currency" TEXT NOT NULL DEFAULT 'VL',
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "available_balance" DECIMAL(20,2) NOT NULL DEFAULT 0,
    "reserved_balance" DECIMAL(20,2) NOT NULL DEFAULT 0,
    "ledger_account_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bank_accounts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "bank_accounts_available_nonneg" CHECK ("available_balance" >= 0),
    CONSTRAINT "bank_accounts_reserved_nonneg" CHECK ("reserved_balance" >= 0)
);

-- CreateTable
CREATE TABLE "ledger_transactions" (
    "id" UUID NOT NULL,
    "transaction_type" TEXT NOT NULL,
    "reference_id" TEXT,
    "idempotency_key" TEXT,
    "status" TEXT NOT NULL DEFAULT 'COMPLETED',
    "description" TEXT NOT NULL,
    "amount" DECIMAL(20,2) NOT NULL,
    "fee" DECIMAL(20,2) NOT NULL DEFAULT 0,
    "memo" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_transactions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ledger_transactions_amounts_check" CHECK ("amount" >= 0 AND "fee" >= 0)
);

-- CreateTable
CREATE TABLE "ledger_entries" (
    "id" UUID NOT NULL,
    "transaction_id" UUID NOT NULL,
    "ledger_account_id" UUID NOT NULL,
    "debit_amount" DECIMAL(20,2) NOT NULL DEFAULT 0,
    "credit_amount" DECIMAL(20,2) NOT NULL DEFAULT 0,
    "balance_after" DECIMAL(20,2),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_entries_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ledger_entries_one_side_check" CHECK (
        ("debit_amount" > 0 AND "credit_amount" = 0) OR ("credit_amount" > 0 AND "debit_amount" = 0)
    )
);

-- CreateTable
CREATE TABLE "transfers" (
    "id" UUID NOT NULL,
    "sender_account_id" UUID NOT NULL,
    "receiver_account_id" UUID NOT NULL,
    "amount" DECIMAL(20,2) NOT NULL,
    "fee" DECIMAL(20,2) NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'COMPLETED',
    "memo" TEXT,
    "ledger_transaction_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "transfers_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "transfers_amount_check" CHECK ("amount" > 0 AND "fee" >= 0),
    CONSTRAINT "transfers_not_self_check" CHECK ("sender_account_id" <> "receiver_account_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_username_key_key" ON "users"("username_key");
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");
CREATE UNIQUE INDEX "user_sessions_session_token_hash_key" ON "user_sessions"("session_token_hash");
CREATE INDEX "user_sessions_user_id_idx" ON "user_sessions"("user_id");
CREATE INDEX "user_sessions_expires_at_idx" ON "user_sessions"("expires_at");
CREATE UNIQUE INDEX "ledger_accounts_owner_type_owner_id_account_type_key" ON "ledger_accounts"("owner_type", "owner_id", "account_type");
-- 시스템 계정(TREASURY, FEE_REVENUE)은 종류별로 하나만 존재 (owner_id가 NULL이라 위 Unique로는 막을 수 없음)
CREATE UNIQUE INDEX "ledger_accounts_system_type_key" ON "ledger_accounts"("account_type") WHERE "owner_type" = 'SYSTEM';
CREATE UNIQUE INDEX "bank_accounts_account_number_key" ON "bank_accounts"("account_number");
CREATE UNIQUE INDEX "bank_accounts_ledger_account_id_key" ON "bank_accounts"("ledger_account_id");
CREATE INDEX "bank_accounts_user_id_idx" ON "bank_accounts"("user_id");
CREATE UNIQUE INDEX "ledger_transactions_idempotency_key_key" ON "ledger_transactions"("idempotency_key");
CREATE INDEX "ledger_entries_ledger_account_id_created_at_idx" ON "ledger_entries"("ledger_account_id", "created_at");
CREATE INDEX "ledger_entries_transaction_id_idx" ON "ledger_entries"("transaction_id");
CREATE UNIQUE INDEX "transfers_ledger_transaction_id_key" ON "transfers"("ledger_transaction_id");
CREATE INDEX "transfers_sender_account_id_idx" ON "transfers"("sender_account_id");
CREATE INDEX "transfers_receiver_account_id_idx" ON "transfers"("receiver_account_id");

-- AddForeignKey
ALTER TABLE "user_sessions" ADD CONSTRAINT "user_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "bank_accounts" ADD CONSTRAINT "bank_accounts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "bank_accounts" ADD CONSTRAINT "bank_accounts_ledger_account_id_fkey" FOREIGN KEY ("ledger_account_id") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "ledger_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_ledger_account_id_fkey" FOREIGN KEY ("ledger_account_id") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_sender_account_id_fkey" FOREIGN KEY ("sender_account_id") REFERENCES "bank_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_receiver_account_id_fkey" FOREIGN KEY ("receiver_account_id") REFERENCES "bank_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_ledger_transaction_id_fkey" FOREIGN KEY ("ledger_transaction_id") REFERENCES "ledger_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 시스템 원장 계정: TREASURY(가상 화폐의 발행/회수처), FEE_REVENUE(수수료 수익)
INSERT INTO "ledger_accounts" ("id", "owner_type", "owner_id", "account_type", "currency", "status", "created_at")
VALUES
    (gen_random_uuid(), 'SYSTEM', NULL, 'TREASURY', 'VL', 'ACTIVE', CURRENT_TIMESTAMP),
    (gen_random_uuid(), 'SYSTEM', NULL, 'FEE_REVENUE', 'VL', 'ACTIVE', CURRENT_TIMESTAMP);
