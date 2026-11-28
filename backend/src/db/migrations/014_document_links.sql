-- A document can be created from another one (quotation -> customer order, purchase request -> purchase, ...).
alter table documents add column source_id uuid references documents(id);
alter table documents add column source_no text;
create index documents_source_idx on documents (source_id) where source_id is not null;
