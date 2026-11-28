-- Purchase flow: RFQ -> send -> confirm (purchase order) -> receive -> create bill.
-- DRAFT is the RFQ, SENT is an RFQ that was sent or printed, ORDERED is the confirmed purchase order.

alter table purchase_orders drop constraint purchase_orders_status_check;
alter table purchase_orders add constraint purchase_orders_status_check
  check (status in ('DRAFT','SENT','ORDERED','PARTIAL','RECEIVED','CLOSED','CANCELLED'));

alter table purchase_orders add column if not exists vendor_ref     text;
alter table purchase_orders add column if not exists order_deadline date;
alter table purchase_orders add column if not exists sent_at        timestamptz;

-- Receiving goods no longer creates the supplier bill. It books inventory against "Goods received, not billed",
-- and the bill (created from the order) moves that amount to Accounts Payable.
insert into accounts (code, name, type, group_name, is_system)
values ('2150', 'Goods Received Not Billed', 'LIABILITY', 'Current liabilities', true)
on conflict (code) do nothing;

alter table purchase_receipts add column if not exists bill_id uuid references ap_bills(id);

-- Receipts received before this change already have their bill.
update purchase_receipts r set bill_id = b.id
  from ap_bills b where b.source_type = 'RECEIPT' and b.source_id = r.id and r.bill_id is null;

alter table ap_bills drop constraint ap_bills_source_type_check;
alter table ap_bills add constraint ap_bills_source_type_check check (source_type in ('RECEIPT','MANUAL','PURCHASE'));
alter table ap_bills add column if not exists po_id uuid references purchase_orders(id);
create index if not exists ap_bills_po_idx on ap_bills (po_id);
