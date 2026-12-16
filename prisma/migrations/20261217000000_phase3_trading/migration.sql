-- PHASE 3: 주문, 체결, 보유 주식, 1분봉, 시스템 계정(가상 시장 참여자)

-- 가상 시장 참여자 계정은 account_status = 'SYSTEM' (로그인·송금 불가)
ALTER TABLE "users" DROP CONSTRAINT "users_account_status_check";
ALTER TABLE "users" ADD CONSTRAINT "users_account_status_check" CHECK ("account_status" IN ('ACTIVE', 'SUSPENDED', 'SYSTEM'));

-- 종목: 기준가(가상 시장 참여자 호가의 기준), 누적 거래량/거래대금
ALTER TABLE "stock_listings" ADD COLUMN "reference_price" DECIMAL(20,2);
UPDATE "stock_listings" SET "reference_price" = "previous_close";
ALTER TABLE "stock_listings" ALTER COLUMN "reference_price" SET NOT NULL;
ALTER TABLE "stock_listings" ADD COLUMN "volume" BIGINT NOT NULL DEFAULT 0;
ALTER TABLE "stock_listings" ADD COLUMN "turnover" DECIMAL(28,2) NOT NULL DEFAULT 0;
ALTER TABLE "stock_listings" ADD CONSTRAINT "stock_listings_reference_positive" CHECK ("reference_price" > 0);

CREATE TABLE "stock_orders" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "order_type" TEXT NOT NULL,
    "side" TEXT NOT NULL,
    "quantity" BIGINT NOT NULL,
    "remaining_quantity" BIGINT NOT NULL,
    "filled_quantity" BIGINT NOT NULL DEFAULT 0,
    "filled_notional" DECIMAL(28,2) NOT NULL DEFAULT 0,
    "limit_price" DECIMAL(20,2),
    "reserved_cash" DECIMAL(28,2) NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL,
    "idempotency_key" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "expires_at" TIMESTAMP(3),

    CONSTRAINT "stock_orders_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "stock_orders_type_check" CHECK ("order_type" IN ('MARKET', 'LIMIT')),
    CONSTRAINT "stock_orders_side_check" CHECK ("side" IN ('BUY', 'SELL')),
    CONSTRAINT "stock_orders_status_check" CHECK ("status" IN ('PENDING', 'OPEN', 'PARTIALLY_FILLED', 'FILLED', 'CANCELLED', 'REJECTED', 'EXPIRED')),
    CONSTRAINT "stock_orders_quantity_check" CHECK ("quantity" > 0 AND "remaining_quantity" >= 0 AND "remaining_quantity" <= "quantity" AND "filled_quantity" >= 0),
    CONSTRAINT "stock_orders_limit_price_check" CHECK ("order_type" = 'MARKET' OR ("limit_price" IS NOT NULL AND "limit_price" > 0)),
    CONSTRAINT "stock_orders_reserved_check" CHECK ("reserved_cash" >= 0)
);

CREATE TABLE "stock_positions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "quantity" BIGINT NOT NULL DEFAULT 0,
    "reserved_quantity" BIGINT NOT NULL DEFAULT 0,
    "cost_basis" DECIMAL(28,2) NOT NULL DEFAULT 0,
    "realized_pnl" DECIMAL(28,2) NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stock_positions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "stock_positions_quantity_check" CHECK ("quantity" >= 0 AND "reserved_quantity" >= 0 AND "reserved_quantity" <= "quantity")
);

CREATE TABLE "stock_executions" (
    "id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "buy_order_id" UUID NOT NULL,
    "sell_order_id" UUID NOT NULL,
    "buyer_user_id" UUID NOT NULL,
    "seller_user_id" UUID NOT NULL,
    "price" DECIMAL(20,2) NOT NULL,
    "quantity" BIGINT NOT NULL,
    "buy_fee" DECIMAL(20,2) NOT NULL DEFAULT 0,
    "sell_fee" DECIMAL(20,2) NOT NULL DEFAULT 0,
    "ledger_transaction_id" UUID,
    "executed_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stock_executions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "stock_executions_positive_check" CHECK ("price" > 0 AND "quantity" > 0),
    CONSTRAINT "stock_executions_not_self_check" CHECK ("buyer_user_id" <> "seller_user_id")
);

CREATE TABLE "price_candles" (
    "id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "bucket_start" TIMESTAMP(3) NOT NULL,
    "open" DECIMAL(20,2) NOT NULL,
    "high" DECIMAL(20,2) NOT NULL,
    "low" DECIMAL(20,2) NOT NULL,
    "close" DECIMAL(20,2) NOT NULL,
    "volume" BIGINT NOT NULL DEFAULT 0,
    "turnover" DECIMAL(28,2) NOT NULL DEFAULT 0,

    CONSTRAINT "price_candles_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "stock_orders_idempotency_key_key" ON "stock_orders"("idempotency_key");
CREATE INDEX "stock_orders_listing_id_side_status_idx" ON "stock_orders"("listing_id", "side", "status");
CREATE INDEX "stock_orders_user_id_status_idx" ON "stock_orders"("user_id", "status");
CREATE UNIQUE INDEX "stock_positions_user_id_listing_id_key" ON "stock_positions"("user_id", "listing_id");
CREATE INDEX "stock_executions_listing_id_executed_at_idx" ON "stock_executions"("listing_id", "executed_at");
CREATE INDEX "stock_executions_buyer_user_id_executed_at_idx" ON "stock_executions"("buyer_user_id", "executed_at");
CREATE INDEX "stock_executions_seller_user_id_executed_at_idx" ON "stock_executions"("seller_user_id", "executed_at");
CREATE UNIQUE INDEX "price_candles_listing_id_bucket_start_key" ON "price_candles"("listing_id", "bucket_start");

ALTER TABLE "stock_orders" ADD CONSTRAINT "stock_orders_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "stock_listings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stock_orders" ADD CONSTRAINT "stock_orders_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stock_orders" ADD CONSTRAINT "stock_orders_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "bank_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stock_positions" ADD CONSTRAINT "stock_positions_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "stock_listings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stock_positions" ADD CONSTRAINT "stock_positions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stock_executions" ADD CONSTRAINT "stock_executions_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "stock_listings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "price_candles" ADD CONSTRAINT "price_candles_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "stock_listings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
