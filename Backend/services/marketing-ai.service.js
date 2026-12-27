const axios = require('axios');

const READY_TEMPLATES = [
  {
    id: 'welcome_new_user',
    segment: 'new_user',
    title: 'ترحيب بالمستخدمين الجدد + خصم أول طلب',
    whatsapp:
      'أهلاً بك يا {first_name} في منصة كرماوي 🌟\nسعدنا جداً بانضمامك إلينا! يسعدنا نقدم لك تجربة تسوق مميزة على أحدث الكتب والمنتجات.\nتصفح العروض الآن: https://karamawy.com',
    emailSubject: 'أهلاً بك يا {first_name} في منصة كرماوي — هديتك الترحيبية بانتظارك!',
    emailBody:
      'مرحباً {name}،\n\nيسعدنا انضمامك إلى عائلة كرماوي!\nبمناسبة تسجيلك الجديد معنا، جهزنا لك تشكيلة مختارة من أفضل المنتجات والكتب بأسعار حصرية.\n\nزيارتك رقم {visits} تسعدنا دائماً — تصفح العروض الآن ولا تفوت الفرصة.'
  },
  {
    id: 'high_intent_nudge',
    segment: 'high_intent',
    title: 'تحفيز الزوار المتكررين لإتمام أول طلب',
    whatsapp:
      'مرحباً {first_name} 👋\nلاحظنا زياراتك المتكررة ({visits} زيارات) لمنصة كرماوي ويسعدنا نساعدك في اختيار الأنسب لك!\nلو محتاج ترشيح أو استفسار قبل الطلب، ابعتلنا هنا وهنرد عليك فوراً: https://karamawy.com',
    emailSubject: 'لاحظنا اهتمامك يا {first_name} — عرض خاص لإتمام طلبك الأول',
    emailBody:
      'أهلاً {name}،\n\nشكراً لتصفحك منصة كرماوي ({visits} زيارات)! رأينا اهتمامك بمنتجاتنا وحبينا نسهّل عليك خطوة طلبك الأول.\n\nتصفح المنتجات الأكثر طلباً الآن واستفد من الشحن السريع والدفع الآمن.'
  },
  {
    id: 'vip_exclusive',
    segment: 'vip',
    title: 'عرض حصري لعملاء الـ VIP المميزين',
    whatsapp:
      'عميلنا المميز {first_name} 👑\nتقديراً لثقتك الدائمة في كرماوي، لك أولوية الوصول لأحدث الإصدارات والعروض الحصرية هذا الأسبوع.\nشاهد العروض الآن: https://karamawy.com',
    emailSubject: 'دعوة VIP خاصة لك يا {first_name} من منصة كرماوي',
    emailBody:
      'عزيزي {name}،\n\nأنت من أهم عملائنا المميزين في كرماوي، ويسعدنا دعوتك للاطلاع على أحدث المنتجات والعروض الخاصة المتاحة حصرياً لعملاء VIP قبل نفاد الكمية.'
  },
  {
    id: 'winback_churn',
    segment: 'churn_risk',
    title: 'استرجاع العملاء الغائبين منذ فترة',
    whatsapp:
      'وحشتنا يا {first_name} 😊\nمرت فترة على آخر طلب لك في كرماوي، وأضفنا مؤخراً مئات المنتجات الجديدة بأسعار مميزة.\nألقِ نظرة الآن: https://karamawy.com',
    emailSubject: 'اشتقنا لوجودك يا {first_name} — اكتشف الجديد في كرماوي',
    emailBody:
      'مرحباً {name}،\n\nمرت فترة منذ آخر طلب لك معنا، وخلال هذه المدة أضفنا منتجات وعروضاً جديدة قد تنال إعجابك.\n\nنتشرف بزيارتك مجدداً في كرماوي!'
  },
  {
    id: 'flash_sale_all',
    segment: 'all',
    title: 'حملة عروض وتخفيضات شاملة لجميع العملاء',
    whatsapp:
      'أهلاً {first_name} 🔥\nعروض كرماوي بدأت الآن! خصومات حصرية على باقة مميزة من الكتب والمنتجات لفترة محدودة.\nاطلب الآن: https://karamawy.com',
    emailSubject: 'عروض كرماوي الحصرية بدأت الآن — خصومات لفترة محدودة!',
    emailBody:
      'مرحباً {name}،\n\nيسعدنا إبلاغك بانطلاق عروض كرماوي الجديدة بتخفيضات مميزة على تشكيلة واسعة من المنتجات.\n\nبادر بالطلب الآن قبل انتهاء العرض!'
  }
];

