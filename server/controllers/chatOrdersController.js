const ChatOrder = require('../models/ChatOrder');
const { chatOrderKey } = require('../services/dispatchKeys');
const Bot = require('../models/Bot');
const Store = require('../models/Store');
const Order = require('../models/Order');
const { notifyChatOrder, notifyOrderStatus } = require('../services/telegramService');
const { dispatchMultiChannelNotification } = require('../services/notificationDispatcher');
const logger = require('../logger');
const { beginChatWrite, endChatWrite } = require('../services/catalogTransition');
const { chatInventoryHandoff } = require('../services/chatInventoryPolicy');

const STATUS_ENUM = ['pending', 'processing', 'confirmed', 'shipped', 'delivered', 'cancelled'];
const PENDING_SET = new Set(['pending', 'processing']);

const normalizeItems = (items) =>
  Array.isArray(items)
    ? items.filter(Boolean).map((it) => ({
        title: (it.title || '').toString().trim(),
        quantity: Math.max(Number(it.quantity) || 1, 1),
        price: Math.max(Number(it.price) || 0, 0),
        currency: (it.currency || 'EGP').toString().trim(),
        note: (it.note || '').toString().trim(),
      }))
    : [];

const calcTotals = (items, deliveryFee = 0) => {
  const itemsTotal = (items || []).reduce(
    (sum, it) => sum + Number(it.price || 0) * Math.max(Number(it.quantity) || 1, 1),
    0
  );
  const delivery = Math.max(Number(deliveryFee) || 0, 0);
  return { itemsTotal, delivery, grand: itemsTotal + delivery };
};

const isSameItems = (a, b) => {
  if (!Array.isArray(a) || !Array.isArray(b)) return false;
  if (a.length !== b.length) return false;
  return a.every((item, idx) => {
    const other = b[idx];
    return (
      (item.title || '') === (other.title || '') &&
      Number(item.quantity || 1) === Number(other.quantity || 1) &&
      (item.note || '') === (other.note || '') &&
      Number(item.price || 0) === Number(other.price || 0) &&
      (item.currency || 'EGP') === (other.currency || 'EGP')
    );
  });
};

const canAccessBot = async (botId, userId, role) => {
  if (role === 'superadmin') return true;
  const bot = await Bot.findById(botId).select('userId');
  if (!bot) return false;
  return String(bot.userId) === String(userId);
};

async function listOrders(req, res) {
  try {
    const userId = req.user.userId;
    const role = req.user.role;
    const isSuperAdmin = role === 'superadmin';

    let botFilter = {};
    let userBotIds = [];

    if (!isSuperAdmin) {
      const bots = await Bot.find({ userId }).select('_id');
      userBotIds = bots.map((b) => b._id);
      if (!userBotIds.length) {
        return res.json({ success: true, data: [], orders: [], counts: { total: 0, pending: 0, byStatus: {} } });
      }
      if (req.query.botId && userBotIds.some(id => String(id) === String(req.query.botId))) {
        botFilter.botId = req.query.botId;
      } else {
        botFilter.botId = { $in: userBotIds };
      }
    } else if (req.query.botId) {
      botFilter.botId = req.query.botId;
    } else {
      // superadmin without explicit botId: لا نعيد أي بيانات لمنع رؤية كل الطلبات
      return res.json({ success: true, data: [], orders: [], counts: { total: 0, pending: 0, byStatus: {} } });
    }

    const chatOrders = await ChatOrder.find(botFilter).sort({ lastModifiedAt: -1, createdAt: -1 }).limit(200).lean();

    // Also fetch store orders for user's stores if any
    let storeOrders = [];
    try {
      let storeQuery = {};
      if (isSuperAdmin) {
        if (req.query.botId) storeQuery.botId = req.query.botId;
      } else {
        storeQuery.$or = [
          { userId },
          { botId: { $in: userBotIds } }
        ];
      }
      const userStores = await Store.find(storeQuery).select('_id storeName').lean();
      if (userStores.length > 0) {
        const storeIds = userStores.map(s => s._id);
        const rawStoreOrders = await Order.find({ storeId: { $in: storeIds } }).sort({ createdAt: -1 }).limit(100).lean();
        storeOrders = rawStoreOrders.map(o => ({
          _id: o._id,
          orderId: o._id,
          customerName: o.customerName || 'عميل المتجر',
          customerPhone: o.customerWhatsapp || o.customerPhone || '',
          customerAddress: o.customerAddress || '',
          totalAmount: o.totalPrice || 0,
          status: o.status || 'pending',
          channel: 'store',
          items: (o.products || []).map(p => ({
            title: p.name || 'منتج',
            quantity: p.quantity || 1,
            price: p.price || 0,
            currency: p.currency || 'EGP'
          })),
          notes: o.customerNote || '',
          createdAt: o.createdAt || new Date(),
          isStoreOrder: true,
        }));
      }
    } catch (storeErr) {
      logger.warn('store_orders_fetch_warning', { err: storeErr.message });
    }

    const allOrders = [...chatOrders, ...storeOrders].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    const counts = { total: allOrders.length, pending: 0, byStatus: {} };
    allOrders.forEach((o) => {
      counts.byStatus[o.status] = (counts.byStatus[o.status] || 0) + 1;
      if (PENDING_SET.has(o.status)) counts.pending += 1;
    });

    return res.json({ success: true, data: allOrders, orders: allOrders, counts });
  } catch (err) {
    logger.error('chat_orders_list_error', { userId: req.user.userId, err: err.message, stack: err.stack });
    return res.status(500).json({ message: 'خطأ في جلب طلبات المحادثة' });
  }
}

