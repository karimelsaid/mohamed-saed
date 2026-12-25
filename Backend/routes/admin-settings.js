const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const sharp = require('sharp');
const SystemSettings = require('../models/SystemSettings');
const adminController = require('../controllers/admin.controller'); // Import controller

// Middleware to check if user is Admin
const authenticateAdmin = require('../middleware/admin.auth');

const siteUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024 }
});

const HOME_CONTENT_DEFAULTS = {
    enabled: true,
    founderName: 'كريم محمد السعيد',
    founderBio: '',
    founderImage: '',
    headlinePre: 'تـم تنفيـذ أكثر من',
    subHeadline: 'طلبًا بنجاح',
    tagline: 'نفخر بثقـة آلاف العملاء في',
    useLiveStats: true,
    statsOverride: { orders: 0, products: 0, customers: 0, rating: 0, since: 0 }
};

// GET /admin/settings - Fetch current settings (or create default)
router.get('/', async (req, res) => {
    try {
        const settings = await SystemSettings.getInstance();
        res.status(200).json(settings);
    } catch (error) {
        res.status(500).json({ message: 'Error fetching settings', error: error.message });
    }
});

// GET /api/admin/settings/free-shipping-rules - Publicly accessible for calculation
router.get('/free-shipping-rules', adminController.getFreeShippingRules);

// POST /api/admin/settings/free-shipping-rules - Save rules (Admin only)
router.post('/free-shipping-rules', authenticateAdmin, adminController.saveFreeShippingRules);

// GET /api/admin/settings/printing - Publicly accessible for printing calculation
router.get('/printing', async (req, res) => {
    try {
        const settings = await SystemSettings.getInstance();
        res.status(200).json(settings.printing);
    } catch (error) {
        res.status(500).json({ message: 'Error fetching printing settings', error: error.message });
    }
});

// GET /api/admin/settings/home-content - Public home content config (no auth)
router.get('/home-content', async (req, res) => {
    try {
        const settings = await SystemSettings.getInstance();
        const hc = settings.homeContent ? settings.homeContent.toObject ? settings.homeContent.toObject() : settings.homeContent : {};
        res.status(200).json({ success: true, homeContent: { ...HOME_CONTENT_DEFAULTS, ...hc, statsOverride: { ...HOME_CONTENT_DEFAULTS.statsOverride, ...(hc.statsOverride || {}) } } });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Error fetching home content' });
    }
});

// POST /api/admin/settings/home-content/image - Upload founder/site image (Admin only)
router.post('/home-content/image', authenticateAdmin, siteUpload.single('image'), async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ success: false, message: 'No image file provided' });
        }
        const settings = await SystemSettings.getInstance();
        if (!settings.homeContent) settings.homeContent = {};

        const siteDir = path.join(__dirname, '..', 'uploads', 'site');
        fs.mkdirSync(siteDir, { recursive: true });

        const filename = `founder-${Date.now()}.webp`;
        const filePath = path.join(siteDir, filename);
        await sharp(req.file.buffer)
            .resize(800, 800, { fit: 'inside', withoutEnlargement: true })
            .webp({ quality: 85 })
            .toFile(filePath);

        // Remove previous founder image if it was an uploaded one
        const prev = settings.homeContent.founderImage || '';
        if (prev.startsWith('/uploads/site/')) {
            const prevPath = path.join(__dirname, '..', prev.replace('/uploads/', 'uploads/'));
            fs.promises.unlink(prevPath).catch(() => {});
        }

        const imageUrl = `/uploads/site/${filename}`;
        settings.homeContent.founderImage = imageUrl;
        settings.markModified('homeContent');
        await settings.save();

        res.status(200).json({ success: true, imageUrl });
    } catch (error) {
        console.error('Error uploading home content image:', error);
        res.status(500).json({ success: false, message: 'Error uploading image' });
    }
});

// PUT /admin/settings - Update settings (Admin only)
router.put('/', authenticateAdmin, async (req, res) => {
    try {
        const { gamification, quranPoints, economy, maintenanceMode, heroConfig, amazon, homeContent } = req.body;

        let settings = await SystemSettings.getInstance();

        if (gamification) settings.gamification = { ...settings.gamification, ...gamification };
        if (req.body.quranPoints) settings.quranPoints = { ...settings.quranPoints, ...req.body.quranPoints };
        if (economy) settings.economy = { ...settings.economy, ...economy };
        if (heroConfig) settings.heroConfig = { ...settings.heroConfig, ...heroConfig };
        if (amazon) settings.amazon = { ...settings.amazon, ...amazon };
        if (homeContent) {
            settings.homeContent = { ...(settings.homeContent ? settings.homeContent.toObject ? settings.homeContent.toObject() : settings.homeContent : {}), ...homeContent };
            if (homeContent.statsOverride) {
                settings.homeContent.statsOverride = { ...(settings.homeContent.statsOverride ? settings.homeContent.statsOverride.toObject ? settings.homeContent.statsOverride.toObject() : settings.homeContent.statsOverride : {}), ...homeContent.statsOverride };
            }
            settings.markModified('homeContent');
        }

        if (req.body.printing) {
            console.log('Updating printing settings:', JSON.stringify(req.body.printing, null, 2));

            // Use set for deep update and mark paths as modified
            settings.set('printing', req.body.printing);
            settings.markModified('printing');
            settings.markModified('printing.paperTypes');
            settings.markModified('printing.printers');
            settings.markModified('printing.coverPrices');

            // Cleanup old fields from Mongoose document
            settings.set('printing.paperPrices', undefined);
            settings.set('printing.printColorPrices', undefined);
        }

        if (req.body.subscription) settings.subscription = { ...settings.subscription, ...req.body.subscription };
        if (typeof maintenanceMode !== 'undefined') settings.maintenanceMode = maintenanceMode;

        if (req.body.notificationSchedules) {
            settings.notificationSchedules = { ...settings.notificationSchedules, ...req.body.notificationSchedules };
        }

        const updatedSettings = await settings.save();

        if (req.body.notificationSchedules) {
            // Restart cron jobs
            const cronJobsService = require('../services/cron-jobs.service');
            await cronJobsService.restartCronJobs();
        }

        res.status(200).json({ message: 'Settings updated successfully', settings: updatedSettings });
    } catch (error) {
        console.error('Save Error:', error);
        res.status(500).json({ message: 'Error updating settings', error: error.message });
    }
});

module.exports = router;
