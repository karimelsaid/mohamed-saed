const express = require('express');
const router = express.Router();
const authenticateAdmin = require('../middleware/admin.auth');
const backupService = require('../services/backup.service');

// POST /api/admin/backup/run - Trigger a full database backup (local + Google Drive)
router.post('/run', authenticateAdmin, async (req, res) => {
    try {
        const entry = await backupService.runBackup({ uploadToGoogleDrive: true });
        res.json({ success: true, backup: entry });
    } catch (error) {
        console.error('❌ [Backup] Run failed:', error);
        res.status(500).json({ success: false, message: 'Backup failed: ' + error.message });
    }
});

// GET /api/admin/backup/list - List available backups
router.get('/list', authenticateAdmin, (req, res) => {
    try {
        res.json({ success: true, backups: backupService.listBackups() });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to list backups' });
    }
});

// GET /api/admin/backup/download/:fileName - Download a local backup file
router.get('/download/:fileName', authenticateAdmin, (req, res) => {
    try {
        const filePath = backupService.getBackupFilePath(req.params.fileName);
        if (!filePath) {
            return res.status(404).json({ success: false, message: 'Backup file not found' });
        }
        res.download(filePath, req.params.fileName);
    } catch (error) {
        res.status(500).json({ success: false, message: 'Download failed' });
    }
});

// POST /api/admin/backup/cleanup - Delete old local backups beyond retention
router.post('/cleanup', authenticateAdmin, (req, res) => {
    try {
        const keep = parseInt(req.body?.keepCount, 10) || 14;
        const deleted = backupService.deleteOldBackups(keep);
        res.json({ success: true, deletedCount: deleted });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Cleanup failed' });
    }
});

module.exports = router;