class MarketingAIService {
  getReadyTemplates() {
    return READY_TEMPLATES;
  }

  async generateCopy({ channel = 'whatsapp', segment = 'new_user', goal = '', offerDetails = '', tone = 'friendly' } = {}) {
    const segDescMap = {
      new_user: 'المستخدمون الجدد الذين سجلوا حديثاً',
      high_intent: 'الزوار أصحاب الزيارات المتكررة بدون طلبات بعد',
      vip: 'العملاء الدائمون VIP',
      churn_risk: 'العملاء الغائبون منذ فترة',
      customer: 'العملاء الحاليون',
      all: 'جميع عملاء وزوار المنصة'
    };

    const prompt = `أنت خبير تسويق رقمي احترافي في 2027 لمنصة تجارة إلكترونية عربية اسمها "كرماوي" (https://karamawy.com).
اكتب رسالة تسويقية عالية التحويل باللغة العربية المناسبة:
- القناة: ${channel === 'email' ? 'بريد إلكتروني تسويقي' : 'رسالة واتساب مباشرة قصيرة وجذابة'}
- الشريحة المستهدفة: ${segDescMap[segment] || segment}
- هدف الحملة: ${goal || 'زيادة المبيعات والتفاعل'}
- تفاصيل العرض: ${offerDetails || 'عروض وخصومات مميزة على المنتجات'}
- الأسلوب: ${tone === 'formal' ? 'احترافي رسمي' : (tone === 'urgent' ? 'حماسي وعاجل' : 'ودود ومقنع')}
- استخدم متغير {first_name} أو {name} لاسم العميل ومتغير {visits} عند الحاجة.
${channel === 'email'
  ? 'أرجع النتيجة بصيغة JSON فقط بهذا الشكل:\n{"subject":"عنوان البريد","body":"نص البريد"}'
  : 'أرجع نص رسالة الواتساب فقط جاهزاً للإرسال بدون مقدمات.'}`;

    const geminiKey = process.env.GEMINI_API_KEY;
    const openaiKey = process.env.OPENAI_API_KEY;

    if (geminiKey) {
      try {
        const resp = await axios.post(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${geminiKey}`,
          { contents: [{ parts: [{ text: prompt }] }] },
          { timeout: 12000 }
        );
        const text = resp.data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
        if (text) {
          return this._parseAiOutput(channel, text);
        }
      } catch (err) {
        console.warn('⚠️ [Marketing AI] Gemini fallback:', err.message);
      }
    }

    if (openaiKey) {
      try {
        const resp = await axios.post(
          'https://api.openai.com/v1/chat/completions',
          {
            model: 'gpt-4o-mini',
            messages: [{ role: 'user', content: prompt }],
            temperature: 0.7
          },
          {
            headers: { Authorization: `Bearer ${openaiKey}` },
            timeout: 12000
          }
        );
        const text = resp.data?.choices?.[0]?.message?.content?.trim();
        if (text) {
          return this._parseAiOutput(channel, text);
        }
      } catch (err) {
        console.warn('⚠️ [Marketing AI] OpenAI fallback:', err.message);
      }
    }

    // Smart deterministic 2027 fallback synthesizer
    const base = READY_TEMPLATES.find(t => t.segment === segment) || READY_TEMPLATES[0];
    const offerLine = offerDetails ? `\n🎁 العرض: ${offerDetails}` : '';
    const goalLine = goal ? `\n✨ ${goal}` : '';

    if (channel === 'email') {
      return {
        source: 'smart_template',
        subject: offerDetails ? `${base.emailSubject} (${offerDetails})` : base.emailSubject,
        body: `${base.emailBody}${goalLine}${offerLine}`
      };
    }

    return {
      source: 'smart_template',
      message: `${base.whatsapp}${offerLine}`
    };
  }

  _parseAiOutput(channel, rawText) {
    if (channel === 'email') {
      try {
        const cleaned = rawText.replace(/```json|```/g, '').trim();
        const parsed = JSON.parse(cleaned);
        if (parsed.subject && parsed.body) {
          return { source: 'ai', subject: parsed.subject, body: parsed.body };
        }
      } catch (_) {}
      return {
        source: 'ai',
        subject: 'عرض خاص لك من منصة كرماوي',
        body: rawText
      };
    }
    return {
      source: 'ai',
      message: rawText.replace(/^["']|["']$/g, '').trim()
    };
  }
}

module.exports = new MarketingAIService();
