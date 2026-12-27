const whatsappMarketingService = require('../services/whatsapp-marketing.service');

exports.getStatus = async (req, res) => {
  try {
    res.json({ success: true, data: whatsappMarketingService.getStatus() });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.connect = async (req, res) => {
  try {
    const status = await whatsappMarketingService.connect();
    res.json({ success: true, data: status });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.logout = async (req, res) => {
  try {
    const status = await whatsappMarketingService.logout();
    res.json({ success: true, data: status });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.sendTestMessage = async (req, res) => {
  try {
    const { phone, message } = req.body;
    if (!phone || !message) {
      return res.status(400).json({ success: false, message: 'يرجى إدخال رقم الهاتف ونص الرسالة' });
    }
    const result = await whatsappMarketingService.sendMessageToPhone(phone, message);
    res.json({ success: true, message: 'تم إرسال الرسالة التجريبية بنجاح', data: result });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.getCustomers = async (req, res) => {
  try {
    const { source = 'all', search = '' } = req.query;
    const customers = await whatsappMarketingService.getCustomers({ source, search });
    res.json({ success: true, count: customers.length, data: customers });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getCampaignStatus = async (req, res) => {
  try {
    res.json({ success: true, data: whatsappMarketingService.getCampaignStatus() });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.startCampaign = async (req, res) => {
  try {
    const { recipients, messageTemplate, minDelaySeconds, maxDelaySeconds } = req.body;
    const campaign = whatsappMarketingService.startCampaign({
      recipients,
      messageTemplate,
      minDelaySeconds,
      maxDelaySeconds
    });
    res.json({ success: true, message: 'تم بدء الحملة التسويقية عبر واتساب', data: campaign });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.pauseCampaign = async (req, res) => {
  try {
    const campaign = whatsappMarketingService.pauseCampaign();
    res.json({ success: true, data: campaign });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.resumeCampaign = async (req, res) => {
  try {
    const campaign = await whatsappMarketingService.resumeCampaign();
    res.json({ success: true, data: campaign });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.stopCampaign = async (req, res) => {
  try {
    const campaign = whatsappMarketingService.stopCampaign();
    res.json({ success: true, data: campaign });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};
