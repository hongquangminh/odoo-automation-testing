// Kho dự án/môi trường/tài khoản (runs/projects.json) và AI của dự án.
import { openStore } from './projects.mjs';
import { ADMIN_USER, PE, ROOT, WEB_USER } from './config.mjs';

export const store = openStore({
  root: ROOT, secret: PE.SECRET_KEY, qcUser: WEB_USER, reserved: [WEB_USER, ADMIN_USER],
  legacy: { odooUrl: PE.ODOO_URL || PE.ODOO19E_URL || '', odooDb: PE.ODOO_DB || PE.ODOO19E_DB || '', odooUser: PE.ODOO_USER || '', odooPassword: PE.ODOO_PASSWORD || '' },
});
/** AI của dự án; ô nào để trống thì dùng mặc định trong .env */
export const aiOf = (p) => ({
  provider: p?.ai.provider || PE.AI_PROVIDER || 'anthropic', baseUrl: p?.ai.baseUrl || PE.AI_BASE_URL || '',
  apiKey: store.unseal(p?.ai.apiKey) || PE.AI_API_KEY || PE.ANTHROPIC_API_KEY || '', model: p?.ai.model || PE.AI_MODEL || '',
});
