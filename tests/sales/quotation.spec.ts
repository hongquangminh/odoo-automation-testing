import { test, expect, uniq } from '../../src/fixtures';

test.describe('Bán hàng: Báo giá → Đơn bán hàng', () => {
  let customer: string;
  let product: string;

  test.beforeEach(async ({ rpc }) => {
    customer = uniq('QC Customer');
    await rpc.create('res.partner', { name: customer });
    // Dùng sản phẩm có sẵn: user QC thường không có quyền tạo sản phẩm (nhóm Products/Create)
    const [tmpl] = await rpc.call<{ name: string }[]>('product.template', 'search_read', [[
      ['sale_ok', '=', true], ['list_price', '>', 0], ['attribute_line_ids', '=', false], ['type', 'in', ['consu', 'service']],
    ]], { fields: ['name'], limit: 1, order: 'id' });
    expect(tmpl, 'Cần ít nhất 1 sản phẩm bán được, có giá, không biến thể').toBeTruthy();
    product = tmpl.name;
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

    const order = await rpc.read('sale.order', orderId, ['state', 'amount_untaxed', 'order_line']);
    expect(order.state).toBe('sale');
    const line = await rpc.read('sale.order.line', order.order_line[0], ['product_uom_qty', 'price_subtotal']);
    expect(line.product_uom_qty).toBe(3);
    expect(order.amount_untaxed).toBe(line.price_subtotal);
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
