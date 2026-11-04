// Kho dự án/môi trường/tài khoản (runs/projects.json) và AI của dự án.
import { openStore } from './projects.mjs';
import { ADMIN_USER, PE, ROOT, WEB_USER } from './config.mjs';

export const store = openStore({
  root: ROOT, secret: PE.SECRET_KEY, qcUser: WEB_USER, reserved: [WEB_USER, ADMIN_USER],
  legacy: { odooUrl: PE.ODOO_URL || PE.ODOO19E_URL || '', odooDb: PE.ODOO_DB || PE.ODOO19E_DB || '', odooUser: PE.ODOO_USER || '', odooPassword: PE.ODOO_PASSWORD || '' },
});
/** AI của dự án; ô nào để trống thì dùng mặc định trong .env. Khoá AI hệ thống chỉ dùng khi không đặt provider/baseUrl riêng khác mặc định */
export const aiOf = (p) => {
  const pProvider = p?.ai?.provider?.trim() || '';
  const pBaseUrl = p?.ai?.baseUrl?.trim() || '';
  const sysProvider = PE.AI_PROVIDER?.trim() || '';
  const sysBaseUrl = PE.AI_BASE_URL?.trim() || '';
  const isDefaultProvider = !pProvider || pProvider === (sysProvider || 'anthropic');
  const isDefaultBaseUrl = !pBaseUrl || (sysBaseUrl ? pBaseUrl.replace(/\/+$/, '') === sysBaseUrl.replace(/\/+$/, '') : false);
  const isSystemAI = isDefaultProvider && isDefaultBaseUrl;
  const projectKey = store.unseal(p?.ai?.apiKey);
  return {
    provider: pProvider || sysProvider || 'anthropic',
    baseUrl: pBaseUrl || sysBaseUrl || '',
    apiKey: projectKey || (isSystemAI ? PE.AI_API_KEY || PE.ANTHROPIC_API_KEY || '' : ''),
    model: p?.ai?.model || PE.AI_MODEL || '',
  };
};
