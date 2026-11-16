import { APIRequestContext } from '@playwright/test';

/**
 * Gọi ORM của Odoo qua JSON-RPC, dùng chung session cookie với trình duyệt.
 * Dùng để chuẩn bị dữ liệu test và kiểm tra kết quả mà không phụ thuộc ngôn ngữ giao diện.
 */
export class OdooRpc {
  constructor(private readonly request: APIRequestContext) {}

  async call<T = any>(model: string, method: string, args: unknown[] = [], kwargs: Record<string, unknown> = {}): Promise<T> {
    const res = await this.request.post(`/web/dataset/call_kw/${model}/${method}`, {
      data: { jsonrpc: '2.0', method: 'call', params: { model, method, args, kwargs } },
    });
    // sai đường dẫn, proxy/máy chủ lỗi có thể trả trang HTML: báo rõ model, method và mã HTTP thay vì lỗi parse JSON
    const body = await res.json().catch(() => { throw new Error(`${model}.${method}: HTTP ${res.status()}, máy chủ không trả JSON-RPC`); });
    if (body.error) throw new Error(`${model}.${method}: ${body.error.data?.message ?? body.error.message}`);
    return body.result as T;
  }

  create(model: string, values: Record<string, unknown>): Promise<number> {
    return this.call<number[]>(model, 'create', [[values]]).then((ids) => ids[0]);
  }

  async read<T = Record<string, any>>(model: string, id: number, fields: string[]): Promise<T> {
    const [record] = await this.call<T[]>(model, 'read', [[id], fields]);
    return record;
  }
}
