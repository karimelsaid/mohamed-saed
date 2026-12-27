const marketingIntelligenceService = require('../services/marketing-intelligence.service');
const emailMarketingService = require('../services/email-marketing.service');
const marketingAiService = require('../services/marketing-ai.service');

exports.getAudience = async (req, res) => {
  try {
    const { segment = 'all', channel = 'all', search = '', newUserDays = 14, minVisits = 0 } = req.query;
    const data = await marketingIntelligenceService.getUnifiedAudience({
      segment,
      channel,
      search,
      newUserDays,
      minVisits
    });
    res.json({ success: true, ...data });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getTemplates = async (req, res) => {
  try {
    res.json({ success: true, data: marketingAiService.getReadyTemplates() });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.generateAiCopy = async (req, res) => {
  try {
    const result = await marketingAiService.generateCopy(req.body || {});
    res.json({ success: true, data: result });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Email Marketing Endpoints
exports.getEmailConfig = async (req, res) => {
  try {
    res.json({ success: true, data: emailMarketingService.getPublicSmtpConfig() });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.saveEmailConfig = async (req, res) => {
  try {
    const data = emailMarketingService.saveSmtpConfig(req.body || {});
    res.json({ success: true, message: 'تم حفظ إعدادات البريد الإلكتروني بنجاح', data });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.sendTestEmail = async (req, res) => {
  try {
    const { to, subject, body } = req.body;
    if (!to || !subject || !body) {
      return res.status(400).json({ success: false, message: 'يرجى إدخال البريد المستلم والعنوان ونص الرسالة' });
    }
    const result = await emailMarketingService.sendEmail({ to, subject, body });
    res.json({ success: true, message: 'تم إرسال البريد التجريبي بنجاح', data: result });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.getEmailCampaignStatus = async (req, res) => {
  try {
    res.json({ success: true, data: emailMarketingService.getCampaignStatus() });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.startEmailCampaign = async (req, res) => {
  try {
    const campaign = emailMarketingService.startCampaign(req.body || {});
    res.json({ success: true, message: 'تم بدء حملة البريد الإلكتروني بنجاح', data: campaign });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.pauseEmailCampaign = async (req, res) => {
  try {
    res.json({ success: true, data: emailMarketingService.pauseCampaign() });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.resumeEmailCampaign = async (req, res) => {
  try {
    res.json({ success: true, data: emailMarketingService.resumeCampaign() });
    } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.stopEmailCampaign = async (req, res) => {
  try {
    res.json({ success: true, data: emailMarketingService.stopCampaign() });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};