async function updateOrder(req, res) {
  let chatGuard;
  try {
    const { id } = req.params;
    const { status, note, items, deliveryFee, totalAmount } = req.body;
    if (status === 'cancelled' && ['items','deliveryFee','totalAmount'].some(key => Object.hasOwn(req.body,key))) return res.status(400).json({ code: 'CANCELLATION_METADATA_ONLY', message: 'الإلغاء يغير الحالة والملاحظة فقط، ولا يغير البنود أو المبالغ.' });
    const userId = req.user.userId;
    const role = req.user.role;

    const order = await ChatOrder.findById(id);
    if (!order) return res.status(404).json({ message: 'الطلب غير موجود' });

    const prevStatus = order.status;

    const allowed = await canAccessBot(order.botId, userId, role);
    if (!allowed) return res.status(403).json({ message: 'غير مصرح بالوصول لهذا الطلب' });

    const bot = await Bot.findById(order.botId).select('userId name telegramUserId storeId');

    const handoff = await chatInventoryHandoff(bot || order.botId);
    const settlementTargets = { pending: ['cancelled','shipped','delivered'], processing: ['cancelled','shipped','delivered'], confirmed: ['cancelled','shipped','delivered'], shipped: ['shipped','delivered'], delivered: ['delivered'], cancelled: ['cancelled'] };
    const terminalMetadata = Boolean(handoff) && (settlementTargets[order.status] || []).includes(status);
    if (handoff && !terminalMetadata) return res.status(409).json({ code: 'CATALOG_STOREFRONT_REQUIRED', ...handoff });
    if (terminalMetadata && ['items','deliveryFee','totalAmount'].some(key => Object.hasOwn(req.body,key))) return res.status(400).json({ code: 'CANCELLATION_METADATA_ONLY', message: 'تحديث الحالة لا يغير البنود أو المبالغ.' });
    const metadataOnly = status === 'cancelled' || terminalMetadata;
    if (!metadataOnly) {
      chatGuard = await beginChatWrite(bot || order.botId);
      if (chatGuard?.blocked) return res.status(409).json({ code: 'CATALOG_STOREFRONT_REQUIRED' });
    }
    let touched = false;

    if (Array.isArray(items)) {
      order.items = normalizeItems(items);
      touched = true;
    }

    if (deliveryFee !== undefined) {
      order.deliveryFee = Math.max(Number(deliveryFee) || 0, 0);
      touched = true;
    }

    if (totalAmount !== undefined) {
      order.totalAmount = Math.max(Number(totalAmount) || 0, 0);
      touched = true;
    }

    if (status && STATUS_ENUM.includes(status) && status !== order.status) {
      order.status = status;
      if (!Array.isArray(order.history)) order.history = [];
      order.history.push({ status, changedBy: req.user.userId, note: note || '', changedAt: new Date() });
      touched = true;
    } else if (note) {
      if (!Array.isArray(order.history)) order.history = [];
      order.history.push({ status: order.status, changedBy: req.user.userId, note, changedAt: new Date() });
      touched = true;
    }

    if (!metadataOnly && (!order.totalAmount || order.totalAmount <= 0)) {
      const totals = calcTotals(order.items, order.deliveryFee);
      order.totalAmount = totals.grand;
      touched = true;
    }

    if (touched) {
      await order.save();
      try {
        if (order.status !== prevStatus && bot?.userId) {
          logger.info('chat_order_status_notify', { botId: bot._id, userId: bot.userId, orderId: order._id, status: order.status });
          await notifyOrderStatus(bot.userId, {
            storeName: bot.name,
            orderId: order._id,
            status: order.status,
            note: note || '',
          }, bot._id);
        }
      } catch (notifyErr) {
        logger.warn('chat_order_status_notify_failed', { orderId: order._id, err: notifyErr.message });
      }
    }

    return res.json(order);
  } catch (err) {
    logger.error('chat_order_update_error', { orderId: req.params.id, err: err.message, stack: err.stack });
    return res.status(500).json({ message: 'خطأ في تحديث طلب المحادثة' });
  } finally { await endChatWrite(chatGuard); }
}

