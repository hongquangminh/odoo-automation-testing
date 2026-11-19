// Ranh giới chung cho lỗi đi ra ngoài (kết quả, ghi chú, response, log): lỗi từ xa không được mang bí mật.
// shortcut: dò theo mẫu (ngắn, không ký tự điều khiển, không có PASSWORD/SECRET/Bearer), bí mật dạng khác lọt được; nâng lên danh sách cho phép nếu cần.
export const safeMsg = (e, fallback) => {
  const m = e?.message;
  return typeof m === 'string' && m && m.length <= 120 && !/[\x00-\x08\x0b-\x1f]|PASSWORD|SECRET|Bearer\s+\S{8,}/i.test(m) ? m : fallback;
};
