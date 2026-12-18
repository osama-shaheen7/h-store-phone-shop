'use strict';

/**
 * بيانات تجريبية منفصلة تمامًا: تتزرع في قاعدة بيانات تجريبية مستقلة
 * (ملف demo.db) ولا تلمس قاعدة الشغل الحقيقية أبدًا.
 * «بدء العمل الحقيقي» يعني الرجوع لملف القاعدة الحقيقية، ومسح التجربة
 * يعني حذف ملف التجربة فقط.
 */
function seedDemoData(stock, shop) {
  const existing = stock.listStock('');
  if (existing.phones.length > 0 || existing.accessories.length > 0) {
    return { seeded: false, reason: 'قاعدة التجربة فيها بيانات بالفعل' };
  }
  const supplier = stock.createSupplier({ name: 'مورد تجريبي', type: 'goods' });
  // محلا الصيانة ثابتان وبيتنشأوا بالاسم العام عند أول تكلفة.

  shop.setOpeningTreasury({ method: 'cash', amount: '50000', reason: 'رصيد تجريبي' });
  const phoneA = stock.purchasePhone({
    model: 'iPhone 12', imei1: 'DEMO-IMEI-001', storage: '128 جيجا',
    batteryPercent: 87, taxStatus: 'paid', cost: '15000', salePrice: '17000',
    supplierId: supplier.id, method: 'cash',
  });
  stock.purchasePhone({
    model: 'iPhone 12', imei1: 'DEMO-IMEI-002', storage: '128 جيجا',
    batteryPercent: 91, taxStatus: 'unpaid', cost: '15500', salePrice: '17000',
    supplierId: supplier.id, paid: '10000', method: 'cash',
  });
  const accessory = stock.purchaseAccessory({
    name: 'شاحن سريع تجريبي', quantity: 20, unitCost: '150', salePrice: '250',
    supplierId: supplier.id, method: 'cash',
  });
  void accessory;
  // أجهزة وإكسسوارات إضافية عشان شاشة البيع تبان كبطاقات حقيقية في التجربة.
  stock.purchasePhone({
    model: 'Samsung A15', imei1: 'DEMO-IMEI-003', storage: '128 جيجا',
    batteryPercent: 93, condition: 'ممتازة', taxStatus: 'paid',
    cost: '6000', salePrice: '7500', supplierId: supplier.id, method: 'cash',
  });
  stock.purchasePhone({
    model: 'Xiaomi Redmi Note 13', imei1: 'DEMO-IMEI-004', storage: '256 جيجا',
    batteryPercent: 88, condition: 'جيدة جدًا', taxStatus: 'unpaid',
    cost: '9000', salePrice: '10500', supplierId: supplier.id, paid: '5000', method: 'cash',
  });
  stock.purchasePhone({
    model: 'iPhone 11', imei1: 'DEMO-IMEI-005', storage: '64 جيجا',
    batteryPercent: 82, condition: 'جيدة', taxStatus: 'paid',
    cost: '11000', salePrice: '12500', supplierId: supplier.id, paid: '0', method: 'cash',
  });
  stock.purchasePhone({
    model: 'iPhone 13', imei1: 'DEMO-IMEI-006', storage: '128 جيجا',
    batteryPercent: 89, condition: 'ممتازة', taxStatus: 'paid',
    cost: '21000', salePrice: '24000', supplierId: supplier.id, paid: '0', method: 'cash',
  });
  stock.purchasePhone({
    model: 'iPhone 14 Pro', imei1: 'DEMO-IMEI-007', storage: '256 جيجا',
    batteryPercent: 92, condition: 'ممتازة', taxStatus: 'paid',
    cost: '34000', salePrice: '38000', supplierId: supplier.id, paid: '0', method: 'cash',
  });
  stock.purchasePhone({
    model: 'iPhone 15', imei1: 'DEMO-IMEI-008', storage: '128 جيجا',
    batteryPercent: 95, condition: 'ممتازة', taxStatus: 'unpaid',
    cost: '30000', salePrice: '34000', supplierId: supplier.id, paid: '0', method: 'cash',
  });
  stock.purchaseAccessory({
    name: 'جراب سيليكون', quantity: 30, unitCost: '50', salePrice: '120',
    supplierId: supplier.id, method: 'cash',
  });
  stock.purchaseAccessory({
    name: 'اسكرينة حماية', quantity: 40, unitCost: '40', salePrice: '100',
    supplierId: supplier.id, method: 'cash',
  });
  stock.purchaseAccessory({
    name: 'سماعة بلوتوث', quantity: 15, unitCost: '200', salePrice: '350',
    supplierId: supplier.id, method: 'cash',
  });

  const customer = shop.createCustomer({ name: 'عميل تجريبي', phone: '01000000000' });
  const sale = shop.createSale({
    items: [{ type: 'device', deviceEntryId: phoneA.id, price: '17000' }],
    payments: { cash: '10000' },
    customerId: customer.id,
  });

  const simple = shop.createRepairOrder({
    customerName: 'عميل صيانة تجريبي', deviceDescription: 'Samsung A15',
    fault: 'تغيير شاشة', repairType: 'simple', agreedAmount: '900',
  });
  shop.addRepairDirectCost({
    repairOrderId: simple.id, description: 'شاشة تجريبية', amount: '300',
    kind: 'part',
  });
  shop.addRepairPayment({ repairOrderId: simple.id, amount: '200', method: 'cash' });

  const heavy = shop.createRepairOrder({
    customerName: 'عميل صيانة تقيلة تجريبي', deviceDescription: 'iPhone 11',
    fault: 'مشكلة بوردة', repairType: 'heavy', agreedAmount: '1200',
  });
  shop.addRepairDirectCost({
    repairOrderId: heavy.id, description: 'حساب المحل الخارجي التجريبي',
    amount: '800', kind: 'external',
  });
  shop.setRepairStatus({ repairOrderId: heavy.id, status: 'sent_external' });

  return {
    seeded: true,
    saleId: sale.saleId,
    simpleRepairId: simple.id,
    heavyRepairId: heavy.id,
  };
}

module.exports = { seedDemoData };
