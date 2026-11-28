-- Rows posted in one transaction (a transfer's OUT and IN, a delivery's lines) share one created_at, and ids are random UUIDs,
-- so "order by created_at, id" put them in a random order and the stock card's running balance went wrong.
-- seq is the true posting order. The ledger is append-only, so existing rows get numbers in the order they were written.
alter table stock_movements add column seq bigint generated always as identity;
create unique index stock_movements_seq_idx on stock_movements (seq);
create index stock_movements_product_seq_idx on stock_movements (product_id, seq);