async function deleteOrder(req, res) {
  try {
    const { id } = req.params;
    const userId = req.user.userId;
    const role = req.user.role;

    const order = await ChatOrder.findById(id);
    if (!order) return res.status(404).json({ message: 'الطلب غير موجود' });

    const allowed = await canAccessBot(order.botId, userId, role);
    if (!allowed) return res.status(403).json({ message: 'غير مصرح بالوصول لهذا الطلب' });

    await order.deleteOne();
    return res.json({ message: 'تم حذف الطلب' });
  } catch (err) {
    logger.error('chat_order_delete_error', { orderId: req.params.id, err: err.message, stack: err.stack });
    return res.status(500).json({ message: 'خطأ في حذف طلب المحادثة' });
  }
}

async function createOrUpdateFromExtraction({
  botId,
  channel,
  conversationId,
  sourceUserId,
  sourceUsername,
  customerName,
  customerPhone,
  customerEmail,
  customerAddress,
  customerNote,
  items,
  freeText,
  status,
  messageId,
  deliveryFee,
  totalAmount,
}) {
  if (!botId || !channel || !sourceUserId) throw new Error('botId, channel, sourceUserId مطلوبة');
  const chatGuard = await beginChatWrite(botId);
  if (chatGuard?.blocked) return { order: null, saved: false, outcome: 'inventory_storefront_required' };
  try {
  const safeStatus = STATUS_ENUM.includes(status) ? status : 'pending';
  const normalizedItems = normalizeItems(items);
  const fee = Math.max(Number(deliveryFee) || 0, 0);
  const totals = calcTotals(normalizedItems, fee);

  logger.info('chat_order_upsert_start', { botId, channel, conversationId, status: safeStatus, itemsCount: normalizedItems.length, messageId: messageId || 'none' });

  // تحقق البيانات المطلوبة بعد التطبيع فقط (لا تسعير تلقائي)
  const hasRequiredOrderData = () => {
    const nameOk = Boolean((customerName || '').trim());
    const phoneOk = Boolean((customerPhone || '').trim());
    const addressOk = Boolean((customerAddress || '').trim());
    const itemsArr = Array.isArray(normalizedItems) ? normalizedItems : [];
    const pricedItems = itemsArr.filter(
      (it) => Math.max(Number(it.price) || 0, 0) > 0 && Math.max(Number(it.quantity) || 0, 0) > 0
    );
    return nameOk && phoneOk && addressOk && pricedItems.length > 0;
  };

  const handoff = await chatInventoryHandoff(botId);
  if (handoff) return { order: null, saved: false, outcome: handoff.outcome };

  const latestOrder = await ChatOrder.findOne({ botId, channel, conversationId }).sort({ createdAt: -1 });

  if (latestOrder && messageId && latestOrder.lastMessageId && latestOrder.lastMessageId === messageId) {
    logger.info('chat_order_deduped', { botId, conversationId, orderId: latestOrder._id, messageId });
    return { order: latestOrder, saved: true };
  }

  if (latestOrder) {
    const prevStatus = latestOrder.status;
    const sameCustomer =
      (latestOrder.customerPhone || '') === (customerPhone || '') &&
      (latestOrder.customerAddress || '') === (customerAddress || '') &&
      (latestOrder.customerName || '') === (customerName || '');
    const sameItems = isSameItems(latestOrder.items || [], normalizedItems);
    const canReuse = ['pending', 'processing', 'confirmed'].includes(latestOrder.status);
    const isDuplicatePayload = sameCustomer && sameItems;

    if (canReuse || isDuplicatePayload) {
      if (normalizedItems.length) latestOrder.items = normalizedItems;
      if (freeText) latestOrder.freeText = freeText;
      if (customerName) latestOrder.customerName = customerName;
      if (customerPhone) latestOrder.customerPhone = customerPhone;
      if (customerEmail) latestOrder.customerEmail = customerEmail;
      if (customerAddress) latestOrder.customerAddress = customerAddress;
      if (customerNote) latestOrder.customerNote = customerNote;
      if (sourceUsername) latestOrder.sourceUsername = sourceUsername;
      if (messageId) latestOrder.lastMessageId = messageId;

      if (safeStatus !== latestOrder.status) {
        latestOrder.status = safeStatus;
        if (!Array.isArray(latestOrder.history)) latestOrder.history = [];
        latestOrder.history.push({
          status: safeStatus,
          changedBy: null,
          note: 'تحديث تلقائي من المحادثة',
          changedAt: new Date(),
        });
      }

      latestOrder.deliveryFee = fee;
      latestOrder.totalAmount = totalAmount && totalAmount > 0 ? totalAmount : totals.grand;
      // لا نقوم بالحفظ إذا لم تكتمل البيانات المطلوبة. نرجع order=null حتى لا
      // يُقرأ المستند غير المحفوظ كطلب محفوظ فعليًا (تأكيد زائف للعميل).
      if (!hasRequiredOrderData()) {
        logger.warn('chat_order_skipped_missing_data', { botId, channel, conversationId });
        return { order: null, saved: false };
      }
      await latestOrder.save();
      logger.info('chat_order_updated', { botId, orderId: latestOrder._id, status: latestOrder.status });

      // أرسل إشعاراً بتحديث/طلب دردشة مكتمل بعد الحفظ
      try {
        const bot = await Bot.findById(botId).select('userId name');
        if (bot?.userId) {
          logger.info('chat_order_notify_update', { botId: bot._id, userId: bot.userId, orderId: latestOrder._id, status: latestOrder.status });
          await notifyChatOrder(bot.userId, {
            botName: bot.name,
            orderId: latestOrder._id,
            status: latestOrder.status,
            customerName: latestOrder.customerName || customerName || '',
            customerPhone: latestOrder.customerPhone || customerPhone || '',
            customerAddress: latestOrder.customerAddress || customerAddress || '',
            items: latestOrder.items,
            total: latestOrder.totalAmount,
            currency: (latestOrder.items?.[0] && latestOrder.items[0].currency) || 'EGP',
          }, botId);

          if (prevStatus !== latestOrder.status) {
            logger.info('chat_order_status_changed', { botId: bot._id, userId: bot.userId, orderId: latestOrder._id, from: prevStatus, to: latestOrder.status });
            await notifyOrderStatus(bot.userId, {
              storeName: bot.name,
              orderId: latestOrder._id,
              status: latestOrder.status,
              note: 'تحديث من الدردشة',
            }, botId);
          }

          await dispatchMultiChannelNotification({
            userId: bot.userId,
            botId: bot._id,
            event: 'chat_order',
            eventKey: chatOrderKey(latestOrder._id, latestOrder.status),
            data: {
              orderId: latestOrder._id,
              customerName: latestOrder.customerName || customerName || '',
              customerPhone: latestOrder.customerPhone || customerPhone || '',
              customerAddress: latestOrder.customerAddress || customerAddress || '',
              items: latestOrder.items,
              totalAmount: latestOrder.totalAmount,
              currency: (latestOrder.items?.[0] && latestOrder.items[0].currency) || 'EGP',
            },
          });
        } else {
          logger.warn('chat_order_notify_skipped_missing_bot', { botId });
        }
      } catch (notifyErr) {
        logger.warn('chat_order_notify_update_failed', { orderId: latestOrder?._id || 'unknown', err: notifyErr.message });
      }

      return { order: latestOrder, saved: true };
    }
  }

  const history = [{ status: safeStatus, changedBy: null, note: 'تم الإنشاء من المحادثة', changedAt: new Date() }];

  // منع إنشاء طلب ببيانات ناقصة (اسم، هاتف، عنوان، بنود مسعّرة)
  if (!hasRequiredOrderData()) {
    logger.warn('chat_order_create_skipped_missing_data', { botId, channel, conversationId });
    return { order: null, saved: false };
  }

  const chatOrder = await ChatOrder.create({
    botId,
    channel,
    conversationId,
    sourceUserId,
    sourceUsername: sourceUsername || '',
    customerName: customerName || '',
    customerPhone: customerPhone || '',
    customerEmail: customerEmail || '',
    customerAddress: customerAddress || '',
    customerNote: customerNote || '',
    items: normalizedItems,
    freeText: freeText || '',
    deliveryFee: fee,
    totalAmount: totalAmount && totalAmount > 0 ? totalAmount : totals.grand,
    status: safeStatus,
    lastMessageId: messageId || '',
    history,
  });

  logger.info('chat_order_created', { botId, orderId: chatOrder._id, status: chatOrder.status });

  try {
    const bot = await Bot.findById(botId).select('userId name');
    if (bot?.userId) {
      logger.info('chat_order_notify_create', { botId: bot._id, userId: bot.userId, orderId: chatOrder._id, status: chatOrder.status });
      await notifyChatOrder(bot.userId, {
        botName: bot.name,
        orderId: chatOrder._id,
        status: chatOrder.status,
        customerName: customerName || '',
        customerPhone: customerPhone || '',
        customerAddress: customerAddress || '',
        items: normalizedItems,
        total: chatOrder.totalAmount,
        currency: (normalizedItems[0] && normalizedItems[0].currency) || 'EGP',
      }, botId);

      await dispatchMultiChannelNotification({
        userId: bot.userId,
        botId: bot._id,
        event: 'chat_order',
        eventKey: chatOrderKey(chatOrder._id, chatOrder.status),
        data: {
          orderId: chatOrder._id,
          customerName: customerName || '',
          customerPhone: customerPhone || '',
          customerAddress: customerAddress || '',
          items: normalizedItems,
          totalAmount: chatOrder.totalAmount,
          currency: (normalizedItems[0] && normalizedItems[0].currency) || 'EGP',
        },
      });
    } else {
      logger.warn('chat_order_notify_skipped_missing_bot', { botId });
    }
  } catch (notifyErr) {
    logger.warn('chat_order_notify_create_failed', { orderId: chatOrder?._id || 'unknown', err: notifyErr.message });
  }

  return { order: chatOrder, saved: true };
  } finally { await endChatWrite(chatGuard); }
}

module.exports = {
  listOrders,
  updateOrder,
  deleteOrder,
  createOrUpdateFromExtraction,
};
