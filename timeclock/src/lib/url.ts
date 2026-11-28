/** "192.168.1.84:4000" or "https://erp.example.com/api/" → "http://192.168.1.84:4000" / "https://erp.example.com" */
export function cleanBase(raw: string) {
  let v = raw.trim().replace(/\/+$/, '').replace(/\/api$/i, '');
  if (v && !/^https?:\/\//i.test(v)) v = `http://${v}`;
  return v;
}
