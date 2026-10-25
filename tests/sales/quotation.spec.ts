import { test, expect, uniq } from '../../src/fixtures';

test.describe('Bán hàng: Báo giá → Đơn bán hàng', () => {
  let customer: string;
  let product: string;

  test.beforeEach(async ({ rpc }) => {
    customer = uniq('QC Customer');
    product = uniq('QC Product');
    await rpc.create('res.partner', { name: customer });
    await rpc.create('product.template', { name: product, list_price: 100, sale_ok: true });
  });

  test('tạo báo giá, thêm sản phẩm và xác nhận', async ({ odoo, saleOrder, list, rpc }) => {
    await odoo.gotoAction('sale.action_quotations_with_onboarding');
    await list.clickNew();

    await saleOrder.setCustomer(customer);
    await saleOrder.addProduct(product, 3);
    await saleOrder.save();

    const orderId = await saleOrder.recordId();
    expect((await rpc.read('sale.order', orderId, ['state'])).state).toBe('draft');

    await saleOrder.confirm();

    const order = await rpc.read('sale.order', orderId, ['state', 'amount_untaxed']);
    expect(order.state).toBe('sale');
    expect(order.amount_untaxed).toBe(300);
  });

  test('báo giá mới xuất hiện trong danh sách', async ({ odoo, saleOrder, list }) => {
    await odoo.gotoAction('sale.action_quotations_with_onboarding');
    await list.clickNew();
    await saleOrder.setCustomer(customer);
    await saleOrder.addProduct(product);
    await saleOrder.save();

    await odoo.gotoAction('sale.action_quotations_with_onboarding');
    await list.search(customer);
    await expect(list.row(customer)).toHaveCount(1);
  });
});
