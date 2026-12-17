-- اسم بديل للعميل على مستوى الحجز individual booking
-- يسمح للعميل (نفس رقم الهاتف) بالحجز باسم مختلف دون تغيير اسم العميل الأساسي
ALTER TABLE bookings ADD COLUMN customer_alias TEXT;
