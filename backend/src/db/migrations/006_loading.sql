-- D4: warehouse loading. Planned quantity comes from the trip's bookings;
-- actual quantity is what is recorded here. Both are kept.
CREATE TABLE IF NOT EXISTS trip_loads (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  load_no    text NOT NULL UNIQUE,
  trip_id    uuid NOT NULL REFERENCES trips(id),
  loaded_by  uuid NOT NULL REFERENCES users(id),
  loaded_at  timestamptz NOT NULL DEFAULT now(),
  notes      text
);
CREATE INDEX IF NOT EXISTS trip_loads_trip_idx ON trip_loads(trip_id);

CREATE TABLE IF NOT EXISTS trip_load_lines (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  load_id       uuid NOT NULL REFERENCES trip_loads(id) ON DELETE CASCADE,
  product_id    uuid NOT NULL REFERENCES products(id),
  entered_unit  text NOT NULL CHECK (entered_unit IN ('BOX','PACK','PCS')),
  entered_qty   integer NOT NULL CHECK (entered_qty > 0),
  pcs_per_unit  integer NOT NULL CHECK (pcs_per_unit > 0),
  qty_pcs       integer NOT NULL CHECK (qty_pcs > 0)
);
CREATE INDEX IF NOT EXISTS trip_load_lines_load_idx ON trip_load_lines(load_id);
