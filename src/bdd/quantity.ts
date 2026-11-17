/**
 * Số lượng trong kịch bản: nhận "2", "2.5" và "2,5" (dấu phẩy thập phân kiểu Việt Nam).
 * Giá trị không phải số báo lỗi ngay, không gõ "NaN" vào Odoo.
 */
export function parseQty(value: string | number): number {
  const text = String(value).trim();
  // chỉ một dấu thập phân: "1.234,5" là số có phân nhóm, không đoán được ý người viết
  if (!/^\d+(?:[.,]\d+)?$/.test(text)) throw new Error(`Số lượng "${text}" không phải số. Ghi số nguyên hoặc số thập phân, vd "2" hoặc "2,5".`);
  return Number(text.replace(',', '.'));
}
