-- PHASE 3.6: 가격이 스스로 움직이는 시장 — 기준(anchor) 가격 컬럼
-- 가격이 너무 멀리 벗어나지 않게 되돌려 주는 기준값. 지금까지 가격은 움직인 적이 없어 기준가(reference_price) = 처음 가격이다.
ALTER TABLE "stock_listings" ADD COLUMN "anchor_price" DECIMAL(20,2);
UPDATE "stock_listings" SET "anchor_price" = "reference_price";
ALTER TABLE "stock_listings" ALTER COLUMN "anchor_price" SET NOT NULL;
ALTER TABLE "stock_listings" ADD CONSTRAINT "stock_listings_anchor_positive" CHECK ("anchor_price" > 0);
