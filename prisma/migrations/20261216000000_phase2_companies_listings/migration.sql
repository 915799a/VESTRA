-- PHASE 2: 국가, 업종, 인물, 기업, 임원, 재무, 거래소, 종목(상장)

CREATE TABLE "countries" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "capital" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "countries_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "industries" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "target_count" INTEGER NOT NULL,
    "sort_order" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "industries_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "persons" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "persons_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "companies" (
    "id" UUID NOT NULL,
    "company_name" TEXT NOT NULL,
    "ticker" TEXT NOT NULL,
    "industry_id" UUID NOT NULL,
    "country_id" UUID NOT NULL,
    "ceo_id" UUID,
    "description" TEXT NOT NULL,
    "founded_at" DATE NOT NULL,
    "listing_status" TEXT NOT NULL DEFAULT 'LISTED',
    "financial_status" TEXT NOT NULL,
    "shares_outstanding" BIGINT NOT NULL,
    "credit_rating" TEXT NOT NULL,
    "reputation" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "companies_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "companies_shares_positive" CHECK ("shares_outstanding" > 0),
    CONSTRAINT "companies_reputation_range" CHECK ("reputation" >= 0 AND "reputation" <= 100),
    CONSTRAINT "companies_listing_status_check" CHECK ("listing_status" IN ('LISTED', 'HALTED', 'DELISTED', 'PENDING')),
    CONSTRAINT "companies_financial_status_check" CHECK ("financial_status" IN ('GROWTH', 'STABLE', 'STAGNANT', 'CRISIS', 'RESTRUCTURING', 'BANKRUPTCY_RISK'))
);

CREATE TABLE "company_executives" (
    "id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "position" TEXT NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE,

    CONSTRAINT "company_executives_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "company_financials" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "financial_period" TEXT NOT NULL,
    "revenue" DECIMAL(24,2) NOT NULL,
    "operating_income" DECIMAL(24,2) NOT NULL,
    "net_income" DECIMAL(24,2) NOT NULL,
    "total_assets" DECIMAL(24,2) NOT NULL,
    "total_debt" DECIMAL(24,2) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "company_financials_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "exchanges" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "exchanges_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "stock_listings" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "exchange_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'LISTED',
    "listed_at" TIMESTAMP(3) NOT NULL,
    "delisted_at" TIMESTAMP(3),
    "last_price" DECIMAL(20,2) NOT NULL,
    "previous_close" DECIMAL(20,2) NOT NULL,

    CONSTRAINT "stock_listings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "stock_listings_prices_positive" CHECK ("last_price" > 0 AND "previous_close" > 0),
    CONSTRAINT "stock_listings_status_check" CHECK ("status" IN ('LISTED', 'HALTED', 'DELISTED'))
);

CREATE UNIQUE INDEX "countries_code_key" ON "countries"("code");
CREATE UNIQUE INDEX "countries_name_key" ON "countries"("name");
CREATE UNIQUE INDEX "industries_code_key" ON "industries"("code");
CREATE UNIQUE INDEX "industries_name_key" ON "industries"("name");
CREATE UNIQUE INDEX "companies_company_name_key" ON "companies"("company_name");
CREATE UNIQUE INDEX "companies_ticker_key" ON "companies"("ticker");
CREATE INDEX "companies_industry_id_idx" ON "companies"("industry_id");
CREATE INDEX "companies_listing_status_idx" ON "companies"("listing_status");
CREATE INDEX "company_executives_company_id_idx" ON "company_executives"("company_id");
CREATE UNIQUE INDEX "company_financials_company_id_financial_period_key" ON "company_financials"("company_id", "financial_period");
CREATE UNIQUE INDEX "exchanges_code_key" ON "exchanges"("code");
CREATE UNIQUE INDEX "stock_listings_company_id_key" ON "stock_listings"("company_id");
CREATE INDEX "stock_listings_status_idx" ON "stock_listings"("status");

ALTER TABLE "companies" ADD CONSTRAINT "companies_industry_id_fkey" FOREIGN KEY ("industry_id") REFERENCES "industries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "companies" ADD CONSTRAINT "companies_country_id_fkey" FOREIGN KEY ("country_id") REFERENCES "countries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "companies" ADD CONSTRAINT "companies_ceo_id_fkey" FOREIGN KEY ("ceo_id") REFERENCES "persons"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "company_executives" ADD CONSTRAINT "company_executives_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "persons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "company_executives" ADD CONSTRAINT "company_executives_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "company_financials" ADD CONSTRAINT "company_financials_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stock_listings" ADD CONSTRAINT "stock_listings_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stock_listings" ADD CONSTRAINT "stock_listings_exchange_id_fkey" FOREIGN KEY ("exchange_id") REFERENCES "exchanges"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
