const fs = require('fs');
const path = require('path');
const Product = require('../models/Product.model');
const PublishAmazonProductJob = require('../jobs/publish-amazon-product.job');
const amazonListingService = require('../services/amazon/amazon-listing.service');

const bulkSyncJobs = new Map();
const BULK_JOB_FILE = path.join(__dirname, '..', 'logs', 'amazon-bulk-job.json');

function persistBulkJobToDisk(job) {
  try {
    const dir = path.dirname(BULK_JOB_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const { _isLoopActive, ...serializable } = job;
    fs.writeFileSync(BULK_JOB_FILE, JSON.stringify(serializable), 'utf8');
  } catch (err) {
    console.warn('⚠️ [AMAZON CATALOG] Failed to persist bulk job:', err.message);
  }
}

function loadBulkJobFromDisk() {
  try {
    if (!fs.existsSync(BULK_JOB_FILE)) return null;
    const raw = fs.readFileSync(BULK_JOB_FILE, 'utf8');
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.jobId) return null;
    // If server restarted while job was running, mark as paused so user can resume
    if (parsed.status === 'running' && Array.isArray(parsed.tasks) && parsed.processed < parsed.tasks.length) {
      parsed.status = 'paused';
    }
    parsed._isLoopActive = false;
    bulkSyncJobs.set(parsed.jobId, parsed);
    return parsed;
  } catch (err) {
    console.warn('⚠️ [AMAZON CATALOG] Failed to load persisted bulk job:', err.message);
    return null;
  }
}

function findJobById(jobId) {
  if (!jobId) return null;
  let job = bulkSyncJobs.get(jobId);
  if (!job) {
    const diskJob = loadBulkJobFromDisk();
    if (diskJob && diskJob.jobId === jobId) {
      job = diskJob;
    }
  }
  return job || null;
}

// Load any existing job on startup
loadBulkJobFromDisk();

function buildBulkTargetQuery({ scope, productIds, copyType, category }) {
  const query = { amazonStatus: 'published' };

  if (scope === 'all') {
    return { query, error: null };
  }

  if (scope === 'filtered') {
    if (copyType && copyType !== 'all') {
      query.copyType = copyType;
    }
    if (category && category !== 'all') {
      query.product_category = category;
    }
    return { query, error: null };
  }

  if (!Array.isArray(productIds) || productIds.length === 0) {
    return { query: null, error: 'يجب تحديد منتج واحد على الأقل' };
  }
  query._id = { $in: productIds };
  return { query, error: null };
}

function runBulkAmazonTasks(job) {
  if (job._isLoopActive) return;
  job._isLoopActive = true;
  job.status = 'running';

  (async () => {
    while (job.processed < job.tasks.length) {
      const task = job.tasks[job.processed];
      try {
        const res = await amazonListingService.updatePriceAndQuantity(task.sku, task.payload);
        if (res && res.success === false) {
          job.failed++;
        } else {
          job.succeeded++;
        }
      } catch (err) {
        job.failed++;
        console.error(`❌ [AMAZON CATALOG] Failed to push bulk update for ${task.sku}:`, err.message);
      }
      job.processed++;
      if (job.processed % 5 === 0 || job.processed === job.tasks.length) {
        persistBulkJobToDisk(job);
      }
      if (job.tasks.length > 1) {
        await new Promise(resolve => setTimeout(resolve, 150));
      }
    }
    job.status = 'completed';
    job.completedAt = new Date().toISOString();
    job._isLoopActive = false;
    persistBulkJobToDisk(job);
  })();
}

function serializeBulkJob(job) {
  if (!job) return null;
  const { tasks, _isLoopActive, ...publicJob } = job;
  return publicJob;
}

