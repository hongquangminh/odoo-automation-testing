// npm run test:web — #197: kiểm tĩnh nội dung workflow (không chạy được Actions ở đây)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const wf = (f) => readFileSync(new URL(`../../.github/workflows/${f}`, import.meta.url), 'utf8');

test('odoo-matrix: PR chỉ chạy smoke, nightly và chạy tay chạy đủ bộ templates', () => {
  const src = wf('odoo-matrix.yml');
  // `đk && '1' || ''`: PR → '' (smoke); '' && x || y luôn ra y nên không đảo vế
  assert.match(src, /TEMPLATES: \$\{\{ github\.event_name != 'pull_request' && '1' \|\| '' \}\}/);
  assert.doesNotMatch(src, /TEMPLATES: '1'/);
});
