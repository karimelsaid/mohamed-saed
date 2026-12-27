const Order = require('../models/Order.model');
const User = require('../models/User.model');
const AnalyticsEvent = require('../models/AnalyticsEvent.model');
const Newsletter = require('../models/Newsletter.model');
const whatsappMarketingService = require('./whatsapp-marketing.service');

const SEGMENT_LABELS = {
  new_user: 'مستخدم جديد',
  high_intent: 'زيارات عالية (مهتم)',
  vip: 'عميل VIP',
  churn_risk: 'بحاجة لاسترجاع',
  customer: 'عميل حالي',
  subscriber: 'مشترك / زائر'
};

class MarketingIntelligenceService {
  /**
   * Build unified audience combining Users, Orders, Newsletter, and AnalyticsEvent visit counts.
   */
  async getUnifiedAudience({
    segment = 'all',
    channel = 'all',
    search = '',
    newUserDays = 14,
    minVisits = 0
  } = {}) {
    const newDaysNum = Math.max(1, Number(newUserDays) || 14);
    const minVisitsNum = Math.max(0, Number(minVisits) || 0);
    const now = Date.now();
    const newUserCutoff = now - newDaysNum * 24 * 60 * 60 * 1000;
    const churnCutoff = now - 45 * 24 * 60 * 60 * 1000;

    const [users, orders, newsletterList, analyticsAgg] = await Promise.all([
      User.find({ role: 'user' })
        .select('_id username email phone governorate createdAt visitCount lastVisitAt gamification.currentStreak')
        .sort({ createdAt: -1 })
        .limit(8000)
        .lean(),
      Order.find({ source: { $ne: 'amazon' } })
        .select('customerName email phone totalAmount orderDate')
        .sort({ orderDate: -1 })
        .limit(8000)
        .lean(),
      Newsletter.find({})
        .select('email subscribedAt')
        .limit(5000)
        .lean()
        .catch(() => []),
      AnalyticsEvent.aggregate([
        { $match: { userId: { $exists: true, $nin: [null, '', 'anonymous'] } } },
        {
          $group: {
            _id: '$userId',
            eventCount: { $sum: 1 },
            lastEventAt: { $max: '$createdAt' }
          }
        }
      ]).catch(() => [])
    ]);

    const analyticsByUserId = new Map();
    for (const row of analyticsAgg) {
      analyticsByUserId.set(String(row._id), {
        eventCount: row.eventCount || 0,
        lastEventAt: row.lastEventAt || null
      });
    }

    // Aggregate order metrics by email & normalized phone
    const ordersByEmail = new Map();
    const ordersByPhone = new Map();

    const bumpOrderStats = (map, key, order) => {
      if (!key) return;
      const existing = map.get(key) || {
        ordersCount: 0,
        totalSpent: 0,
        lastOrderDate: null,
        customerName: order.customerName,
        email: order.email,
        phone: order.phone
      };
      existing.ordersCount += 1;
      existing.totalSpent += Number(order.totalAmount) || 0;
      const oTime = order.orderDate ? new Date(order.orderDate).getTime() : 0;
      const prevTime = existing.lastOrderDate ? new Date(existing.lastOrderDate).getTime() : 0;
      if (oTime >= prevTime) {
        existing.lastOrderDate = order.orderDate;
      }
      map.set(key, existing);
    };

    for (const o of orders) {
      const emailKey = o.email ? String(o.email).trim().toLowerCase() : '';
      const normPhone = whatsappMarketingService.normalizePhoneToJid(o.phone)?.phone || '';
      if (emailKey) bumpOrderStats(ordersByEmail, emailKey, o);
      if (normPhone) bumpOrderStats(ordersByPhone, normPhone, o);
    }

    const audienceMap = new Map(); // Key by email or normalized phone

    const computeSegment = ({ createdAt, visitCount, ordersCount, totalSpent, lastOrderDate }) => {
      const createdMs = createdAt ? new Date(createdAt).getTime() : 0;
      const isNewUser = createdMs >= newUserCutoff;
      if (ordersCount >= 2 || totalSpent >= 500) return { segment: 'vip', isNewUser };
      if (ordersCount >= 1) {
        const lastOrderMs = lastOrderDate ? new Date(lastOrderDate).getTime() : 0;
        if (lastOrderMs && lastOrderMs < churnCutoff) {
          return { segment: 'churn_risk', isNewUser };
        }
        return { segment: 'customer', isNewUser };
      }
      if (isNewUser) return { segment: 'new_user', isNewUser: true };
      if (visitCount >= 3) return { segment: 'high_intent', isNewUser: false };
      return { segment: 'subscriber', isNewUser: false };
    };

    // 1. Add registered Users enriched with Analytics & Orders
    for (const u of users) {
      const email = u.email ? String(u.email).trim().toLowerCase() : '';
      const norm = whatsappMarketingService.normalizePhoneToJid(u.phone);
      const phone = norm?.phone || '';
      const key = email || phone || String(u._id);
      if (!key) continue;

      const orderStats = (email && ordersByEmail.get(email)) || (phone && ordersByPhone.get(phone)) || {
        ordersCount: 0,
        totalSpent: 0,
        lastOrderDate: null
      };

      const analytics = analyticsByUserId.get(String(u._id));
      const visitCount = Math.max(
        Number(u.visitCount) || 0,
        analytics?.eventCount || 0,
        Number(u.gamification?.currentStreak) || 0,
        orderStats.ordersCount || 0,
        1
      );

      const lastVisitCandidates = [u.lastVisitAt, analytics?.lastEventAt, orderStats.lastOrderDate, u.createdAt]
        .filter(Boolean)
        .map(d => new Date(d).getTime());
      const lastVisitAt = lastVisitCandidates.length ? new Date(Math.max(...lastVisitCandidates)).toISOString() : null;

      const { segment: seg, isNewUser } = computeSegment({
        createdAt: u.createdAt,
        visitCount,
        ordersCount: orderStats.ordersCount,
        totalSpent: orderStats.totalSpent,
        lastOrderDate: orderStats.lastOrderDate
      });

      audienceMap.set(key, {
        id: String(u._id),
        name: (u.username || orderStats.customerName || 'عميلنا العزيز').trim(),
        email,
        phone,
        rawPhone: u.phone || '',
        visitCount,
        lastVisitAt,
        ordersCount: orderStats.ordersCount,
        totalSpent: Math.round(orderStats.totalSpent),
        lastOrderDate: orderStats.lastOrderDate,
        segment: seg,
        segmentLabel: SEGMENT_LABELS[seg] || 'عميل',
        isNewUser,
        governorate: u.governorate || '',
        createdAt: u.createdAt,
        source: 'users'
      });
    }

    // 2. Add guest Order customers not yet in Users
    for (const o of orders) {
      const email = o.email ? String(o.email).trim().toLowerCase() : '';
      const norm = whatsappMarketingService.normalizePhoneToJid(o.phone);
      const phone = norm?.phone || '';
      if (!email && !phone) continue;

      const existingByEmail = email && audienceMap.get(email);
      const existingByPhone = phone && Array.from(audienceMap.values()).find(a => a.phone === phone);
      if (existingByEmail || existingByPhone) continue;

      const orderStats = (email && ordersByEmail.get(email)) || ordersByPhone.get(phone) || {
        ordersCount: 1,
        totalSpent: Number(o.totalAmount) || 0,
        lastOrderDate: o.orderDate
      };

      const visitCount = Math.max(1, orderStats.ordersCount);
      const { segment: seg, isNewUser } = computeSegment({
        createdAt: o.orderDate,
        visitCount,
        ordersCount: orderStats.ordersCount,
        totalSpent: orderStats.totalSpent,
        lastOrderDate: orderStats.lastOrderDate
      });

      audienceMap.set(email || phone, {
        id: email || phone,
        name: (o.customerName || 'عميلنا العزيز').trim(),
        email,
        phone,
        rawPhone: o.phone || '',
        visitCount,
        lastVisitAt: orderStats.lastOrderDate || o.orderDate || null,
        ordersCount: orderStats.ordersCount,
        totalSpent: Math.round(orderStats.totalSpent),
        lastOrderDate: orderStats.lastOrderDate,
        segment: seg,
        segmentLabel: SEGMENT_LABELS[seg] || 'عميل',
        isNewUser,
        governorate: '',
        createdAt: o.orderDate,
        source: 'orders'
      });
    }

    // 3. Add Newsletter subscribers not yet in audience
    for (const sub of newsletterList) {
      const email = sub.email ? String(sub.email).trim().toLowerCase() : '';
      if (!email || audienceMap.has(email)) continue;

      const isNewUser = sub.subscribedAt ? new Date(sub.subscribedAt).getTime() >= newUserCutoff : false;
      const seg = isNewUser ? 'new_user' : 'subscriber';
      audienceMap.set(email, {
        id: `nl_${sub._id}`,
        name: email.split('@')[0] || 'مشترك النشرة',
        email,
        phone: '',
        rawPhone: '',
        visitCount: 1,
        lastVisitAt: sub.subscribedAt || null,
        ordersCount: 0,
        totalSpent: 0,
        lastOrderDate: null,
        segment: seg,
        segmentLabel: SEGMENT_LABELS[seg],
        isNewUser,
        governorate: '',
        createdAt: sub.subscribedAt,
        source: 'newsletter'
      });
    }

    const fullList = Array.from(audienceMap.values());

    // Compute global intelligence KPIs before filtering
    const summary = {
      totalAudience: fullList.length,
      reachableWhatsApp: fullList.filter(a => !!a.phone).length,
      reachableEmail: fullList.filter(a => !!a.email).length,
      newUsersCount: fullList.filter(a => a.isNewUser).length,
      highIntentCount: fullList.filter(a => a.segment === 'high_intent').length,
      vipCount: fullList.filter(a => a.segment === 'vip').length,
      churnRiskCount: fullList.filter(a => a.segment === 'churn_risk').length,
      totalTrackedVisits: fullList.reduce((acc, a) => acc + (a.visitCount || 0), 0)
    };

    // Apply requested filters
    let filtered = fullList;

    if (channel === 'whatsapp') {
      filtered = filtered.filter(a => !!a.phone);
    } else if (channel === 'email') {
      filtered = filtered.filter(a => !!a.email);
    }

    if (segment && segment !== 'all') {
      if (segment === 'new_user') {
        filtered = filtered.filter(a => a.isNewUser);
      } else {
        filtered = filtered.filter(a => a.segment === segment);
      }
    }

    if (minVisitsNum > 0) {
      filtered = filtered.filter(a => (a.visitCount || 0) >= minVisitsNum);
    }

    if (search && search.trim()) {
      const q = search.trim().toLowerCase();
      filtered = filtered.filter(a =>
        a.name.toLowerCase().includes(q) ||
        (a.email && a.email.includes(q)) ||
        (a.phone && a.phone.includes(q)) ||
        (a.rawPhone && a.rawPhone.includes(q))
      );
    }

    // Sort by visits + recency so most active & newest appear first
    filtered.sort((a, b) => {
      const vDiff = (b.visitCount || 0) - (a.visitCount || 0);
      if (vDiff !== 0) return vDiff;
      const tA = a.lastVisitAt ? new Date(a.lastVisitAt).getTime() : 0;
      const tB = b.lastVisitAt ? new Date(b.lastVisitAt).getTime() : 0;
      return tB - tA;
    });

    return { summary, audience: filtered };
  }
}

module.exports = new MarketingIntelligenceService();