function startBulkAmazonSyncJob(type, tasks, dbUpdatedCount) {
  const jobId = `bulk_${type}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const job = {
    jobId,
    type,
    dbUpdatedCount,
    total: tasks.length,
    processed: 0,
    succeeded: 0,
    failed: 0,
    status: tasks.length === 0 ? 'completed' : 'running',
    startedAt: new Date().toISOString(),
    completedAt: tasks.length === 0 ? new Date().toISOString() : null,
    dismissed: false,
    tasks,
    _isLoopActive: false
  };
  bulkSyncJobs.set(jobId, job);
  persistBulkJobToDisk(job);

  setTimeout(() => bulkSyncJobs.delete(jobId), 30 * 60 * 1000).unref?.();

  if (tasks.length > 0) {
    runBulkAmazonTasks(job);
  }

  return serializeBulkJob(job);
}

class AmazonProductCatalogController {
  /**
   * Get Amazon products for catalog view with status filtering & statistics
   */
  async getCatalog(req, res) {
    try {
      const { status } = req.query;
      let filter = {};

      if (status === 'published') {
        filter = { amazonStatus: 'published' };
      } else if (status === 'deleted' || status === 'inactive') {
        filter = { amazonStatus: 'deleted' };
      } else if (status === 'failed') {
        filter = { amazonStatus: { $in: ['failed', 'incomplete'] } };
      } else if (status === 'suppressed') {
        filter = { amazonStatus: 'search_suppressed' };
      } else if (status === 'pending') {
        filter = { amazonStatus: { $in: ['pending', 'pending_asin', 'publishing', 'queued', 'retry'] } };
      } else {
        // 'all' or default: show all products tracked in Amazon integration
        filter = {
          amazonStatus: {
            $in: ['published', 'deleted', 'failed', 'incomplete', 'suppressed', 'search_suppressed', 'pending', 'pending_asin', 'publishing', 'queued', 'retry']
          }
        };
      }

      // Calculate statistics across all Amazon statuses
      const [publishedCount, deletedCount, failedCount, pendingCount, suppressedCount] = await Promise.all([
        Product.countDocuments({ amazonStatus: 'published' }),
        Product.countDocuments({ amazonStatus: 'deleted' }),
        Product.countDocuments({ amazonStatus: { $in: ['failed', 'incomplete'] } }),
        Product.countDocuments({ amazonStatus: { $in: ['pending', 'pending_asin', 'publishing', 'queued', 'retry'] } }),
        Product.countDocuments({ amazonStatus: 'search_suppressed' })
      ]);

      const products = await Product.find(filter)
        .select(
          '_id products_id product_name product_price amazonPrice product_quantity product_image image_path amazonStatus amazonSku amazonAsin amazonSyncedAt amazonLastError barcode product_category copyType publisher author createdAt views'
        )
        .sort({ amazonSyncedAt: -1, _id: -1 })
        .limit(5000);

      res.json({
        success: true,
        count: products.length,
        stats: {
          total: publishedCount + deletedCount + failedCount + pendingCount + suppressedCount,
          published: publishedCount,
          deleted: deletedCount,
          failed: failedCount,
          pending: pendingCount,
          suppressed: suppressedCount
        },
        data: products
      });
    } catch (error) {
      console.error('Error getting Amazon catalog:', error);
      res.status(500).json({
        success: false,
        message: 'Error getting Amazon catalog',
        error: error.message
      });
    }
  }

  /**
   * Update product data (price and quantity)
   */
  async updateProductData(req, res) {
    try {
      const { id } = req.params;
      const { amazonPrice, product_quantity } = req.body;

      const product = await Product.findById(id);
      if (!product) {
        return res.status(404).json({
          success: false,
          message: 'Product not found'
        });
      }

      const updateData = {};
      if (amazonPrice !== undefined && amazonPrice > 0) {
        updateData.amazonPrice = amazonPrice;
      }
      if (product_quantity !== undefined && product_quantity >= 0) {
        updateData.product_quantity = product_quantity;
      }

      if (Object.keys(updateData).length === 0) {
        return res.status(400).json({
          success: false,
          message: 'No valid data to update'
        });
      }

      // Sync directly to Amazon SP-API if product is published
      let amazonSyncResult = null;
      if (product.amazonSku && product.amazonStatus === 'published') {
        amazonSyncResult = await amazonListingService.updatePriceAndQuantity(product.amazonSku, {
          price: amazonPrice,
          quantity: product_quantity
        });
        if (amazonSyncResult?.success) {
          updateData.amazonSyncedAt = new Date();
        }
      }

      const updatedProduct = await Product.findByIdAndUpdate(id, updateData, { new: true });

      console.log('✅ [AMAZON CATALOG] PRODUCT_DATA_UPDATED', {
        timestamp: new Date().toISOString(),
        productId: id,
        updateData
      });

      res.json({
        success: true,
        message: 'Product data updated successfully',
        data: updatedProduct
      });
    } catch (error) {
      console.error('Error updating product data:', error);
      res.status(500).json({
        success: false,
        message: 'Error updating product data',
        error: error.message
      });
    }
  }

  /**
   * Bulk update Amazon price for selected products
   * Supports: fixed amount increase/decrease, percentage increase/decrease
   */
  /**
   * Get latest active or interrupted bulk sync job
   */
  async getLatestBulkJob(req, res) {
    if (bulkSyncJobs.size === 0) {
      loadBulkJobFromDisk();
    }
    const jobs = Array.from(bulkSyncJobs.values());
    const active = jobs.reverse().find(j => !j.dismissed && ['running', 'paused'].includes(j.status));
    if (active) {
      return res.json({ success: true, data: serializeBulkJob(active) });
    }
    res.json({ success: true, data: null });
  }

  /**
   * Get background bulk price/quantity sync job status
   */
  async getBulkJobStatus(req, res) {
    const { jobId } = req.params;
    const job = findJobById(jobId);
    if (!job) {
      return res.status(404).json({ success: false, message: 'المهمة غير موجودة أو انتهت' });
    }
    res.json({ success: true, data: serializeBulkJob(job) });
  }

  /**
   * Resume a bulk sync job if it still has remaining items
   */
  async resumeBulkJob(req, res) {
    const { jobId } = req.params;
    const job = findJobById(jobId);
    if (!job) {
      return res.status(404).json({ success: false, message: 'المهمة غير موجودة أو انتهت' });
    }
    job.dismissed = false;
    if (Array.isArray(job.tasks) && job.processed < job.tasks.length && !job._isLoopActive) {
      runBulkAmazonTasks(job);
    }
    persistBulkJobToDisk(job);
    res.json({ success: true, data: serializeBulkJob(job) });
  }

  /**
   * Dismiss bulk sync job banner
   */
  async dismissBulkJob(req, res) {
    const { jobId } = req.params;
    const job = findJobById(jobId);
    if (job) {
      job.dismissed = true;
      persistBulkJobToDisk(job);
    }
    res.json({ success: true });
  }

  /**
   * Bulk update Amazon product prices (selected, all published, or filtered by copyType/category)
   */
  async bulkUpdatePrice(req, res) {
    try {
      const { productIds, adjustmentType, adjustmentValue, scope = 'selected', copyType, category } = req.body;
      // adjustmentType: 'fixed_increase' | 'fixed_decrease' | 'percent_increase' | 'percent_decrease'
      // adjustmentValue: number (positive)

      const { query, error } = buildBulkTargetQuery({ scope, productIds, copyType, category });
      if (error) {
        return res.status(400).json({
          success: false,
          message: error
        });
      }

      if (!adjustmentType || adjustmentValue === undefined || adjustmentValue <= 0) {
        return res.status(400).json({
          success: false,
          message: 'يجب تحديد نوع التعديل والقيمة'
        });
      }

      const products = await Product.find(query);

      if (products.length === 0) {
        return res.status(404).json({
          success: false,
          message: 'لم يتم العثور على منتجات منشورة مطابقة للنطاق المحدد'
        });
      }

      const bulkOps = [];
      const amazonTasks = [];
      const results = [];
      const now = new Date();

      for (const product of products) {
        const currentPrice = product.amazonPrice || product.product_price || 0;
        let newPrice;

        switch (adjustmentType) {
          case 'fixed_increase':
            newPrice = currentPrice + adjustmentValue;
            break;
          case 'fixed_decrease':
            newPrice = currentPrice - adjustmentValue;
            break;
          case 'percent_increase':
            newPrice = currentPrice * (1 + adjustmentValue / 100);
            break;
          case 'percent_decrease':
            newPrice = currentPrice * (1 - adjustmentValue / 100);
            break;
          default:
            continue;
        }

        // Round up to nearest integer if decimal exists (e.g., 410.97 -> 411)
        newPrice = Math.max(1, Math.ceil(Math.round(newPrice * 100) / 100));

        bulkOps.push({
          updateOne: {
            filter: { _id: product._id },
            update: { $set: { amazonPrice: newPrice, amazonSyncedAt: now } }
          }
        });

        if (product.amazonSku) {
          amazonTasks.push({ sku: product.amazonSku, payload: { price: newPrice } });
        }

        results.push({
          _id: product._id,
          product_name: product.product_name,
          oldPrice: currentPrice,
          newPrice: newPrice
        });
      }

      if (bulkOps.length > 0) {
        await Product.bulkWrite(bulkOps, { ordered: false });
      }
      const job = startBulkAmazonSyncJob('price', amazonTasks, results.length);

      console.log('✅ [AMAZON CATALOG] BULK_PRICE_UPDATE', {
        timestamp: now.toISOString(),
        scope,
        copyType,
        category,
        count: results.length,
        adjustmentType,
        adjustmentValue,
        jobId: job.jobId
      });

      res.json({
        success: true,
        message: `تم تحديث أسعار ${results.length} منتج وجاري المزامنة مع أمازون`,
        count: results.length,
        jobId: job.jobId,
        job,
        data: results
      });
    } catch (error) {
      console.error('Error bulk updating prices:', error);
      res.status(500).json({
        success: false,
        message: 'حدث خطأ أثناء تحديث الأسعار',
        error: error.message
      });
    }
  }

  /**
   * Bulk update Amazon product quantities (selected, all published, or filtered by copyType/category)
   * Supports: set_fixed (uniform quantity), fixed_increase (+qty), fixed_decrease (-qty)
   * Also synchronizes with Amazon SP-API
   */
  async bulkUpdateQuantity(req, res) {
    try {
      const { productIds, adjustmentType, adjustmentValue, scope = 'selected', copyType, category } = req.body;

      const { query, error } = buildBulkTargetQuery({ scope, productIds, copyType, category });
      if (error) {
        return res.status(400).json({
          success: false,
          message: error
        });
      }

      const numVal = parseInt(adjustmentValue, 10);
      if (isNaN(numVal) || numVal < 0) {
        return res.status(400).json({
          success: false,
          message: 'قيمة الكمية غير صحيحة'
        });
      }

      if (['fixed_increase', 'fixed_decrease'].includes(adjustmentType) && numVal <= 0) {
        return res.status(400).json({
          success: false,
          message: 'يجب أن تكون قيمة الزيادة أو النقصان أكبر من صفر'
        });
      }

      const products = await Product.find(query);

      if (products.length === 0) {
        return res.status(404).json({
          success: false,
          message: 'لم يتم العثور على منتجات منشورة مطابقة للنطاق المحدد'
        });
      }

      const bulkOps = [];
      const amazonTasks = [];
      const results = [];
      const now = new Date();

      for (const product of products) {
        const currentQty = product.product_quantity ?? 0;
        let newQty = currentQty;

        switch (adjustmentType) {
          case 'set_fixed':
            newQty = numVal;
            break;
          case 'fixed_increase':
            newQty = currentQty + numVal;
            break;
          case 'fixed_decrease':
            newQty = Math.max(0, currentQty - numVal);
            break;
          default:
            continue;
        }

        newQty = Math.max(0, Math.floor(newQty));

        bulkOps.push({
          updateOne: {
            filter: { _id: product._id },
            update: { $set: { product_quantity: newQty, amazonSyncedAt: now } }
          }
        });

        if (product.amazonSku) {
          amazonTasks.push({ sku: product.amazonSku, payload: { quantity: newQty } });
        }

        results.push({
          _id: product._id,
          product_name: product.product_name,
          oldQuantity: currentQty,
          newQuantity: newQty
        });
      }

      if (bulkOps.length > 0) {
        await Product.bulkWrite(bulkOps, { ordered: false });
      }
      const job = startBulkAmazonSyncJob('quantity', amazonTasks, results.length);

      console.log('✅ [AMAZON CATALOG] BULK_QUANTITY_UPDATE', {
        timestamp: now.toISOString(),
        scope,
        copyType,
        category,
        count: results.length,
        adjustmentType,
        adjustmentValue: numVal,
        jobId: job.jobId
      });

      res.json({
        success: true,
        message: `تم تحديث كميات ${results.length} منتج وجاري المزامنة مع أمازون`,
        count: results.length,
        jobId: job.jobId,
        job,
        data: results
      });
    } catch (error) {
      console.error('Error bulk updating quantities:', error);
      res.status(500).json({
        success: false,
        message: 'حدث خطأ أثناء تحديث الكميات',
        error: error.message
      });
    }
  }

  /**
   * Republish / reactivate product to Amazon (with automatic queue & direct fallback)
   */
  async republishProduct(req, res) {
    try {
      const { id } = req.params;

      // Find product by _id
      const product = await Product.findById(id);
      if (!product) {
        return res.status(404).json({
          success: false,
          message: 'المنتج غير موجود'
        });
      }

      const productId = product.products_id || product._id.toString();

      // Check if product is already being published
      if (product.amazonStatus === 'publishing') {
        return res.status(400).json({
          success: false,
          message: 'المنتج قيد النشر والمزامنة حالياً'
        });
      }

      // If Redis Queue is available, use background queue
      if (PublishAmazonProductJob.isAvailable()) {
        const existingJob = await PublishAmazonProductJob.getActiveJob(productId, 'publish');
        if (existingJob) {
          return res.status(400).json({
            success: false,
            message: 'توجد مهمة نشر نشطة بالفعل لهذا المنتج',
            jobId: existingJob.id
          });
        }

        await Product.findByIdAndUpdate(id, {
          amazonStatus: 'queued',
          amazonSyncInProgress: true,
          amazonRetryCount: 0,
          amazonLastError: null
        });

        const job = await PublishAmazonProductJob.add(productId);

        return res.json({
          success: true,
          message: 'تمت جدولة إعادة التفعيل والنشر على أمازون بنجاح',
          jobId: job.id,
          productId: id
        });
      } else {
        // Direct publish attempt if queue is offline
        const AmazonWorkflowService = require('../services/amazon/amazon-workflow.service');
        await Product.findByIdAndUpdate(id, {
          amazonStatus: 'publishing',
          amazonSyncInProgress: true,
          amazonLastError: null
        });

        try {
          const directResult = await AmazonWorkflowService.publishProduct(productId);
          return res.json({
            success: true,
            message: 'تم تفعيل ونشر المنتج على أمازون مباشرة بنجاح!',
            data: directResult
          });
        } catch (pubErr) {
          await Product.findByIdAndUpdate(id, {
            amazonStatus: 'failed',
            amazonLastError: pubErr.message,
            amazonSyncInProgress: false
          });
          return res.status(500).json({
            success: false,
            message: 'فشل التفعيل المباشر على أمازون: ' + pubErr.message
          });
        }
      }
    } catch (error) {
      console.error('Error republishing product:', error);
      res.status(500).json({
        success: false,
        message: 'حدث خطأ أثناء إعادة تفعيل المنتج',
        error: error.message
      });
    }
  }

  /**
   * Repair product data and reactivate/publish to Amazon
   */
  async repairAndReactivate(req, res) {
    try {
      const { id } = req.params;
      const { product_name, amazonPrice, product_quantity, barcode, amazonAsin, product_image } = req.body;

      const product = await Product.findById(id);
      if (!product) {
        return res.status(404).json({ success: false, message: 'المنتج غير موجود' });
      }

      const updateData = {
        amazonLastError: null,
        amazonSyncInProgress: true,
        amazonRetryCount: 0
      };

      if (product_name) updateData.product_name = product_name;
      if (amazonPrice) updateData.amazonPrice = amazonPrice;
      if (product_quantity !== undefined) updateData.product_quantity = product_quantity;
      if (barcode) updateData.barcode = barcode;
      if (amazonAsin) updateData.amazonAsin = amazonAsin;
      if (product_image) {
        updateData.product_image = product_image;
        updateData.image_path = product_image;
      }

      // If product already has an active SKU on Amazon, push real-time patch (image, price, quantity, title)
      if (product.amazonSku) {
        amazonListingService.updatePriceAndQuantity(product.amazonSku, {
          price: amazonPrice || product.amazonPrice || product.product_price,
          quantity: product_quantity !== undefined ? product_quantity : product.product_quantity,
          imageUrl: product_image || product.product_image,
          title: product_name || product.product_name
        }).then(patchRes => {
          console.log(`✅ [AMAZON CATALOG] Live patch sent during repair for ${product.amazonSku}:`, patchRes.status);
        }).catch(patchErr => {
          console.error(`⚠️ [AMAZON CATALOG] Live patch during repair failed for ${product.amazonSku}:`, patchErr.message);
        });
      }

      const productId = product.products_id || product._id.toString();

      if (PublishAmazonProductJob.isAvailable()) {
        updateData.amazonStatus = 'queued';
        await Product.findByIdAndUpdate(id, updateData);
        const job = await PublishAmazonProductJob.add(productId, 'publish');
        return res.json({
          success: true,
          message: 'تم حفظ التعديلات وبدء إعادة التفعيل والنشر على أمازون',
          jobId: job.id
        });
      } else {
        const AmazonWorkflowService = require('../services/amazon/amazon-workflow.service');
        updateData.amazonStatus = 'publishing';
        await Product.findByIdAndUpdate(id, updateData);

        try {
          const directResult = await AmazonWorkflowService.publishProduct(productId);
          return res.json({
            success: true,
            message: 'تم حفظ بيانات الإصلاح ونشر المنتج على أمازون بنجاح!',
            data: directResult
          });
        } catch (pubErr) {
          await Product.findByIdAndUpdate(id, {
            amazonStatus: 'failed',
            amazonLastError: pubErr.message,
            amazonSyncInProgress: false
          });
          return res.status(500).json({
            success: false,
            message: 'فشل النشر على أمازون: ' + pubErr.message
          });
        }
      }
    } catch (error) {
      console.error('Error repairing product:', error);
      res.status(500).json({
        success: false,
        message: 'حدث خطأ أثناء إصلاح وتفعيل المنتج',
        error: error.message
      });
    }
  }

  /**
   * Get product details for editing
   */
  async getProductDetails(req, res) {
    try {
      const { id } = req.params;

      const product = await Product.findById(id);
      if (!product) {
        return res.status(404).json({
          success: false,
          message: 'Product not found'
        });
      }

      res.json({
        success: true,
        data: {
          _id: product._id,
          products_id: product.products_id,
          product_name: product.product_name,
          product_price: product.product_price,
          amazonPrice: product.amazonPrice,
          product_quantity: product.product_quantity,
          product_description: product.product_description,
          product_image: product.product_image,
          image_path: product.image_path,
          amazonStatus: product.amazonStatus,
          amazonSku: product.amazonSku,
          amazonAsin: product.amazonAsin,
          amazonLastError: product.amazonLastError,
          amazonSyncedAt: product.amazonSyncedAt
        }
      });
    } catch (error) {
      console.error('Error getting product details:', error);
      res.status(500).json({
        success: false,
        message: 'Error getting product details',
        error: error.message
      });
    }
  }

  /**
   * Sync all Amazon products with Seller Central
   */
  async syncAll(req, res) {
    try {
      if (!PublishAmazonProductJob.isAvailable()) {
        return res.status(503).json({
          success: false,
          message: 'Amazon queue service is currently unavailable'
        });
      }

      const job = await PublishAmazonProductJob.syncAll();

      console.log('✅ [AMAZON CATALOG] BULK_SYNC_INITIATED', {
        timestamp: new Date().toISOString(),
        jobId: job.id
      });

      res.json({
        success: true,
        message: 'Bulk synchronization initiated',
        jobId: job.id
      });
    } catch (error) {
      console.error('Error initiating bulk sync:', error);
      res.status(500).json({
        success: false,
        message: 'Error initiating bulk sync',
        error: error.message
      });
    }
  }

  /**
   * Bulk update product status
   */
  async bulkUpdateStatus(req, res) {
    try {
      const { productIds, status } = req.body;

      if (!Array.isArray(productIds) || productIds.length === 0) {
        return res.status(400).json({
          success: false,
          message: 'Product IDs array is required'
        });
      }

      if (!status) {
        return res.status(400).json({
          success: false,
          message: 'Status is required'
        });
      }

      const result = await Product.updateMany(
        { _id: { $in: productIds } },
        { amazonStatus: status }
      );

      console.log('✅ [AMAZON CATALOG] BULK_STATUS_UPDATE', {
        timestamp: new Date().toISOString(),
        count: result.modifiedCount,
        status
      });

      res.json({
        success: true,
        message: 'Products status updated',
        modifiedCount: result.modifiedCount
      });
    } catch (error) {
      console.error('Error bulk updating status:', error);
      res.status(500).json({
        success: false,
        message: 'Error bulk updating status',
        error: error.message
      });
    }
  }

  /**
   * Sync and remove deleted/inactive listings using Amazon Merchant Listings Report
   * This is ultra-fast (~10s), matches 100% with Seller Central, and also cleans inactive listings from Amazon.
   */
  async syncDeletedListings(req, res) {
    try {
      const zlib = require('zlib');
      const amazonAuth = require('../services/amazon/amazon-auth.service');
      const amazonListingService = require('../services/amazon/amazon-listing.service');
      const client = await amazonAuth.getClient();
      const marketplaceId = await amazonAuth.getMarketplaceId();

      console.log('🔄 [AMAZON CATALOG] Requesting Merchant Listings Report from Amazon...');

      const createReportRes = await client.callAPI({
        operation: 'createReport',
        endpoint: 'reports',
        body: {
          reportType: 'GET_MERCHANT_LISTINGS_ALL_DATA',
          marketplaceIds: [marketplaceId]
        }
      });

      const reportId = createReportRes.reportId;
      let reportDocId = null;

      // Poll until report is ready (typically 3-10 seconds)
      for (let i = 0; i < 20; i++) {
        await new Promise(r => setTimeout(r, 2000));
        const reportStatus = await client.callAPI({
          operation: 'getReport',
          endpoint: 'reports',
          path: { reportId }
        });

        if (reportStatus.processingStatus === 'DONE') {
          reportDocId = reportStatus.reportDocumentId;
          break;
        } else if (reportStatus.processingStatus === 'FATAL' || reportStatus.processingStatus === 'CANCELLED') {
          throw new Error(`Amazon report failed with status: ${reportStatus.processingStatus}`);
        }
      }

      if (!reportDocId) {
        throw new Error('Timed out waiting for Amazon report generation');
      }

      // Download report document
      const doc = await client.callAPI({
        operation: 'getReportDocument',
        endpoint: 'reports',
        path: { reportDocumentId: reportDocId }
      });

      const fetch = (...args) => import('node-fetch').then(({default: fetch}) => fetch(...args));
      const fileRes = await fetch(doc.url);
      let text = '';
      if (doc.compressionAlgorithm === 'GZIP') {
        const buffer = await fileRes.buffer();
        text = zlib.gunzipSync(buffer).toString('utf-8');
      } else {
        text = await fileRes.text();
      }

      const lines = text.split('\n').filter(l => l.trim().length > 0);
      const headerLine = lines[0].replace(/^\uFEFF/, '');
      const headers = headerLine.split('\t').map(h => h.trim());

      const skuIdx = headers.indexOf('seller-sku');
      const asinIdx = headers.indexOf('asin1');
      const statusIdx = headers.indexOf('status');

      const amazonActiveSkus = new Set();
      const amazonActiveAsins = new Set();
      const inactiveOnAmazon = [];

      for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split('\t');
        const sku = cols[skuIdx]?.trim();
        const asin = cols[asinIdx]?.trim();
        const status = cols[statusIdx]?.trim();

        if (status && status.toLowerCase() === 'active') {
          if (sku) amazonActiveSkus.add(sku);
          if (asin) amazonActiveAsins.add(asin);
        } else if (status) {
          inactiveOnAmazon.push({ sku, asin, status });
        }
      }

      // Delete inactive listings from Amazon itself if any exist
      let deletedFromAmazonCount = 0;
      for (const item of inactiveOnAmazon) {
        if (item.sku) {
          try {
            await amazonListingService.deleteListing(item.sku);
            deletedFromAmazonCount++;
          } catch (delErr) {
            console.error(`Failed to delete inactive SKU ${item.sku} from Amazon:`, delErr.message);
          }
        }
      }

      // Match against published products in Kenouz DB
      const published = await Product.find({ amazonStatus: 'published' })
        .select('_id product_name amazonSku amazonAsin');

      const deletedItems = [];

      for (const product of published) {
        const isActiveOnAmazon =
          (product.amazonSku && amazonActiveSkus.has(product.amazonSku)) ||
          (product.amazonAsin && amazonActiveAsins.has(product.amazonAsin));

        if (!isActiveOnAmazon) {
          await Product.findByIdAndUpdate(product._id, {
            amazonStatus: 'deleted',
            amazonLastError: 'تم حذفه من أمازون (غير مفعل أو محذوف في Seller Central)',
            amazonSyncInProgress: false
          });
          deletedItems.push({
            _id: product._id,
            name: product.product_name,
            sku: product.amazonSku,
            asin: product.amazonAsin
          });
        }
      }

      console.log(`✅ [AMAZON CATALOG] SYNC COMPLETED: Checked ${published.length}, removed ${deletedItems.length} from local DB, deleted ${deletedFromAmazonCount} inactive from Amazon`);

      res.json({
        success: true,
        message: `تمت المطابقة بنجاح: تم فحص ${published.length} منتج وإزالة ${deletedItems.length} منتج محذوف/غير مفعل وحذف ${deletedFromAmazonCount} من أمازون`,
        checkedCount: published.length,
        deletedCount: deletedItems.length,
        deletedFromAmazonCount,
        deletedItems
      });
    } catch (error) {
      console.error('Error syncing deleted listings:', error);
      res.status(500).json({
        success: false,
        message: 'حدث خطأ أثناء فحص ومزامنة المنتجات المحذوفة',
        error: error.message
      });
    }
  }

  /**
   * Remove a single product from Amazon catalog permanently (keeps product on Karamawy)
   */
  async removeFromCatalog(req, res) {
    try {
      const { id } = req.params;
      const product = await Product.findByIdAndUpdate(id, {
        amazonStatus: 'not_applicable',
        amazonSku: null,
        amazonAsin: null,
        amazonSubmissionId: null,
        amazonLastError: null,
        amazonSyncInProgress: false
      }, { new: true });

      if (!product) {
        return res.status(404).json({ success: false, message: 'المنتج غير موجود' });
      }

      res.json({
        success: true,
        message: 'تمت إزالة المنتج نهائياً من كتالوج أمازون بنجاح',
        data: product
      });
    } catch (error) {
      console.error('Error removing from catalog:', error);
      res.status(500).json({
        success: false,
        message: 'حدث خطأ أثناء إزالة المنتج من الكتالوج',
        error: error.message
      });
    }
  }

  /**
   * Bulk remove selected products from Amazon catalog permanently (keeps products on Karamawy)
   */
  async bulkRemoveFromCatalog(req, res) {
    try {
      const { productIds } = req.body;
      if (!Array.isArray(productIds) || productIds.length === 0) {
        return res.status(400).json({
          success: false,
          message: 'يرجى تحديد منتج واحد على الأقل'
        });
      }

      const result = await Product.updateMany(
        { _id: { $in: productIds } },
        {
          $set: {
            amazonStatus: 'not_applicable',
            amazonSku: null,
            amazonAsin: null,
            amazonSubmissionId: null,
            amazonLastError: null,
            amazonSyncInProgress: false
          }
        }
      );

      res.json({
        success: true,
        count: result.modifiedCount ?? result.nModified ?? productIds.length,
        message: `تمت إزالة ${result.modifiedCount ?? productIds.length} منتج نهائياً من كتالوج أمازون بنجاح`
      });
    } catch (error) {
      console.error('Error bulk removing from catalog:', error);
      res.status(500).json({
        success: false,
        message: 'حدث خطأ أثناء حذف المنتجات المحددة من الكتالوج',
        error: error.message
      });
    }
  }

  /**
   * Scan published products on Amazon and detect SEARCH_SUPPRESSED items.
   * Checks SP-API getListingsItem issues for each published product and marks suppressions.
   */
  async scanSuppressedListings(req, res) {
    try {
      const amazonAuth = require('../services/amazon/amazon-auth.service');
      const client = await amazonAuth.getClient();
      const marketplaceId = await amazonAuth.getMarketplaceId();
      const sellerId = await amazonAuth.getSellerId();

      const publishedProducts = await Product.find({ amazonStatus: 'published', amazonSku: { $ne: null } })
        .select('_id product_name amazonSku amazonAsin product_image')
        .lean();

      console.log(`🔍 [AMAZON CATALOG] Scanning ${publishedProducts.length} published products for suppression issues...`);

      const suppressedItems = [];
      const errors = [];
      let checked = 0;

      // Process in batches of 5 with 1 second delay between batches (SP-API rate limit)
      const batchSize = 5;
      for (let i = 0; i < publishedProducts.length; i += batchSize) {
        const batch = publishedProducts.slice(i, i + batchSize);

        const batchResults = await Promise.allSettled(
          batch.map(async (product) => {
            try {
              const listing = await client.callAPI({
                operation: 'getListingsItem',
                endpoint: 'listingsItems',
                path: { sellerId, sku: product.amazonSku },
                query: {
                  marketplaceIds: [marketplaceId],
                  includedData: ['summaries', 'issues']
                }
              });

              const issues = listing.issues || [];
              const suppressionIssues = issues.filter(issue =>
                issue.enforcements?.actions?.some(a =>
                  a.action === 'SEARCH_SUPPRESSED' || a.action === 'LISTING_SUPPRESSED' || a.action === 'ATTRIBUTE_SUPPRESSED'
                )
              );

              if (suppressionIssues.length > 0) {
                const issueMessages = suppressionIssues.map(i => i.message).join(' | ');
                const issueCodes = suppressionIssues.map(i => i.code).join(', ');

                await Product.findByIdAndUpdate(product._id, {
                  amazonStatus: 'search_suppressed',
                  amazonLastError: `🚫 تم منع البحث (Codes: ${issueCodes}): ${issueMessages.substring(0, 500)}`
                });

                suppressedItems.push({
                  _id: product._id,
                  name: product.product_name,
                  sku: product.amazonSku,
                  asin: product.amazonAsin,
                  issues: suppressionIssues.map(i => ({
                    code: i.code,
                    message: i.message,
                    action: i.enforcements?.actions?.[0]?.action
                  }))
                });
              }
              checked++;
            } catch (err) {
              errors.push({ sku: product.amazonSku, error: err.message });
            }
          })
        );

        // Respect SP-API rate limit
        if (i + batchSize < publishedProducts.length) {
          await new Promise(r => setTimeout(r, 1200));
        }
      }

      console.log(`✅ [AMAZON CATALOG] Scan complete: checked ${checked}, found ${suppressedItems.length} suppressed, ${errors.length} errors`);

      res.json({
        success: true,
        message: `تم فحص ${checked} منتج: وُجد ${suppressedItems.length} منتج تم منع بحثه على أمازون`,
        checkedCount: checked,
        suppressedCount: suppressedItems.length,
        errorCount: errors.length,
        suppressedItems,
        errors: errors.slice(0, 10) // limit error details
      });
    } catch (error) {
      console.error('Error scanning suppressed listings:', error);
      res.status(500).json({
        success: false,
        message: 'حدث خطأ أثناء فحص المنتجات المحجوبة',
        error: error.message
      });
    }
  }

  /**
   * Fix a search-suppressed product by patching its image (and optionally title) on Amazon in real-time.
   */
  async fixSuppressedImage(req, res) {
    try {
      const { id } = req.params;
      const { imageUrl, title } = req.body;

      if (!imageUrl || !imageUrl.startsWith('http')) {
        return res.status(400).json({ success: false, message: 'يجب إدخال رابط صورة صحيح يبدأ بـ https://' });
      }

      const product = await Product.findById(id);
      if (!product || !product.amazonSku) {
        return res.status(404).json({ success: false, message: 'المنتج غير موجود أو ليس لديه SKU على أمازون' });
      }

      // Patch image (and title if provided) on Amazon via SP-API
      const patchResult = await amazonListingService.updatePriceAndQuantity(product.amazonSku, {
        imageUrl,
        title: title || undefined
      });

      // Update local DB
      const updateData = {
        product_image: imageUrl,
        image_path: imageUrl,
        amazonSyncedAt: new Date()
      };
      if (title) updateData.product_name = title;

      if (patchResult?.success || patchResult?.status === 'ACCEPTED') {
        updateData.amazonStatus = 'published';
        updateData.amazonLastError = null;
      }

      await Product.findByIdAndUpdate(id, updateData);

      console.log(`✅ [AMAZON CATALOG] Fix suppressed image for SKU ${product.amazonSku}:`, patchResult?.status);

      res.json({
        success: patchResult?.success || patchResult?.status === 'ACCEPTED',
        message: patchResult?.status === 'ACCEPTED'
          ? 'تم إرسال الصورة الجديدة لأمازون بنجاح ✅ وسيتم رفع حظر البحث خلال 15 دقيقة - ساعتين'
          : 'تم إرسال الصورة ولكن قد تحتاج لمراجعة إضافية من أمازون',
        patchStatus: patchResult?.status,
        issues: patchResult?.issues || []
      });
    } catch (error) {
      console.error('Error fixing suppressed image:', error);
      res.status(500).json({
        success: false,
        message: 'حدث خطأ أثناء تحديث صورة المنتج',
        error: error.message
      });
    }
  }
}

module.exports = new AmazonProductCatalogController();
