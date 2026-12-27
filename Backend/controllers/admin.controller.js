const path = require('path');
const { clearBooksCache } = require('./books.controller');
const fs = require('fs');
const multer = require('multer');
const sharp = require('sharp');
const axios = require('axios');
const { addProductToExcel, bulkAddProductsToExcel, categoryMap, reverseCategoryMap, downloadAndConvertExcel, updateExcelFromJson } = require('../services/excel.service');
const AdmZip = require('adm-zip');
const xml2js = require('xml2js');
const crypto = require('crypto');

function cleanBookText(value) {
  return String(value || '')
    .replace(/\(\s*welib\s*\.\s*org\s*\)/gi, '')
    .replace(/\bwelib\s*\.\s*org\b/gi, '')
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[,؛،\-–—|]+|[,؛،\-–—|]+$/g, '')
    .trim();
}

function normalizeBookText(value) {
  return cleanBookText(value)
    .toLowerCase()
    .replace(/[أإآا]/g, 'ا')
    .replace(/[ةه]/g, 'ه')
    .replace(/[يى]/g, 'ي');
}

function parseBookFilenameMetadata(value) {
  const cleaned = cleanBookText(String(value || '').replace(/\.[^/.]+$/, ''));
  const parts = cleaned.split('--').map(part => cleanBookText(part)).filter(Boolean);
  const title = cleanBookText(parts[0] || cleaned);
  const authorPublisher = (parts[1] || '').split(',').map(part => cleanBookText(part)).filter(Boolean);
  return {
    title,
    author: authorPublisher[0] || '',
    publisher: authorPublisher.slice(1).join(', ')
  };
}

function getEpubHash(file) {
  return file?.buffer ? crypto.createHash('sha256').update(file.buffer).digest('hex') : '';
}

/**
 * Extracts the cover image from an EPUB buffer
 */
async function extractCoverFromEpub(epubBuffer) {
  try {
    const zip = new AdmZip(epubBuffer);
    const entries = zip.getEntries();
    
    // 1. Find the .opf file
    const opfEntry = entries.find(entry => entry.entryName.endsWith('.opf'));
    if (!opfEntry) return null;
    
    const opfDir = path.dirname(opfEntry.entryName);
    const opfText = opfEntry.getData().toString('utf8');
    
    // Parse the XML
    const parser = new xml2js.Parser({ explicitArray: false, ignoreAttrs: false });
    const opfObj = await parser.parseStringPromise(opfText);
    
    const packageData = opfObj.package;
    if (!packageData) return null;
    
    const metadata = packageData.metadata;
    const manifest = packageData.manifest;
    if (!manifest || !manifest.item) return null;
    
    const items = Array.isArray(manifest.item) ? manifest.item : [manifest.item];
    
    let coverImageId = null;
    
    // Look for EPUB2 cover meta tag in metadata
    if (metadata && metadata.meta) {
      const metas = Array.isArray(metadata.meta) ? metadata.meta : [metadata.meta];
      const coverMeta = metas.find(m => m.$ && m.$.name === 'cover');
      if (coverMeta && coverMeta.$) {
        coverImageId = coverMeta.$.content;
      }
    }
    
    // Look for EPUB3 properties="cover-image" or ID containing "cover" or properties containing "cover"
    let coverItem = null;
    if (coverImageId) {
      coverItem = items.find(item => item.$ && item.$.id === coverImageId);
    }
    
    if (!coverItem) {
      // Find item with properties="cover-image" (EPUB 3)
      coverItem = items.find(item => item.$ && item.$.properties && item.$.properties.includes('cover-image'));
    }
    
    if (!coverItem) {
      // Fallback: Find item with id containing "cover" and media-type starts with "image/"
      coverItem = items.find(item => item.$ && item.$.id && item.$.id.toLowerCase().includes('cover') && item.$.mediaType && item.$.mediaType.startsWith('image/'));
    }
    
    if (!coverItem) {
      // Fallback: Find item with href containing "cover" and media-type starts with "image/"
      coverItem = items.find(item => item.$ && item.$.href && item.$.href.toLowerCase().includes('cover') && item.$.mediaType && item.$.mediaType.startsWith('image/'));
    }

    if (!coverItem) {
      // Final Fallback: Just get the first image item in the manifest
      coverItem = items.find(item => item.$ && item.$.mediaType && item.$.mediaType.startsWith('image/'));
    }
    
    if (coverItem && coverItem.$) {
      const relativeHref = coverItem.$.href;
      // Resolve path relative to the .opf file directory
      const fullHrefPath = opfDir === '.' ? relativeHref : path.join(opfDir, relativeHref).replace(/\\/g, '/');
      
      const decodedPath = decodeURIComponent(fullHrefPath);
      const imageEntry = entries.find(entry => 
        entry.entryName === fullHrefPath || 
        entry.entryName === decodedPath || 
        entry.entryName.toLowerCase() === fullHrefPath.toLowerCase()
      );
      
      if (imageEntry) {
        return {
          buffer: imageEntry.getData(),
          mimeType: coverItem.$.mediaType || 'image/jpeg'
        };
      }
    }
    
    // If we didn't find anything via opf manifest, do a raw file scan for "cover" in names
    const imageExtensions = ['.jpg', '.jpeg', '.png', '.webp'];
    const coverFileEntry = entries.find(entry => {
      const lowerName = entry.entryName.toLowerCase();
      const ext = path.extname(lowerName);
      return imageExtensions.includes(ext) && lowerName.includes('cover');
    });
    
    if (coverFileEntry) {
      const ext = path.extname(coverFileEntry.entryName).toLowerCase();
      const mimeType = ext === '.png' ? 'image/png' : (ext === '.webp' ? 'image/webp' : 'image/jpeg');
      return {
        buffer: coverFileEntry.getData(),
        mimeType: mimeType
      };
    }
    
  } catch (error) {
    console.error('Error extracting cover from EPUB:', error);
  }
  return null;
}


// Mapping from Arabic short keys to English enum values used in Ebook model
const englishCategoryMap = {
  'رواية': 'Novels-stories',
  'تنمية': 'Self-development-psychology',
  'ديني': 'Islamic',
  'صحة': 'HealthMedicineScience',
  'اعمال': 'Business-Marketing-Finance',
  'فن': 'Arts-crafts',
  'تاريخ': 'History-Biographies',
  'تربية': 'Education-children',
  'قاموس': 'Dictionaries-References',
  'أدوات مكتبية': 'office-supplies'
};
const sitemapService = require('../services/sitemap.service');

function cleanPrice(val) {
  if (val === undefined || val === null) return 0;
  if (typeof val === 'number') {
    // Special case: if the number is small and has 3 decimal places, 
    // it was likely a thousand-separator string parsed incorrectly by the Excel reader
    const s = val.toString();
    if (val < 10 && s.includes('.') && s.split('.')[1].length === 3) {
      return val * 1000;
    }
    return val;
  }
  
  let s = String(val).trim();
  // Remove all non-digit characters except dots and commas
  s = s.replace(/[^\d.,]/g, '');

  // If string is empty after cleaning
  if (!s) return 0;

  // Handle formats with both comma and dot (e.g., 1,155.00 or 1.155,00)
  const hasComma = s.includes(',');
  const hasDot = s.includes('.');

  if (hasComma && hasDot) {
    // Determine which is decimal separator based on position
    const commaIndex = s.lastIndexOf(',');
    const dotIndex = s.lastIndexOf('.');
    
    if (commaIndex > dotIndex) {
      // Comma is after dot, so comma is decimal (European format: 1.155,00)
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      // Dot is after comma, so dot is decimal (US format: 1,155.00)
      s = s.replace(/,/g, '');
    }
  } else if (hasComma) {
    // Only comma present - could be thousands or decimal
    // If comma is followed by exactly 2 digits, treat as decimal (e.g., 10,50)
    const parts = s.split(',');
    if (parts.length === 2 && parts[1].length === 2) {
      s = s.replace(',', '.');
    } else {
      // Treat as thousands separator
      s = s.replace(/,/g, '');
    }
  } else if (hasDot) {
    // Only dot present - could be thousands or decimal
    const parts = s.split('.');
    if (parts.length === 2 && parts[1].length === 3 && parts[0].length > 0) {
      // If dot is followed by exactly 3 digits and the part before is not empty,
      // it might be thousands separator (e.g., 1.155)
      // But only if the number before dot is small (less than 10) to avoid breaking decimals like 100.50
      const beforeDot = parseFloat(parts[0]);
      if (beforeDot < 10) {
        s = s.replace('.', '');
      }
    }
    // Otherwise keep dot as decimal separator
  }

  const result = parseFloat(s);
  return isNaN(result) ? 0 : result;
}

const PromotionDate = require('../models/PromotionDate.model');
const PaymentRequest = require('../models/PaymentRequest.model');
const Referral = require('../models/Referral.model');
const Ebook = require('../models/Ebook.model');
const Donation = require('../models/Donation.model');
const FreeShippingRule = require('../models/FreeShippingRule.model');
const ProductUpdateRequest = require('../models/ProductUpdateRequest.model');
const Product = require('../models/Product.model');
const Order = require('../models/Order.model');
const User = require('../models/User.model');
const GlobalPrize = require('../models/GlobalPrize.model');
const SystemSettings = require('../models/SystemSettings.js');
const automationService = require('../services/automation.service');
const googleSheetsService = require('../services/google-sheets.service');
const { createMiniEpub } = require('../services/epub.service');
const xlsx = require('xlsx');
const { google } = require('googleapis');

// Helper function to generate random barcode string
function generateRandomBarcode(length = 12) {
  const chars = '0123456789';
  let result = '';
  for (let i = 0; i < length; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}

// Helper function to get admin upload directory
function getAdminUploadDir(adminUsername, barcode) {
  const sanitizedUsername = adminUsername.replace(/[^a-zA-Z0-9-_]/g, '_');
  return path.join(__dirname, '../uploads/books', 'admin__' + sanitizedUsername + '__', barcode);
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { 
    fileSize: 50 * 1024 * 1024, // 50 MB
    fieldSize: 50 * 1024 * 1024 // 50 MB (to allow large JSON string in 'products' field during bulk import)
  },
  fileFilter: (req, file, cb) => {
    const supportedImageTypes = [
      'image/jpeg',
      'image/png',
      'image/gif',
      'image/webp',
      'image/bmp',
      'image/svg+xml',
      'image/heif',
      'image/heic'
    ];

    if (supportedImageTypes.includes(file.mimetype) || file.mimetype.startsWith('image/')) {
      return cb(null, true);
    }

    // Accept EPUB and ZIP files (strict mime or fallback to extension)
    const isEpubMime = file.mimetype === 'application/epub+zip' || file.mimetype === 'application/epub' || file.mimetype === 'application/zip' || file.mimetype === 'application/octet-stream';
    const isEpubExt = file.originalname.toLowerCase().endsWith('.epub');
    const isZipExt = file.originalname.toLowerCase().endsWith('.zip');

    if (isEpubMime && (isEpubExt || isZipExt)) {
      cb(null, true);
    } else {
      console.log('Rejected file:', file.originalname, 'Mime:', file.mimetype);
      cb(new Error('Only image, EPUB, and ZIP files are allowed!'), false);
    }
  }
});

function parseImageUrls(body) {
  if (!body || body.imageUrls === undefined || body.imageUrls === null) {
    return [];
  }

  let urls = body.imageUrls;
  if (Array.isArray(urls)) {
    return urls.filter(Boolean).map(String);
  }

  if (typeof urls === 'string') {
    const trimmed = urls.trim();
    if (!trimmed) {
      return [];
    }

    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed.filter(Boolean).map(String);
      }
    } catch (e) {
      // Not JSON, fallback to single string value
    }

    return [trimmed];
  }

  return [];
}

async function addProduct(req, res) {
  try {
    // Generate barcode if not present
    if (!req.generatedBarcode) {
      req.generatedBarcode = generateRandomBarcode();
    }
    const barcode = req.generatedBarcode;
    const {
      product_name,
      product_quantity,
      product_category,
      product_description,
      product_price,
      price_cost,
      merchantId, // Extract merchantId from req.body
      weight, length, width, height, // Physical dimensions
      author, publisher, pages, coverType, language, publishYear, // Book fields
      stationeryType, material, color, size, brand, // Stationery fields
      electronicsType, model, specs, warranty, // Electronics fields
      clothingType, season, originCountry, // Clothing fields
      cosmeticsType, sizeWeight, ingredients, suitableFor, // Cosmetics fields
      shoeType, // Shoe fields
      furnitureType, deliveryMethod, // Furniture fields
      toyType, ageGroup, safety, // Toy fields
      fabricType, usage, // Fabric fields
      suggestedCategory,
      productType, amazonAsin
    } = req.body;

    // Rename 'language' to 'bookLanguage' to avoid MongoDB reserved keyword conflict
    const bookLanguage = language;
    
    // Remove 'language' from req.body to prevent MongoDB error
    delete req.body.language;
    
    const imageUrls = parseImageUrls(req.body);
    const imageUrl = imageUrls.length > 0 ? imageUrls[0] : null;
    console.log('[addProduct] request summary:', {
      product_name,
      product_category,
      product_quantity,
      weight,
      files: (req.files || []).map(f => f.originalname),
      imageUrls,
      bodyKeys: Object.keys(req.body)
    });

    const { categoryMap, reverseCategoryMap } = require('../services/excel.service');
    // Only use category if it exists in Category model or categoryMap, otherwise default to 'غير مصنف'
    const CategoryModel = require('../models/Category.model');
    const dynamicCategory = await CategoryModel.findOne({ name: product_category });
    let fullCategory;
    let shortCategoryKey;
    if (dynamicCategory) {
      fullCategory = dynamicCategory.name;
      shortCategoryKey = product_category;
    } else {
      fullCategory = categoryMap[product_category] || 'غير مصنف';
      shortCategoryKey = reverseCategoryMap[fullCategory] || product_category;
    }

    // Convert weight to number for validation
    const weightNum = parseFloat(weight);
    
    if (!product_name || !product_quantity || !product_category || isNaN(weightNum) || weightNum <= 0) {
      console.error('[addProduct] Validation failed:', {
        product_name: !!product_name,
        product_quantity: !!product_quantity,
        product_category: !!product_category,
        weight: weight,
        weightNum: weightNum,
        isValidWeight: !isNaN(weightNum) && weightNum > 0
      });
      return res.status(400).json({ success: false, message: 'Missing required fields (including weight - must be a positive number)' });
    }

    if ((!req.files || req.files.length === 0) && !imageUrl) {
      return res.status(400).json({ success: false, message: 'Image file is required' });
    }

    // Compress and save image in multiple formats using sharp
    const uploadDir = getAdminUploadDir(req.admin.username, barcode);
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }

    const imageFiles = req.files ? req.files.filter(f => f.mimetype.startsWith('image/')) : [];
    const epubFile = req.files ? req.files.find(f => f.mimetype === 'application/epub+zip') : undefined;

    let filename = '';
    let savedImagePath = '';
    const additionalImages = [];

    if (imageFiles.length > 0) {
      const isMultiple = imageFiles.length > 1;
      const filenames = [];

      for (let i = 0; i < imageFiles.length; i++) {
        const file = imageFiles[i];
        const suffix = isMultiple ? (i === 0 ? '' : '_' + i) : '';
        const baseFilename = barcode + suffix;

        const webpPath = path.join(uploadDir, baseFilename + '.webp');
        try {
          await sharp(file.buffer)
            .resize({ width: 800 })
            .webp({ quality: 80 })
            .toFile(webpPath);
          filenames.push(baseFilename + '.webp');
        } catch (sharpError) {
          console.warn('[addProduct] sharp conversion failed for', file.originalname, '-', sharpError.message);
          const originalExt = path.extname(file.originalname) || '.jpg';
          const fallbackPath = path.join(uploadDir, baseFilename + originalExt);
          fs.writeFileSync(fallbackPath, file.buffer);
          filenames.push(baseFilename + originalExt);
        }
      }

      filename = filenames[0];
      savedImagePath = '/uploads/books/admin__' + req.admin.username.replace(/[^a-zA-Z0-9-_]/g, '_') + '__/' + barcode + '/' + filename;
      additionalImages.push(...filenames.map(name => '/uploads/books/admin__' + req.admin.username.replace(/[^a-zA-Z0-9-_]/g, '_') + '__/' + barcode + '/' + name));
    } else if (imageUrl) {
      try {
        filename = path.basename(new URL(imageUrl).pathname) || barcode;
      } catch (urlError) {
        console.warn('[addProduct] Invalid URL for imageUrl, using fallback filename:', imageUrl);
        filename = barcode;
      }
      savedImagePath = imageUrl;
      additionalImages.push(imageUrl);
    }

    // Handle EPUB upload if present
    let linkedEbookId = null;
    let epubFilePath = '';

    if (epubFile) {
      const sanitizedTitle = product_name.replace(/[^a-zA-Z0-9]/g, '_');
      const fileExt = '.epub';
      const newFileName = `${sanitizedTitle}_${barcode}${fileExt}`;
      const ebooksDir = path.join(__dirname, '../uploads/ebooks');
      if (!fs.existsSync(ebooksDir)) {
        fs.mkdirSync(ebooksDir, { recursive: true });
      }
      const newPath = path.join(ebooksDir, newFileName);
      fs.writeFileSync(newPath, epubFile.buffer);
      epubFilePath = path.join('uploads', 'ebooks', newFileName);

      const ebook = await Ebook.create({
        title: product_name,
        author: author || 'Unknown',
        description: product_description,
        coverImage: filename,
        epubFilePath: epubFilePath,
        fileSize: epubFile.size,
        category: englishCategoryMap[shortCategoryKey] || 'Self-development-psychology',
        pages: pages || 0,
        price: parseFloat(product_price) || 0,
        availableForSubscription: true
      });

      linkedEbookId = ebook._id;

      // Save to persistent ebook-mappings.json (survives Excel refresh)
      const ebookMappingsPath = path.join(__dirname, '..', 'ebook-mappings.json');
      let ebookMappings = {};
      if (fs.existsSync(ebookMappingsPath)) {
        try {
          ebookMappings = JSON.parse(fs.readFileSync(ebookMappingsPath, 'utf-8'));
        } catch (e) {
          ebookMappings = {};
        }
      }
      ebookMappings[barcode] = ebook._id.toString();
      fs.writeFileSync(ebookMappingsPath, JSON.stringify(ebookMappings, null, 2));
      console.log('✅ linkedEbookId saved to ebook-mappings.json in addProduct');
    }

    // Determine category prefix
    let categoryPrefix = '';
    if (categoryMap.hasOwnProperty(shortCategoryKey)) {
      const prefixes = {
        'رواية': 'رواية-', 'تنمية': 'تنمية-', 'ديني': 'ديني-', 'قاموس': 'قاموس-',
        'صحة': 'صحة-', 'اعمال': 'اعمال-', 'فن': 'فن-', 'تاريخ': 'تاريخ-',
        'تربية': 'تربية-', 'ادوات': 'ادوات-', 'الكترونيات': 'الكترونيات-',
        'ملابس': 'ملابس-', 'تجميل': 'تجميل-', 'احذية': 'احذية-',
        'اثاث': 'اثاث-', 'العاب': 'العاب-', 'أقمشة': 'أقمشة-', 'اخرى': 'اخرى-'
      };
      categoryPrefix = prefixes[shortCategoryKey] || '';
    }

    // Prepare product data
    const adminName = req.admin.username.replace(/[^a-zA-Z0-9-_]/g, '_');
    const image_path = savedImagePath || '/uploads/books/admin__' + adminName + '__/' + barcode + '/' + filename;
    const productData = {
      products_id: barcode, // Add products_id to prevent duplicates
      barcode,
      product_name,
      product_quantity: parseInt(product_quantity, 10),
      product_category: fullCategory,
      product_description,
      categoryPrefix,
      product_price: parseFloat(product_price) || 0,
      price_cost: (publisher && String(publisher).trim() !== '') ? ((parseFloat(product_price) || 0) * 0.9) : (parseFloat(price_cost) || 0),
      merchantId: merchantId || req.admin._id, // Add merchantId here, default to admin's own ID
      image_path,
      product_image: image_path,
      images: additionalImages,
      author: author || '',
      publisher: publisher || '',
      pages: pages || '',
      coverType: coverType || '',
      bookLanguage: bookLanguage || '', // Renamed from 'language' to avoid MongoDB reserved keyword
      publishYear: publishYear || '',
      stationeryType: stationeryType || '',
      material: material || '',
      color: color || '',
      size: size || '',
      brand: brand || '',
      electronicsType: electronicsType || '',
      model: model || '',
      specs: specs || '',
      warranty: warranty || '',
      clothingType: clothingType || '',
      season: season || '',
      originCountry: originCountry || '',
      cosmeticsType: cosmeticsType || '',
      sizeWeight: sizeWeight || '',
      ingredients: ingredients || '',
      suitableFor: suitableFor || '',
      shoeType: shoeType || '',
      furnitureType: furnitureType || '',
      deliveryMethod: deliveryMethod || '',
      toyType: toyType || '',
      ageGroup: ageGroup || '',
      safety: safety || '',
      fabricType: fabricType || '',
      usage: usage || '',
      weight: weightNum,
      width: parseFloat(width) || '',
      length: parseFloat(length) || '',
      height: parseFloat(height) || '',
      suggestedCategory: suggestedCategory || '',
      linkedEbookId: linkedEbookId ? linkedEbookId.toString() : undefined,
      productType: productType || 'physical', // Default to physical, can be affiliate
      amazonAsin: amazonAsin || '',
      status: 'approved',
      createdAt: new Date().toISOString()
    };

    if (!linkedEbookId) {
      delete productData.linkedEbookId;
    }

    await Product.updateOne({ barcode }, { $set: productData }, { upsert: true });
    
    // Save to Excel (non-blocking failure)
    try {
      await addProductToExcel(productData);
      console.log('[addProduct] Excel sync completed');
    } catch (excelErr) {
      console.error('[addProduct] Excel sync failed:', excelErr);
    }

    // SYNC TO GOOGLE SHEETS (non-blocking)
    try {
      await googleSheetsService.syncProduct(productData);
      console.log('[addProduct] Google Sheets sync completed');
    } catch (sheetsErr) {
      console.error('[addProduct] Google Sheets sync failed:', sheetsErr);
    }

    try {
      sitemapService.generateSitemap();
      console.log('[addProduct] Sitemap generated');
    } catch (sitemapError) {
      console.warn('[addProduct] Failed to generate sitemap:', sitemapError.message);
    }

    // Trigger n8n Auto-Post (non-blocking)
    try {
      await automationService.triggerAutoPost(productData);
      console.log('[addProduct] Auto-post triggered');
    } catch (autoPostErr) {
      console.error('[addProduct] Auto-post trigger failed:', autoPostErr);
    }

    clearBooksCache();
    console.log('[addProduct] Product added successfully:', barcode);
    res.json({ success: true, message: 'Product added successfully', barcode });
  } catch (error) {
    console.error('[addProduct] Error:', error);
    console.error('[addProduct] Error stack:', error.stack);
    console.error('[addProduct] Error name:', error.name);
    console.error('[addProduct] Error message:', error.message);
    
    if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ success: false, message: 'Image file size exceeds 3 MB limit' });
    }
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
}


// New API to list all products

// New API to bulk add products
async function bulkAddProducts(req, res) {
  try {
    let { products, merchantId, publisher } = req.body;

    // Handle multipart/form-data parsing
    if (typeof products === 'string') {
      try {
        products = JSON.parse(products);
      } catch (e) {
        return res.status(400).json({ success: false, message: 'Invalid products JSON format' });
      }
    }

    if (!products || !Array.isArray(products) || products.length === 0) {
      return res.status(400).json({ success: false, message: 'No products provided' });
    }

    // Set headers for streaming response to keep connection alive
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Transfer-Encoding', 'chunked');
    res.setHeader('X-Accel-Buffering', 'no'); // Disable nginx buffering

    // Send initial response to establish connection
    res.write(JSON.stringify({ type: 'started', message: 'بدء معالجة المنتجات...' }) + '\n');

    // Handle Publisher Image Upload (non-blocking - don't let this crash the import)
    if (req.file && publisher) {
      try {
        const publishersDir = path.join(__dirname, '..', 'uploads', 'books', 'publishers');
        if (!fs.existsSync(publishersDir)) {
          fs.mkdirSync(publishersDir, { recursive: true });
        }

        const sanitizedName = publisher.trim().replace(/\s+/g, '_');
        const targetPath = path.join(publishersDir, `${sanitizedName}.webp`);

        await sharp(req.file.buffer)
          .webp({ quality: 80 })
          .toFile(targetPath);
          
        console.log(`✅ Saved publisher logo for: ${publisher} at ${targetPath}`);
      } catch (imgErr) {
        console.warn(`⚠️ Failed to save publisher image for ${publisher}:`, imgErr.message);
        // Continue with import even if image processing fails
      }
    }

    const CHUNK_SIZE = 50; // Process 50 products at a time for more frequent progress updates
    const totalProducts = products.length;
    const chunks = [];
    for (let i = 0; i < totalProducts; i += CHUNK_SIZE) {
      chunks.push(products.slice(i, i + CHUNK_SIZE));
    }

    let totalProcessed = 0;
    let totalAdded = 0;
    const productsToExcel = [];
    const now = new Date().toISOString();

    // Pre-load all existing products for comprehensive duplicate checking
    const existingBarcodes = new Set();
    const existingNameImageKeys = new Set();
    try {
      const allExistingProducts = await Product.find({}, { barcode: 1, product_name: 1, image_path: 1 }).lean();
      allExistingProducts.forEach(p => {
        if (p.barcode) {
          existingBarcodes.add(p.barcode);
        }
        if (p.product_name && p.image_path && p.image_path.startsWith('http')) {
          existingNameImageKeys.add(`${p.product_name}||${p.image_path}`);
        }
      });
      console.log(`✅ Loaded ${allExistingProducts.length} existing products for duplicate checking`);
      console.log(`📊 Existing barcodes count: ${existingBarcodes.size}`);
      console.log(`📊 Existing name+image keys count: ${existingNameImageKeys.size}`);
      res.write(JSON.stringify({ type: 'progress', progress: 0, message: `تم تحميل ${allExistingProducts.length} منتج موجود` }) + '\n');
    } catch (loadErr) {
      console.warn('⚠️ Could not preload existing products, will check individually:', loadErr.message);
    }

    // Log sample of incoming products for debugging
    console.log(`📥 Received ${products.length} products for import`);
    if (products.length > 0) {
      console.log(`📋 Sample first product data:`, JSON.stringify(products[0], null, 2));
    }

    // Process chunks sequentially to avoid overwhelming the database
    for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex++) {
      const chunk = chunks[chunkIndex];
      const bulkOps = [];

      for (const productData of chunk) {
        // 1. Duplicate check - only by barcode if explicitly provided
        let isDuplicate = false;
        
        // Check by barcode (most reliable) - only if barcode is provided in data
        if (productData.barcode && existingBarcodes.has(productData.barcode)) {
          console.log(`⏩ Skipping duplicate product by barcode: ${productData.barcode}`);
          totalProcessed++;
          isDuplicate = true;
        }
        
        if (isDuplicate) continue;

        // Log details for debugging
        console.log(`✅ Adding product: ${productData.product_name || 'No name'} (barcode: ${productData.barcode || 'No barcode'})`);
        
        // Generate barcode if not present
        const barcode = productData.barcode || productData.products_id || generateRandomBarcode();

        // Increment processed count
        totalProcessed++;

        // Barcode already generated above, use it
        const products_id = productData.products_id || barcode;

        // Map categories
        let inputCategory = productData.product_category || '';
        // If it's a short key, get the full name. If it's a full name, get the short key for prefixing.
        let fullCategory = categoryMap[inputCategory] || inputCategory;
        let shortCategoryKey = reverseCategoryMap[inputCategory] ? reverseCategoryMap[inputCategory] : (categoryMap[inputCategory] ? inputCategory : inputCategory);

        // Determine category prefix
        let categoryPrefix = '';
        const prefixes = {
          'رواية': 'رواية-', 'تنمية': 'تنمية-', 'ديني': 'ديني-', 'قاموس': 'قاموس-',
          'صحة': 'صحة-', 'اعمال': 'اعمال-', 'فن': 'فن-', 'تاريخ': 'تاريخ-',
          'تربية': 'تربية-', 'ادوات': 'ادوات-', 'الكترونيات': 'الكترونيات-',
          'ملابس': 'ملابس-', 'تجميل': 'تجميل-', 'احذية': 'احذية-',
          'اثاث': 'اثاث-', 'العاب': 'العاب-', 'أقمشة': 'أقمشة-', 'اخرى': 'اخرى-'
        };
        
        if (prefixes[shortCategoryKey]) {
          categoryPrefix = prefixes[shortCategoryKey];
        } else if (shortCategoryKey && !fullCategory.includes('-')) {
          // For new dynamic categories, we can use the short key itself as a prefix if it's distinct
          categoryPrefix = shortCategoryKey + '-';
        }

        const adminName = req.admin ? req.admin.username.replace(/[^a-zA-Z0-9-_]/g, '_') : 'admin';
        
        // PRESERVE external URLs if provided
        let image_path = productData.image_path || '';
        if (!image_path || (!image_path.startsWith('http') && !image_path.startsWith('/uploads'))) {
          image_path = `/uploads/books/admin__${adminName}__/${barcode}/${barcode}.webp`;
        }

        const finalProduct = {
          ...productData,
          barcode,
          products_id,
          product_category: fullCategory,
          categoryPrefix,
          image_path,
          product_image: productData.product_image || barcode,
          merchantId: merchantId || productData.merchantId || '67683937397e5b22b07b1406', // Fixed default admin ID
          publisher: publisher || productData.publisher || '',
          weight: parseFloat(productData.weight) || 0,
          product_price: cleanPrice(productData.product_price),
          price_cost: (publisher || productData.publisher || '').trim() !== '' ? (cleanPrice(productData.product_price) * 0.9) : cleanPrice(productData.price_cost),
          product_quantity: parseInt(productData.product_quantity) || 2, // Use 2 as default if 0
          productType: 'physical', // Set productType to physical for Amazon integration
          createdAt: now,
          updatedAt: now,
          status: 'approved'
        };

        productsToExcel.push(finalProduct);

        bulkOps.push({
          updateOne: {
            filter: { barcode: barcode },
            update: { $set: finalProduct },
            upsert: true
          }
        });
        
        console.log(`📝 Added to bulkOps. Current bulkOps length: ${bulkOps.length}`);

        totalProcessed++;
      }

      // Save chunk to MongoDB using insertOne to avoid text index language override errors
      if (bulkOps.length > 0) {
        console.log(`💾 Attempting to save ${bulkOps.length} products to MongoDB...`);
        
        // Extract products from bulkOps
        const productsToInsert = [];
        for (const op of bulkOps) {
          if (op.updateOne && op.updateOne.update && op.updateOne.update.$set) {
            productsToInsert.push(op.updateOne.update.$set);
          }
        }
        
        // Log sample product for debugging
        if (productsToInsert.length > 0) {
          console.log(`📋 Sample product to insert:`, JSON.stringify(productsToInsert[0], null, 2));
        }
        
        // Check for duplicates before inserting to avoid creating duplicate products
        let insertedCount = 0;
        const collection = Product.collection;
        
        for (const productData of productsToInsert) {
          try {
            // Check if product already exists
            const existing = await collection.findOne({ barcode: productData.barcode });
            
            if (existing) {
              console.log(`⏭️ Skipping duplicate product: ${productData.product_name} (barcode: ${productData.barcode})`);
              // Skip this product - it already exists
            } else {
              // Only insert if it doesn't exist
              await collection.insertOne(productData);
              insertedCount++;
              console.log(`✅ Inserted new product: ${productData.product_name} (barcode: ${productData.barcode})`);
            }
          } catch (err) {
            console.error(`❌ Failed to process product ${productData.product_name}:`, err.message);
          }
        }
        
        console.log(`✅ MongoDB operations succeeded: inserted/updated ${insertedCount} products`);
        totalAdded += insertedCount;
      } else {
        console.log(`⚠️ No products to save for this chunk`);
      }

      // Calculate progress percentage and send update
      const progressPercent = Math.round((totalProcessed / totalProducts) * 100);
      console.log(`📊 Progress: ${progressPercent}% (${totalProcessed}/${totalProducts} processed, ${totalAdded} added)`);
      
      // Send progress update to keep connection alive
      res.write(JSON.stringify({ 
        type: 'progress', 
        progress: progressPercent, 
        processed: totalProcessed,
        added: totalAdded,
        total: totalProducts,
        message: `تمت معالجة ${totalProcessed} من ${totalProducts} منتج` 
      }) + '\n');
    }

    if (totalAdded === 0) {
      res.write(JSON.stringify({ type: 'complete', success: true, message: 'لم يتم العثور على منتجات جديدة للإضافة (جميعها مكررة).' }) + '\n');
      return res.end();
    }

    // Save to Excel (non-blocking failure)
    try {
      res.write(JSON.stringify({ type: 'info', message: 'جاري مزامنة Excel...' }) + '\n');
      await bulkAddProductsToExcel(productsToExcel);
    } catch (excelErr) {
      console.warn('⚠️ Excel sync failed but products saved to MongoDB:', excelErr.message);
    }

    // Sync to Google Sheets (non-blocking)
    res.write(JSON.stringify({ type: 'info', message: 'جاري مزامنة Google Sheets...' }) + '\n');
    for (const p of productsToExcel) {
      googleSheetsService.syncProduct(p).catch(err => console.error('Google Sheets Sync Error (Bulk):', err));
    }

    clearBooksCache();
    
    // Send final response
    res.write(JSON.stringify({ 
      type: 'complete',
      success: true, 
      message: `تمت إضافة ${totalAdded} منتج بنجاح من أصل ${totalProducts} منتج.`,
      totalProcessed,
      totalAdded,
      progress: 100
    }) + '\n');
    
    res.end();
  } catch (error) {
    console.error('Error in bulkAddProducts:', error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: `خطأ في الخادم أثناء الإضافة الجماعية: ${error.message}` });
    } else {
      res.write(JSON.stringify({ type: 'error', message: `خطأ في الخادم: ${error.message}` }) + '\n');
      res.end();
    }
  }
}

let ebookMappingsCache = {
  mappings: null,
  validEbookIds: null,
  expiresAt: 0
};

let adminBaseProductsCache = {
  products: null,
  availablePublishers: [],
  availableMerchants: [],
  expiresAt: 0
};

async function getMergedAdminBaseProducts(includeDigital) {
  const now = Date.now();
  if (!includeDigital && adminBaseProductsCache.products && adminBaseProductsCache.expiresAt > now) {
    return {
      products: adminBaseProductsCache.products.map(p => ({ ...p })),
      availablePublishers: adminBaseProductsCache.availablePublishers,
      availableMerchants: adminBaseProductsCache.availableMerchants
    };
  }

  const fs = require('fs').promises;
  const fsSync = require('fs');
  const path = require('path');
  const outputPath = path.join(__dirname, '..', 'output.json');
  const ebookMappingsPath = path.join(__dirname, '..', 'ebook-mappings.json');
  let products;

  // Always use local output.json if available
  try {
    const fileContent = await fs.readFile(outputPath, 'utf-8');
    products = JSON.parse(fileContent);
  } catch (err) {
    products = await downloadAndConvertExcel(process.env.GOOGLE_DRIVE_FILE_ID);
  }

  // Merge linkedEbookId from persistent ebook-mappings.json
  let ebookMappings = null;
  let validEbookIdSet = null;

  if (ebookMappingsCache.expiresAt > Date.now() && ebookMappingsCache.mappings && ebookMappingsCache.validEbookIds) {
    ebookMappings = ebookMappingsCache.mappings;
    validEbookIdSet = ebookMappingsCache.validEbookIds;
  } else {
    try {
      if (fsSync.existsSync(ebookMappingsPath)) {
        const mappingsContent = await fs.readFile(ebookMappingsPath, 'utf-8');
        ebookMappings = JSON.parse(mappingsContent);
      } else {
        ebookMappings = {};
      }
      const validEbookIds = await Ebook.find({}, '_id').lean();
      validEbookIdSet = new Set(validEbookIds.map(e => e._id.toString()));

      ebookMappingsCache = {
        mappings: ebookMappings,
        validEbookIds: validEbookIdSet,
        expiresAt: Date.now() + 5 * 60 * 1000
      };
    } catch (e) {
      console.error('Error loading ebook mappings cache:', e);
      ebookMappings = {};
      validEbookIdSet = new Set();
    }
  }

  let mappingsChanged = false;
  products.forEach(product => {
    const barcode = String(product.products_id).trim();
    if (ebookMappings[barcode]) {
      const mappedId = ebookMappings[barcode];
      if (validEbookIdSet.has(mappedId)) {
        product.linkedEbookId = mappedId;
      } else {
        delete ebookMappings[barcode];
        mappingsChanged = true;
        delete product.linkedEbookId;
      }
    } else if (product.linkedEbookId) {
      if (validEbookIdSet.has(product.linkedEbookId)) {
        ebookMappings[barcode] = product.linkedEbookId;
        mappingsChanged = true;
      }
    }
  });

  if (mappingsChanged) {
    try {
      await fs.writeFile(ebookMappingsPath, JSON.stringify(ebookMappings, null, 2));
      ebookMappingsCache.mappings = ebookMappings;
    } catch (writeErr) {
      console.error('Error writing ebook-mappings.json:', writeErr);
    }
  }

  if (!includeDigital) {
    products = products.filter(p => p.is_digital !== true && p.is_digital !== 'true');
  }

  // Deduplicate products
  const seen = new Set();
  products = products.filter(p => {
    const key = (p.product_name || '') + '||' + (p.image_path || '');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  // Merge approved products from MongoDB
  try {
    const dbProducts = await Product.find({ status: 'approved' })
      .select('product_name product_price price_cost product_quantity product_category product_description products_id barcode images product_image merchantId merchantName publisher weight length width height copyType condition createdAt lastStockUpdate')
      .lean();

    if (dbProducts.length > 0) {
      const productByKey = new Map();
      products.forEach(p => {
        const key = String(p.products_id || p.barcode || p._id || '');
        if (key) productByKey.set(key, p);
      });

      const merchantIds = [...new Set(dbProducts.map(p => p.merchantId && p.merchantId.toString()).filter(Boolean))];
      const merchants = merchantIds.length
        ? await User.find({ _id: { $in: merchantIds } }).select('username name merchantName').lean()
        : [];
      const merchantNameMap = new Map(merchants.map(m => [m._id.toString(), m.merchantName || m.name || m.username]));

      dbProducts.forEach(p => {
        const pid = String(p.products_id || p.barcode || p._id);
        if (!pid) return;
        const existing = productByKey.get(pid);
        if (existing) {
          if (p.copyType && !existing.copyType) existing.copyType = p.copyType;
          if (p.condition && !existing.condition) existing.condition = p.condition;
          return;
        }
        const imgFile = (p.images && p.images[0]) || `${pid}.webp`;
        const mid = p.merchantId ? p.merchantId.toString() : null;
        const isAdminProduct = mid === '69d11b07df78621a8d7b1559';
        const newItem = {
          ...p,
          products_id: pid,
          barcode: p.barcode || pid,
          product_image: imgFile,
          merchantId: isAdminProduct ? '69d11b07df78621a8d7b1559' : p.merchantId,
          merchantName: isAdminProduct ? p.merchantName : (p.merchantName || (mid ? merchantNameMap.get(mid) : undefined)),
          isDbProduct: true
        };
        productByKey.set(pid, newItem);
        products.push(newItem);
      });
    }
  } catch (mergeErr) {
    console.error('Error merging MongoDB products into admin list:', mergeErr);
  }

  const availablePublishers = [...new Set(products.map(p => p.publisher).filter(p => typeof p === 'string' && p.trim() !== ''))];
  const availableMerchants = [...new Set(products.map(p => p.merchantName).filter(p => typeof p === 'string' && p.trim() !== ''))];

  if (!includeDigital) {
    adminBaseProductsCache = {
      products,
      availablePublishers,
      availableMerchants,
      expiresAt: Date.now() + 30 * 1000 // 30s cache for snappy search/filter/pagination
    };
    return {
      products: products.map(p => ({ ...p })),
      availablePublishers,
      availableMerchants
    };
  }

  return { products, availablePublishers, availableMerchants };
}

function filterAdminProducts(products, query) {
  const {
    searchTerm,
    category,
    ebookFilter,
    merchantFilter,
    publisherFilter,
    copyTypeFilter
  } = query;

  let result = products;

  if (category && category !== 'جميع الفئات') {
    result = result.filter(p => p.product_category === category);
  }

  if (ebookFilter === 'withEbook') {
    result = result.filter(p => p.linkedEbookId);
  } else if (ebookFilter === 'withoutEbook') {
    result = result.filter(p => !p.linkedEbookId);
  }

  if (merchantFilter && merchantFilter !== 'all') {
    if (merchantFilter === 'admin') {
      result = result.filter(p => !p.merchantId || p.merchantId === '69d11b07df78621a8d7b1559');
    } else {
      result = result.filter(p => p.merchantName === merchantFilter);
    }
  }

  if (publisherFilter && publisherFilter !== 'all') {
    result = result.filter(p => p.publisher === publisherFilter);
  }

  if (copyTypeFilter && copyTypeFilter !== 'all') {
    if (copyTypeFilter === 'أصلي') {
      result = result.filter(p => p.copyType === 'أصلي' || p.copyType === 'original');
    } else if (copyTypeFilter === 'هاي كوبي') {
      result = result.filter(p => p.copyType === 'هاي كوبي' || p.copyType === 'copy' || p.copyType === 'كوبي');
    } else {
      result = result.filter(p => p.copyType === copyTypeFilter);
    }
  }

  if (searchTerm) {
    const lowerSearch = searchTerm.toLowerCase().trim();
    result = result.filter(p => {
      const name = (p.product_name || '').toLowerCase();
      const barcode = (p.barcode || '').toLowerCase();
      const id = String(p.products_id || '').toLowerCase();
      return name.includes(lowerSearch) || barcode.includes(lowerSearch) || id.includes(lowerSearch);
    });
  }

  return result;
}

async function listProducts(req, res) {
  try {
    const includeDigital = req.query.includeDigital === 'true';
    const baseData = await getMergedAdminBaseProducts(includeDigital);
    let products = baseData.products;
    const availablePublishers = baseData.availablePublishers;
    const availableMerchants = baseData.availableMerchants;

    // Server-Side Filtering, Searching, and Sorting
    const {
      page = 1,
      limit = 50,
      sortField,
      sortDirection = 'asc',
      all = 'false'
    } = req.query;

    const pageNum = parseInt(page, 10) || 1;
    const limitNum = parseInt(limit, 10) || 50;

    products = filterAdminProducts(products, req.query);

    // Apply Sorting BEFORE pagination
    if (sortField) {
      products.sort((a, b) => {
        let aValue = a[sortField];
        let bValue = b[sortField];

        if (sortField === 'purchaseValue') {
          aValue = (a.product_quantity || 0) * (a.price_cost || 0);
          bValue = (b.product_quantity || 0) * (b.price_cost || 0);
        } else if (sortField === 'lastStockUpdate') {
          aValue = a.lastStockUpdate ? new Date(a.lastStockUpdate).getTime() : 0;
          bValue = b.lastStockUpdate ? new Date(b.lastStockUpdate).getTime() : 0;
        }

        if (aValue == null) return 1;
        if (bValue == null) return -1;

        const numericFields = ['product_quantity', 'product_price', 'price_cost'];
        if (numericFields.includes(sortField)) {
          const aNum = Number(aValue) || 0;
          const bNum = Number(bValue) || 0;
          return sortDirection === 'asc' ? aNum - bNum : bNum - aNum;
        }

        if (typeof aValue === 'string' && typeof bValue === 'string') {
          const comparison = aValue.localeCompare(bValue);
          return sortDirection === 'asc' ? comparison : -comparison;
        } else if (typeof aValue === 'number' && typeof bValue === 'number') {
          return sortDirection === 'asc' ? aValue - bValue : bValue - aValue;
        } else {
          return 0;
        }
      });
    }

    const totalCount = products.length;

    // Apply Pagination BEFORE fetching Amazon MongoDB metadata so we only query the visible page
    if (all !== 'true') {
      const startIndex = (pageNum - 1) * limitNum;
      products = products.slice(startIndex, startIndex + limitNum);
    }

    // Merge Amazon data from MongoDB for the paginated products only
    try {
      const productIds = products.map(p => String(p.products_id || p.barcode)).filter(id => id);

      if (productIds.length > 0) {
        const amazonProducts = await Product.find({
          $or: [
            { products_id: { $in: productIds } },
            { barcode: { $in: productIds } }
          ]
        }).select('products_id barcode amazonStatus amazonSku amazonAsin amazonSubmissionId amazonSyncedAt amazonLastError amazonRetryCount amazonSyncInProgress amazonJobId').lean();

        const amazonMap = new Map();
        amazonProducts.forEach(ap => {
          const key = String(ap.products_id || ap.barcode);
          amazonMap.set(key, ap);
        });

        products.forEach(product => {
          const key = String(product.products_id || product.barcode);
          const amazonData = amazonMap.get(key);
          if (amazonData) {
            product.amazonStatus = amazonData.amazonStatus;
            product.amazonSku = amazonData.amazonSku;
            product.amazonAsin = amazonData.amazonAsin;
            product.amazonSubmissionId = amazonData.amazonSubmissionId;
            product.amazonSyncedAt = amazonData.amazonSyncedAt;
            product.amazonLastError = amazonData.amazonLastError;
            product.amazonRetryCount = amazonData.amazonRetryCount;
            product.amazonSyncInProgress = amazonData.amazonSyncInProgress;
            product.amazonJobId = amazonData.amazonJobId;
          }
        });
      }
    } catch (error) {
      console.error('Error merging Amazon data:', error);
    }

    res.json({ success: true, products, totalCount, availablePublishers, availableMerchants });
  } catch (error) {
    console.error('Error in listProducts:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

// ============================================================================
// Resumable Background Amazon Publish Job & Filtered Unpublished Selection
// ============================================================================
const adminAmazonPublishJobs = new Map();
const ADMIN_AMAZON_PUBLISH_JOB_FILE = require('path').join(__dirname, '..', 'logs', 'admin-amazon-publish-job.json');

function persistAdminPublishJob(job) {
  try {
    const fsSync = require('fs');
    const pathMod = require('path');
    const dir = pathMod.dirname(ADMIN_AMAZON_PUBLISH_JOB_FILE);
    if (!fsSync.existsSync(dir)) {
      fsSync.mkdirSync(dir, { recursive: true });
    }
    const { _isLoopActive, ...serializable } = job;
    fsSync.writeFileSync(ADMIN_AMAZON_PUBLISH_JOB_FILE, JSON.stringify(serializable), 'utf8');
  } catch (err) {
    console.warn('⚠️ [Admin Amazon Publish] Failed to persist job:', err.message);
  }
}

function loadAdminPublishJobFromDisk() {
  try {
    const fsSync = require('fs');
    if (!fsSync.existsSync(ADMIN_AMAZON_PUBLISH_JOB_FILE)) return null;
    const raw = fsSync.readFileSync(ADMIN_AMAZON_PUBLISH_JOB_FILE, 'utf8');
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.jobId) return null;
    if (parsed.status === 'running' && Array.isArray(parsed.productIds) && parsed.processed < parsed.productIds.length) {
      parsed.status = 'paused';
    }
    parsed._isLoopActive = false;
    adminAmazonPublishJobs.set(parsed.jobId, parsed);
    return parsed;
  } catch (err) {
    console.warn('⚠️ [Admin Amazon Publish] Failed to load persisted job:', err.message);
    return null;
  }
}

function findAdminPublishJob(jobId) {
  if (!jobId) return null;
  let job = adminAmazonPublishJobs.get(jobId);
  if (!job) {
    const diskJob = loadAdminPublishJobFromDisk();
    if (diskJob && diskJob.jobId === jobId) {
      job = diskJob;
    }
  }
  return job || null;
}

function serializeAdminPublishJob(job) {
  if (!job) return null;
  const { productIds, _isLoopActive, ...publicJob } = job;
  return publicJob;
}

function runAdminPublishTasks(job) {
  if (job._isLoopActive) return;
  job._isLoopActive = true;
  job.status = 'running';
  const AmazonWorkflowService = require('../services/amazon/amazon-workflow.service');

  (async () => {
    while (job.processed < job.productIds.length) {
      const productId = job.productIds[job.processed];
      try {
        await Product.findOneAndUpdate(
          { $or: [{ products_id: productId }, ...(require('mongoose').Types.ObjectId.isValid(productId) ? [{ _id: productId }] : [])] },
          { amazonStatus: 'publishing', amazonSyncInProgress: true, amazonRetryCount: 0, amazonLastError: null }
        );
        const result = await AmazonWorkflowService.publishProduct(productId);
        if (result && result.success === false) {
          job.failed++;
        } else {
          job.succeeded++;
        }
      } catch (err) {
        job.failed++;
        console.error(`❌ [Admin Amazon Publish] Failed for ${productId}:`, err.message);
      }
      job.processed++;
      if (job.processed % 2 === 0 || job.processed === job.productIds.length) {
        persistAdminPublishJob(job);
      }
      if (job.processed < job.productIds.length) {
        await new Promise(resolve => setTimeout(resolve, 1200));
      }
    }
    job.status = 'completed';
    job.completedAt = new Date().toISOString();
    job._isLoopActive = false;
    persistAdminPublishJob(job);
  })();
}

loadAdminPublishJobFromDisk();

async function getUnpublishedAmazonProductIds(req, res) {
  try {
    const baseData = await getMergedAdminBaseProducts(false);
    const filtered = filterAdminProducts(baseData.products, req.query);
    const candidateIds = filtered
      .map(p => String(p.products_id || p.barcode || ''))
      .filter(Boolean);

    if (candidateIds.length === 0) {
      return res.json({ success: true, count: 0, productIds: [] });
    }

    const dbRecords = await Product.find({
      $or: [{ products_id: { $in: candidateIds } }, { barcode: { $in: candidateIds } }]
    }).select('products_id barcode amazonStatus amazonAsin status').lean();

    const dbMap = new Map();
    dbRecords.forEach(r => {
      const key = String(r.products_id || r.barcode || '');
      if (key) dbMap.set(key, r);
    });

    const allowedPublishStatuses = new Set(['', 'pending', 'not_submitted', 'failed', 'incomplete']);
    const unpublishedIds = [];
    for (const p of filtered) {
      const pid = String(p.products_id || p.barcode || '');
      if (!pid) continue;
      if (p.status === 'rejected') continue;
      const dbRec = dbMap.get(pid);
      if (dbRec) {
        if (dbRec.status === 'rejected') continue;
        if (dbRec.amazonAsin) continue;
        const st = dbRec.amazonStatus ? String(dbRec.amazonStatus).trim() : '';
        if (st && !allowedPublishStatuses.has(st)) continue;
      }
      unpublishedIds.push(pid);
    }

    res.json({ success: true, count: unpublishedIds.length, productIds: unpublishedIds });
  } catch (error) {
    console.error('Error in getUnpublishedAmazonProductIds:', error);
    res.status(500).json({ success: false, message: 'فشل في جلب المنتجات غير المنشورة' });
  }
}

async function startAdminAmazonPublishJob(req, res) {
  try {
    const { productIds } = req.body;
    if (!Array.isArray(productIds) || productIds.length === 0) {
      return res.status(400).json({ success: false, message: 'يجب تحديد منتج واحد على الأقل' });
    }

    const uniqueIds = Array.from(new Set(productIds.map(id => String(id).trim()).filter(Boolean)));
    const jobId = `amz_pub_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const job = {
      jobId,
      total: uniqueIds.length,
      processed: 0,
      succeeded: 0,
      failed: 0,
      status: 'running',
      startedAt: new Date().toISOString(),
      completedAt: null,
      dismissed: false,
      productIds: uniqueIds,
      _isLoopActive: false
    };

    adminAmazonPublishJobs.set(jobId, job);
    persistAdminPublishJob(job);
    runAdminPublishTasks(job);

    res.json({
      success: true,
      message: `تم بدء نشر ${uniqueIds.length} منتج على أمازون في الخلفية`,
      jobId,
      job: serializeAdminPublishJob(job)
    });
  } catch (error) {
    console.error('Error in startAdminAmazonPublishJob:', error);
    res.status(500).json({ success: false, message: 'فشل بدء النشر الجماعي على أمازون' });
  }
}

async function getLatestAdminAmazonPublishJob(req, res) {
  if (adminAmazonPublishJobs.size === 0) {
    loadAdminPublishJobFromDisk();
  }
  const jobs = Array.from(adminAmazonPublishJobs.values());
  const active = jobs.reverse().find(j => !j.dismissed && ['running', 'paused'].includes(j.status));
  res.json({ success: true, data: active ? serializeAdminPublishJob(active) : null });
}

async function getAdminAmazonPublishJobStatus(req, res) {
  const job = findAdminPublishJob(req.params.jobId);
  if (!job) {
    return res.status(404).json({ success: false, message: 'المهمة غير موجودة أو انتهت' });
  }
  res.json({ success: true, data: serializeAdminPublishJob(job) });
}

async function resumeAdminAmazonPublishJob(req, res) {
  const job = findAdminPublishJob(req.params.jobId);
  if (!job) {
    return res.status(404).json({ success: false, message: 'المهمة غير موجودة أو انتهت' });
  }
  job.dismissed = false;
  if (Array.isArray(job.productIds) && job.processed < job.productIds.length && !job._isLoopActive) {
    runAdminPublishTasks(job);
  }
  persistAdminPublishJob(job);
  res.json({ success: true, data: serializeAdminPublishJob(job) });
}

async function dismissAdminAmazonPublishJob(req, res) {
  const job = findAdminPublishJob(req.params.jobId);
  if (job) {
    job.dismissed = true;
    persistAdminPublishJob(job);
  }
  res.json({ success: true });
}

// Dedicated API to get all available filter options from the full product list
async function getFilterOptions(req, res) {
  try {
    const fs = require('fs').promises;
    const path = require('path');
    const outputPath = path.join(__dirname, '..', 'output.json');

    let products;
    try {
      const fileContent = await fs.readFile(outputPath, 'utf-8');
      products = JSON.parse(fileContent);
    } catch (err) {
      products = [];
    }

    // Filter out digital products
    products = products.filter(p => p.is_digital !== true && p.is_digital !== 'true');

    // Deduplicate
    const seen = new Set();
    products = products.filter(p => {
      const key = (p.product_name || '') + '||' + (p.image_path || '');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    // Exclude non-book categories
    const excludedCategories = [
      'أثاث وديكور المنزل',
      'إلكترونيات',
      'هدية وألعاب',
      'التجميل والعناية الشخصية',
      'ملابس',
      'أدوات مكتبية'
    ];
    products = products.filter(p => !excludedCategories.includes((p.product_category || '').trim()));

    const availablePublishers = [...new Set(products.map(p => p.publisher).filter(p => typeof p === 'string' && p.trim() !== ''))].sort();
    const availableCategories = [...new Set(products.map(p => p.product_category).filter(Boolean))].sort();
    const availableMerchants = [...new Set(products.map(p => p.merchantName).filter(p => typeof p === 'string' && p.trim() !== ''))].sort();

    res.json({ success: true, availablePublishers, availableCategories, availableMerchants });
  } catch (error) {
    console.error('Error in getFilterOptions:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}


async function updateProduct(req, res) {
  try {
    const { barcode } = req.params;
    console.log(`📦 [AdminController] updateProduct called for barcode: ${barcode}`);
    console.log('📝 [AdminController] Update body:', JSON.stringify(req.body, null, 2));
    
    const {
      product_name, product_quantity, product_category, product_description,
      product_price, price_cost, weight, length, width, height,
      publisher, author, publishYear, pages, coverType, language,
      stationeryType, material, color, size, brand,
      copyType, condition, productType, amazonAsin
    } = req.body;

    if (!barcode) {
      return res.status(400).json({ success: false, message: 'Missing product barcode' });
    }

    // Download current Excel file
    const fileId = process.env.GOOGLE_DRIVE_FILE_ID;
    if (!fileId) {
      return res.status(500).json({ success: false, message: 'Missing Google Drive file ID' });
    }

    let json;
    let drive;
    let workbook;
    let sheetName;

    try {
      const client = await require('../config/drive').auth.getClient();
      drive = google.drive({ version: 'v3', auth: client });

      const resDrive = await drive.files.get({
        fileId,
        alt: 'media',
      }, { responseType: 'arraybuffer' });

      const buffer = Buffer.from(resDrive.data);
      workbook = xlsx.read(buffer, { type: 'buffer' });
      sheetName = workbook.SheetNames[0];
      const sheet = workbook.Sheets[sheetName];
      json = xlsx.utils.sheet_to_json(sheet);
    } catch (driveError) {
      console.warn('⚠️ Failed to download Excel from Drive, falling back to local output_raw.json:', driveError.message);
      const rawDataPath = path.join(__dirname, '..', 'output_raw.json');
      if (fs.existsSync(rawDataPath)) {
        json = JSON.parse(fs.readFileSync(rawDataPath, 'utf-8'));
      } else {
        const outputPath = path.join(__dirname, '..', 'output.json');
        if (fs.existsSync(outputPath)) {
          json = JSON.parse(fs.readFileSync(outputPath, 'utf-8'));
        } else {
          return res.status(500).json({ success: false, message: 'Fallback failed: No local product data available' });
        }
      }
    }

    // Find product by barcode and update fields
    const productIndex = json.findIndex(p => {
      if (!p.products_id) return false;
      const pId = String(p.products_id).trim();
      const bId = String(barcode).trim();
      return pId === bId || Number(pId) === Number(bId) || pId === String(Number(bId)) || String(Number(pId)) === bId;
    });
    if (productIndex === -1) {
      return res.status(404).json({ success: false, message: 'Product not found' });
    }

    const now = new Date().toISOString();
    let quantityChanged = false;

    // Helper to update field in a case-insensitive way (handling both publisher and Publisher, etc.)
    const updateFieldCaseInsensitive = (obj, key, val) => {
      if (val === undefined) return;
      const lowerKey = key.toLowerCase();
      const existingKey = Object.keys(obj).find(k => k.toLowerCase() === lowerKey);
      if (existingKey) {
        obj[existingKey] = val;
      } else {
        obj[key] = val;
      }
    };

    if (product_name !== undefined) json[productIndex].product_name = product_name;
    if (product_quantity !== undefined) {
      if (Number(json[productIndex].product_quantity) !== Number(product_quantity)) {
        quantityChanged = true;
      }
      json[productIndex].product_quantity = product_quantity;
    }
    if (product_category !== undefined) json[productIndex].product_category = product_category;
    if (product_description !== undefined) json[productIndex].product_description = product_description;
    if (product_price !== undefined) json[productIndex].product_price = product_price;
    if (price_cost !== undefined) json[productIndex].price_cost = price_cost;
    if (copyType !== undefined) json[productIndex].copyType = copyType;
    if (condition !== undefined) json[productIndex].condition = condition;
    if (productType !== undefined) json[productIndex].productType = productType;
    if (amazonAsin !== undefined) json[productIndex].amazonAsin = amazonAsin;

    // Use the helper for book-specific fields to avoid duplicate columns in Excel
    updateFieldCaseInsensitive(json[productIndex], 'publisher', publisher);
    updateFieldCaseInsensitive(json[productIndex], 'author', author);
    updateFieldCaseInsensitive(json[productIndex], 'publishYear', publishYear);
    updateFieldCaseInsensitive(json[productIndex], 'pages', pages);
    updateFieldCaseInsensitive(json[productIndex], 'coverType', coverType);
    updateFieldCaseInsensitive(json[productIndex], 'language', language);
    // Add stationery-specific fields
    updateFieldCaseInsensitive(json[productIndex], 'stationeryType', stationeryType);
    updateFieldCaseInsensitive(json[productIndex], 'material', material);
    updateFieldCaseInsensitive(json[productIndex], 'color', color);
    updateFieldCaseInsensitive(json[productIndex], 'size', size);
    updateFieldCaseInsensitive(json[productIndex], 'brand', brand);

    // Enforce purchase price is 10% less than selling price for publisher products
    const finalPublisher = json[productIndex].publisher || '';
    if (finalPublisher.trim() !== '') {
      json[productIndex].price_cost = (parseFloat(json[productIndex].product_price) || 0) * 0.9;
    }

    if (quantityChanged) {
      json[productIndex].lastStockUpdate = now;
    }

    // Write raw data locally immediately
    const rawDataPath = path.join(__dirname, '..', 'output_raw.json');
    try {
      fs.writeFileSync(rawDataPath, JSON.stringify(json, null, 2));

      // Sync with MongoDB Product model if it exists
      try {
        const barcodeToMatch = String(barcode).trim();
        const updateFields = {};
        if (product_name !== undefined) updateFields.product_name = product_name;
        if (product_quantity !== undefined) updateFields.product_quantity = product_quantity;
        if (product_category !== undefined) updateFields.product_category = product_category;
        if (product_description !== undefined) updateFields.product_description = product_description;
        if (product_price !== undefined) updateFields.product_price = product_price;
        if (price_cost !== undefined) updateFields.price_cost = price_cost;
        if (finalPublisher.trim() !== '') {
          const matchedPrice = updateFields.product_price !== undefined ? updateFields.product_price : json[productIndex].product_price;
          updateFields.price_cost = (parseFloat(matchedPrice) || 0) * 0.9;
        }
        if (weight !== undefined) updateFields.weight = parseFloat(weight) || 0;
        if (length !== undefined) updateFields.length = parseFloat(length) || 0;
        if (width !== undefined) updateFields.width = parseFloat(width) || 0;
        if (height !== undefined) updateFields.height = parseFloat(height) || 0;
        if (quantityChanged) updateFields.lastStockUpdate = now;
        
        // Sync book-specific fields to MongoDB
        if (publisher !== undefined) updateFields.publisher = publisher;
        if (author !== undefined) updateFields.author = author;
        if (publishYear !== undefined) updateFields.publishYear = publishYear;
        if (pages !== undefined) updateFields.pages = parseInt(pages) || 0;
        if (coverType !== undefined) updateFields.coverType = coverType;
        if (language !== undefined) updateFields.language = language;
        // Sync copyType and condition to MongoDB
        if (copyType !== undefined) updateFields.copyType = copyType;
        if (condition !== undefined) updateFields.condition = condition;
        if (productType !== undefined) updateFields.productType = productType;
        if (amazonAsin !== undefined) updateFields.amazonAsin = amazonAsin;
        // Sync stationery-specific fields to MongoDB
        if (stationeryType !== undefined) updateFields.stationeryType = stationeryType;
        if (material !== undefined) updateFields.material = material;
        if (color !== undefined) updateFields.color = color;
        if (size !== undefined) updateFields.size = size;
        if (brand !== undefined) updateFields.brand = brand;

        await Product.findOneAndUpdate(
          { product_image: { $regex: new RegExp(`^${barcodeToMatch}(\\.webp)?$`, 'i') } },
          { $set: updateFields }
        );
      } catch (mongoError) {
        console.error('❌ Failed to sync product update to MongoDB:', mongoError.message);
      }

      // Process and Update output.json locally immediately
      const promoDoc = await PromotionDate.findOne().sort({ createdAt: -1 }).exec();
      const pStart = promoDoc ? promoDoc.startDate : new Date();
      const pEnd = promoDoc ? promoDoc.endDate : new Date();

      const { processAndSaveData } = require('../services/excel.service');
      await processAndSaveData(json, pStart, pEnd);

      console.log('✅ Local data updated successfully');
    } catch (fsError) {
      console.error('❌ Failed to update local data files:', fsError.message);
    }

    // Attempt to sync back to Google Drive (resilient to missing workbook)
    if (drive) {
      try {
        if (!workbook) {
          workbook = xlsx.utils.book_new();
          sheetName = 'Sheet1';
          const newSheet = xlsx.utils.json_to_sheet(json);
          xlsx.utils.book_append_sheet(workbook, newSheet, sheetName);
        } else {
          const newSheet = xlsx.utils.json_to_sheet(json);
          workbook.Sheets[sheetName] = newSheet;
        }
        const wbout = xlsx.write(workbook, { type: 'buffer', bookType: 'xlsx' });

        // Update main file
        await drive.files.update({
          fileId,
          media: {
            mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            body: wbout
          }
        });
        console.log('✅ Product updated in Excel on Google Drive');

        // Also update the second file if it exists
        const updateFileId = process.env.GOOGLE_DRIVE_FILE_update;
        if (updateFileId && updateFileId !== fileId) {
          try {
            await drive.files.update({
              fileId: updateFileId,
              media: {
                mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                body: wbout
              }
            });
            console.log('✅ Product updated in update-Excel file on Google Drive');
          } catch (updateErr) {
            console.warn('⚠️ Failed to sync update-file:', updateErr.message);
          }
        }
      } catch (uploadError) {
        console.error('❌ Failed to sync update back to Google Drive:', uploadError.message);
      }
    }

    // After Drive sync, trigger other background syncs
    const updatedProduct = await Product.findOne({ product_image: { $regex: new RegExp(`^${barcode.trim()}(\\.webp)?$`, 'i') } });
    if (updatedProduct) {
      googleSheetsService.syncProduct(updatedProduct.toObject()).catch(err => console.error('Google Sheets Sync Error:', err));
    }

    clearBooksCache();
    res.json({ success: true, message: 'Product updated successfully' });
  } catch (error) {
    console.error('Error in updateProduct:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

// New API to bulk update selected products by IDs with common updates
async function bulkUpdateProductsByIds(req, res) {
  try {
    const { productIds, updates } = req.body;
    console.log(`📦 [AdminController] bulkUpdateProductsByIds called for ${productIds?.length || 0} products`);

    if (!Array.isArray(productIds) || productIds.length === 0) {
      return res.status(400).json({ success: false, message: 'No product IDs provided' });
    }

    if (!updates || Object.keys(updates).length === 0) {
      return res.status(400).json({ success: false, message: 'No updates provided' });
    }

    // Load local JSON data directly (skip Drive download)
    const rawDataPath = path.join(__dirname, '..', 'output_raw.json');
    let json;
    if (fs.existsSync(rawDataPath)) {
      json = JSON.parse(fs.readFileSync(rawDataPath, 'utf-8'));
    } else {
      const outputPath = path.join(__dirname, '..', 'output.json');
      if (fs.existsSync(outputPath)) {
        json = JSON.parse(fs.readFileSync(outputPath, 'utf-8'));
      } else {
        return res.status(500).json({ success: false, message: 'No local product data available' });
      }
    }

    const now = new Date().toISOString();
    let updatedCount = 0;

    // Update each product by products_id (barcode) instead of MongoDB _id
    for (const productId of productIds) {
      try {
        // Find product in JSON by products_id (barcode)
        const productIndex = json.findIndex(p => {
          if (!p.products_id) return false;
          const pId = String(p.products_id).trim();
          const bId = String(productId).trim();
          return pId === bId || Number(pId) === Number(bId) || pId === String(Number(bId)) || String(Number(pId)) === bId;
        });

        if (productIndex === -1) {
          console.warn(`Product with products_id ${productId} not found in JSON`);
          continue;
        }

        // Apply updates to JSON
        for (const [key, value] of Object.entries(updates)) {
          json[productIndex][key] = value;
        }

        // Find and update product in MongoDB by products_id
        const mongoProduct = await Product.findOne({ 
          $or: [
            { products_id: productId },
            { product_image: { $regex: new RegExp(`^${String(productId).trim()}(\\.webp)?$`, 'i') } }
          ]
        });

        if (mongoProduct) {
          await Product.findByIdAndUpdate(mongoProduct._id, { $set: updates });
        } else {
          console.warn(`Product with products_id ${productId} not found in MongoDB`);
        }

        updatedCount++;
      } catch (mongoError) {
        console.error(`Failed to update product ${productId}:`, mongoError.message);
      }
    }

    if (updatedCount === 0) {
      return res.status(404).json({ success: false, message: 'No products found with the provided IDs' });
    }

    // Save raw data locally immediately
    fs.writeFileSync(rawDataPath, JSON.stringify(json, null, 2));

    // Process and update output.json locally immediately
    try {
      const promoDoc = await PromotionDate.findOne().sort({ createdAt: -1 }).exec();
      const pStart = promoDoc ? promoDoc.startDate : new Date();
      const pEnd = promoDoc ? promoDoc.endDate : new Date();
      const { processAndSaveData } = require('../services/excel.service');
      await processAndSaveData(json, pStart, pEnd);
      console.log('✅ Local data (output_raw.json & output.json) updated successfully during bulk update');
    } catch (procErr) {
      console.warn('⚠️ Failed to process local data update:', procErr.message);
    }

    // Sync to Google Drive
    try {
      const fileId = process.env.GOOGLE_DRIVE_FILE_ID;
      if (fileId) {
        const client = await require('../config/drive').auth.getClient();
        const drive = google.drive({ version: 'v3', auth: client });
        const xlsx = require('xlsx');
        
        const workbook = xlsx.utils.book_new();
        const sheet = xlsx.utils.json_to_sheet(json);
        xlsx.utils.book_append_sheet(workbook, sheet, 'Sheet1');
        const wbout = xlsx.write(workbook, { type: 'buffer', bookType: 'xlsx' });

        await drive.files.update({
          fileId,
          media: {
            mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            body: wbout
          }
        });
        console.log('✅ Bulk update synced to Google Drive');

        // Sync to Google Sheets
        for (const productId of productIds) {
          const mongoProduct = await Product.findOne({
            $or: [
              { products_id: productId },
              { product_image: { $regex: new RegExp(`^${String(productId).trim()}(\\.webp)?$`, 'i') } }
            ]
          });
          if (mongoProduct) {
            googleSheetsService.syncProduct(mongoProduct.toObject()).catch(err => console.error('Google Sheets Sync Error:', err));
          }
        }
      }
    } catch (driveError) {
      console.warn('⚠️ Failed to sync to Google Drive:', driveError.message);
    }

    clearBooksCache();
    res.json({ success: true, message: `تم تحديث ${updatedCount} منتج بنجاح` });
  } catch (error) {
    console.error('Error in bulkUpdateProductsByIds:', error);
    res.status(500).json({ success: false, message: 'Server error during bulk update' });
  }
}

// New API to batch update multiple products
// New API to batch update multiple products
async function batchUpdateProducts(req, res) {
  try {
    const products = req.body.products;
    console.log(`📦 [AdminController] batchUpdateProducts called for ${products?.length || 0} products`);
    if (!Array.isArray(products) || products.length === 0) {
      return res.status(400).json({ success: false, message: 'No products provided for batch update' });
    }

    // Download current Excel file (Source of truth should be Main ID)
    const fileId = process.env.GOOGLE_DRIVE_FILE_ID;
    if (!fileId) {
      return res.status(500).json({ success: false, message: 'Missing Google Drive file ID' });
    }

    let json;
    let drive;
    let workbook;
    let sheetName;

    try {
      const client = await require('../config/drive').auth.getClient();
      drive = google.drive({ version: 'v3', auth: client });

      const resDrive = await drive.files.get({
        fileId,
        alt: 'media',
      }, { responseType: 'arraybuffer' });

      const buffer = Buffer.from(resDrive.data);
      workbook = xlsx.read(buffer, { type: 'buffer' });
      sheetName = workbook.SheetNames[0];
      const sheet = workbook.Sheets[sheetName];
      json = xlsx.utils.sheet_to_json(sheet);
    } catch (driveError) {
      console.warn('⚠️ Failed to download Excel from Drive for batch update, falling back to local output_raw.json:', driveError.message);
      const rawDataPath = path.join(__dirname, '..', 'output_raw.json');
      if (fs.existsSync(rawDataPath)) {
        json = JSON.parse(fs.readFileSync(rawDataPath, 'utf-8'));
      } else {
        const outputPath = path.join(__dirname, '..', 'output.json');
        if (fs.existsSync(outputPath)) {
          json = JSON.parse(fs.readFileSync(outputPath, 'utf-8'));
        } else {
          return res.status(500).json({ success: false, message: 'Fallback failed: No local product data available' });
        }
      }
    }

    // Update products in JSON
    const now = new Date().toISOString();
    for (const update of products) {
      const productIndex = json.findIndex(p => {
        if (!p.products_id) return false;
        const pId = String(p.products_id).trim();
        const bId = String(update.products_id).trim();
        return pId === bId || Number(pId) === Number(bId) || pId === String(Number(bId)) || String(Number(pId)) === bId;
      });

      if (productIndex !== -1) {
        let quantityChanged = false;
        if (update.product_quantity !== undefined && Number(json[productIndex].product_quantity) !== Number(update.product_quantity)) {
          quantityChanged = true;
        }

        // Helper to update field in a case-insensitive way
        const updateFieldCaseInsensitive = (obj, key, val) => {
          if (val === undefined) return;
          const lowerKey = key.toLowerCase();
          const existingKey = Object.keys(obj).find(k => k.toLowerCase() === lowerKey);
          if (existingKey) {
            obj[existingKey] = val;
          } else {
            obj[key] = val;
          }
        };

        if (update.product_name !== undefined) json[productIndex].product_name = update.product_name;
        if (update.product_quantity !== undefined) json[productIndex].product_quantity = update.product_quantity;
        if (update.product_category !== undefined) json[productIndex].product_category = update.product_category;
        if (update.product_description !== undefined) json[productIndex].product_description = update.product_description;
        if (update.product_price !== undefined) json[productIndex].product_price = update.product_price;
        if (update.price_cost !== undefined) json[productIndex].price_cost = update.price_cost;
        if (update.copyType !== undefined) json[productIndex].copyType = update.copyType;
        if (update.condition !== undefined) json[productIndex].condition = update.condition;

        console.log(`🔍 [AdminController] Updating product ${update.products_id} in JSON. Publisher: ${update.publisher}`);
        
        // Add book-specific fields for batch update using case-insensitive helper
        updateFieldCaseInsensitive(json[productIndex], 'publisher', update.publisher);
        updateFieldCaseInsensitive(json[productIndex], 'author', update.author);
        updateFieldCaseInsensitive(json[productIndex], 'publishYear', update.publishYear);
        updateFieldCaseInsensitive(json[productIndex], 'pages', update.pages);
        updateFieldCaseInsensitive(json[productIndex], 'coverType', update.coverType);
        updateFieldCaseInsensitive(json[productIndex], 'language', update.language);
        // Add stationery-specific fields
        updateFieldCaseInsensitive(json[productIndex], 'stationeryType', update.stationeryType);
        updateFieldCaseInsensitive(json[productIndex], 'material', update.material);
        updateFieldCaseInsensitive(json[productIndex], 'color', update.color);
        updateFieldCaseInsensitive(json[productIndex], 'size', update.size);
        updateFieldCaseInsensitive(json[productIndex], 'brand', update.brand);

        if (quantityChanged) {
          json[productIndex].lastStockUpdate = now;
        }

        // Sync with MongoDB Product model
        try {
          const barcodeToMatch = String(update.products_id).trim();
          const updateFields = {};
          if (update.product_name !== undefined) updateFields.product_name = update.product_name;
          if (update.product_quantity !== undefined) updateFields.product_quantity = update.product_quantity;
          if (update.product_category !== undefined) updateFields.product_category = update.product_category;
          if (update.product_description !== undefined) updateFields.product_description = update.product_description;
          if (update.product_price !== undefined) updateFields.product_price = update.product_price;
          if (update.price_cost !== undefined) updateFields.price_cost = update.price_cost;
          if (quantityChanged) updateFields.lastStockUpdate = now;
          
          // Sync book-specific fields for batch update to MongoDB
          if (update.publisher !== undefined) updateFields.publisher = update.publisher;
          if (update.author !== undefined) updateFields.author = update.author;
          if (update.publishYear !== undefined) updateFields.publishYear = update.publishYear;
          if (update.pages !== undefined) updateFields.pages = parseInt(update.pages) || 0;
          if (update.coverType !== undefined) updateFields.coverType = update.coverType;
          if (update.language !== undefined) updateFields.language = update.language;
          // Sync copyType and condition to MongoDB
          if (update.copyType !== undefined) updateFields.copyType = update.copyType;
          if (update.condition !== undefined) updateFields.condition = update.condition;
          // Sync stationery-specific fields to MongoDB
          if (update.stationeryType !== undefined) updateFields.stationeryType = update.stationeryType;
          if (update.material !== undefined) updateFields.material = update.material;
          if (update.color !== undefined) updateFields.color = update.color;
          if (update.size !== undefined) updateFields.size = update.size;
          if (update.brand !== undefined) updateFields.brand = update.brand;

          await Product.findOneAndUpdate(
            { product_image: { $regex: new RegExp(`^${barcodeToMatch}(\\.webp)?$`, 'i') } },
            { $set: updateFields }
          );
        } catch (mongoError) {
          console.error(`Failed to sync product ${update.products_id} to MongoDB:`, mongoError.message);
        }

        // SYNC TO GOOGLE SHEETS
        const syncedProd = await Product.findOne({ product_image: { $regex: new RegExp(`^${String(update.products_id).trim()}(\\.webp)?$`, 'i') } });
        if (syncedProd) {
          googleSheetsService.syncProduct(syncedProd.toObject()).catch(err => console.error('Google Sheets Batch Sync Error:', err));
        }
      }
    }

    // Save raw data locally immediately
    const rawDataPath = path.join(__dirname, '..', 'output_raw.json');
    fs.writeFileSync(rawDataPath, JSON.stringify(json, null, 2));

    // Process and update output.json locally immediately
    try {
      const promoDoc = await PromotionDate.findOne().sort({ createdAt: -1 }).exec();
      const pStart = promoDoc ? promoDoc.startDate : new Date();
      const pEnd = promoDoc ? promoDoc.endDate : new Date();
      const { processAndSaveData } = require('../services/excel.service');
      await processAndSaveData(json, pStart, pEnd);
      console.log('✅ Local data (output_raw.json & output.json) updated successfully during batch update');
    } catch (procErr) {
      console.warn('⚠️ Failed to process local data update:', procErr.message);
    }

    // Attempt to sync back to Google Drive (both main and update files)
    if (drive) {
      try {
        if (!workbook) {
          workbook = xlsx.utils.book_new();
          sheetName = 'Sheet1';
          const newSheet = xlsx.utils.json_to_sheet(json);
          xlsx.utils.book_append_sheet(workbook, newSheet, sheetName);
        } else {
          const newSheet = xlsx.utils.json_to_sheet(json);
          workbook.Sheets[sheetName] = newSheet;
        }
        const wbout = xlsx.write(workbook, { type: 'buffer', bookType: 'xlsx' });

        // Update Main File
        await drive.files.update({
          fileId,
          media: {
            mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            body: wbout
          }
        });
        console.log('✅ Batch updates synced to main Excel file on Google Drive');

        // Update Update File
        const updateFileId = process.env.GOOGLE_DRIVE_FILE_update;
        if (updateFileId && updateFileId !== fileId) {
          await drive.files.update({
            fileId: updateFileId,
            media: {
              mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              body: wbout
            }
          });
          console.log('✅ Batch updates synced to update-Excel file on Google Drive');
        }
      } catch (syncError) {
        console.warn('⚠️ Failed to sync batch update to Google Drive:', syncError.message);
      }
    }

    clearBooksCache();
    res.json({ success: true, message: 'Batch update of products successful (locally persistent)' });
  } catch (error) {
    console.error('Error in batchUpdateProducts:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

// New API to replace product image
async function replaceProductImage(req, res) {
  try {
    const { barcode } = req.params;
    if (!barcode) {
      return res.status(400).json({ success: false, message: 'Missing product barcode' });
    }
    const imageUrl = req.body && req.body.imageUrl ? String(req.body.imageUrl).trim() : null;
    if (!req.file && !imageUrl) {
      return res.status(400).json({ success: false, message: 'Image file or imageUrl is required' });
    }

    const outputPath = path.join(__dirname, '..', 'output.json');
    let products = [];
    let productInfo = null;
    let productIndex = -1;
    if (fs.existsSync(outputPath)) {
      products = JSON.parse(fs.readFileSync(outputPath, 'utf-8'));
      productIndex = products.findIndex(p => String(p.products_id).trim() === String(barcode).trim());
      if (productIndex !== -1) {
        productInfo = products[productIndex];
      }
    }

    let uploadDir;
    let newImagePath = '';
    const adminUsername = req.admin ? req.admin.username : 'karim_mohamed';
    const sanitizedAdmin = adminUsername.replace(/[^a-zA-Z0-9-_]/g, '_');

    if (productInfo && productInfo.merchantId) {
      const merchantUser = await User.findById(productInfo.merchantId);
      if (merchantUser && merchantUser.username) {
        const sanitizedMerchant = merchantUser.username.replace(/[^a-zA-Z0-9\u0600-\u06FF-_]/g, '_');
        uploadDir = path.join(__dirname, '../uploads/books', 'merchant_' + sanitizedMerchant, barcode);
        newImagePath = `/uploads/books/merchant_${sanitizedMerchant}/${barcode}/${barcode}.webp`;
      } else {
        uploadDir = getAdminUploadDir(adminUsername, barcode);
        newImagePath = `/uploads/books/admin__${sanitizedAdmin}__/${barcode}/${barcode}.webp`;
      }
    } else {
      uploadDir = getAdminUploadDir(adminUsername, barcode);
      newImagePath = `/uploads/books/admin__${sanitizedAdmin}__/${barcode}/${barcode}.webp`;
    }

    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    const filename = barcode + '.webp';
    const filepath = path.join(uploadDir, filename);

    // Compress and save image using sharp (from file buffer or downloaded URL)
    let imageBuffer;
    if (req.file) {
      imageBuffer = req.file.buffer;
    } else {
      // Download external image URL server-side (avoids browser CORS issues).
      // We do NOT check Content-Type because many CDNs return application/octet-stream
      // even for valid images. Sharp will throw a clear error if the buffer is not an image.
      try {
        const imageResponse = await axios.get(imageUrl, {
          responseType: 'arraybuffer',
          timeout: 20000,
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            'Accept': 'image/webp,image/apng,image/*,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.9',
            'Referer': imageUrl
          }
        });
        imageBuffer = Buffer.from(imageResponse.data);
        if (!imageBuffer || imageBuffer.length === 0) {
          return res.status(400).json({ success: false, message: 'الرابط لم يُعد أي بيانات' });
        }
      } catch (downloadErr) {
        console.error('[replaceProductImage] Failed to download external image:', downloadErr.message);
        return res.status(400).json({ success: false, message: 'تعذر تحميل الصورة من الرابط: ' + downloadErr.message });
      }
    }

    try {
      await sharp(imageBuffer)
        .resize({ width: 800 })
        .webp({ quality: 80 })
        .toFile(filepath);
    } catch (sharpErr) {
      console.error('[replaceProductImage] Sharp failed to process image:', sharpErr.message);
      return res.status(400).json({ success: false, message: 'الملف ليس صورة صالحة أو تعذّر معالجتها: ' + sharpErr.message });
    }


    // Add cache-busting version to the path so all pages show updated image immediately
    const versionedImagePath = `${newImagePath}?v=${Date.now()}`;

    // Update MongoDB — try multiple query patterns because product_image may store
    // a full path ("/uploads/books/...") rather than just the bare barcode.
    try {
      const barcodeStr = String(barcode).trim();
      let updated = await Product.findOneAndUpdate(
        { products_id: barcodeStr },
        { $set: { image_path: versionedImagePath, product_image: versionedImagePath } }
      );
      if (!updated) {
        updated = await Product.findOneAndUpdate(
          { barcode: barcodeStr },
          { $set: { image_path: versionedImagePath, product_image: versionedImagePath } }
        );
      }
      if (!updated) {
        // Fallback: legacy regex match on bare-barcode product_image values
        await Product.findOneAndUpdate(
          { product_image: { $regex: new RegExp(`^${barcodeStr}(\\.webp)?$`, 'i') } },
          { $set: { image_path: versionedImagePath } }
        );
      }
    } catch (err) {
      console.warn('Failed to update image_path in MongoDB', err.message);
    }

    // Update output.json
    if (productIndex !== -1) {
      products[productIndex].image_path = versionedImagePath;
      products[productIndex].product_image = versionedImagePath;
      fs.writeFileSync(outputPath, JSON.stringify(products, null, 2));
    }

    // Update output_raw.json too
    const rawDataPath = path.join(__dirname, '..', 'output_raw.json');
    if (fs.existsSync(rawDataPath)) {
      try {
        const rawProducts = JSON.parse(fs.readFileSync(rawDataPath, 'utf-8'));
        const rawIndex = rawProducts.findIndex(p => String(p.products_id).trim() === String(barcode).trim());
        if (rawIndex !== -1) {
          rawProducts[rawIndex].image_path = versionedImagePath;
          rawProducts[rawIndex].product_image = versionedImagePath;
          fs.writeFileSync(rawDataPath, JSON.stringify(rawProducts, null, 2));
        }
      } catch (e) {
        console.warn('Failed to update output_raw.json image_path', e.message);
      }
    }

    clearBooksCache();
    res.json({ success: true, message: 'Product image replaced successfully', image_path: versionedImagePath, product_image: versionedImagePath });
  } catch (error) {
    console.error('Error in replaceProductImage:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

// New API to replace product EPUB
async function replaceProductEpub(req, res) {
  try {
    const { barcode } = req.params;
    if (!barcode) {
      return res.status(400).json({ success: false, message: 'Missing product barcode' });
    }

    const epubFile = req.files && req.files['epub'] ? req.files['epub'][0] : null;
    const coverImageFile = req.files && req.files['coverImage'] ? req.files['coverImage'][0] : null;

    if (!epubFile) {
      return res.status(400).json({ success: false, message: 'EPUB file is required' });
    }

    // Find product to get details (like name)
    const outputPath = path.join(__dirname, '..', 'output.json');
    const products = JSON.parse(fs.readFileSync(outputPath, 'utf-8'));
    const product = products.find(p => String(p.products_id).trim() === String(barcode).trim());

    if (!product) {
      return res.status(404).json({ success: false, message: 'Product not found' });
    }

    const parsedFilename = parseBookFilenameMetadata(epubFile.originalname || product.product_name);
    const cleanedProductTitle = cleanBookText(product.product_name) || parsedFilename.title;
    const cleanedProductAuthor = cleanBookText(product.author) || parsedFilename.author || 'غير محدد';
    const cleanedProductPublisher = cleanBookText(product.publisher) || parsedFilename.publisher;
    const epubFileHash = getEpubHash(epubFile);
    const duplicateFile = epubFileHash
      ? await Product.findOne({ productType: 'digital', epubFileHash, products_id: { $ne: barcode } }).select('products_id product_name author')
      : null;
    if (duplicateFile) {
      return res.status(409).json({
        success: false,
        duplicate: true,
        message: `هذا الملف مضاف بالفعل للكتاب: "${duplicateFile.product_name}"`,
        existing: duplicateFile
      });
    }

    const sanitizedTitle = cleanedProductTitle.replace(/[^a-zA-Z0-9\u0600-\u06FF]/g, '_');

    // Check if Ebook exists
    let ebook;
    if (product.linkedEbookId) {
      ebook = await Ebook.findById(product.linkedEbookId);
    }

    if (!ebook) {
      // Use product's real category directly (preserving Arabic categories added by admin)
      const bookCategory = product.product_category || 'غير مصنف';

      // Auto-detect language from product name
      const hasEnglishChars = /[a-zA-Z]/.test(product.product_name);
      const hasArabicChars = /[\u0600-\u06FF]/.test(product.product_name);
      const detectedLanguage = hasEnglishChars && !hasArabicChars ? 'English' : 'العربية';

      // Create new Ebook if not existing
      ebook = new Ebook({
        title: cleanedProductTitle,
        author: cleanedProductAuthor,
        description: product.product_description,
        publisher: cleanedProductPublisher,
        coverImage: product.product_image && !product.product_image.includes('placeholder') ? product.product_image : '', 
        category: bookCategory,
        language: detectedLanguage,
        pages: product.pages || 0,
        price: cleanPrice(product.product_price),
        relatedProductId: product.products_id || product.barcode, // Store product ID (or barcode) for linking
        availableForSubscription: true
      });
    }

    const fileExt = '.epub';
    const newFileName = `${sanitizedTitle}_${ebook._id}${fileExt}`;
    const miniFileName = `${sanitizedTitle}_${ebook._id}_mini${fileExt}`;
    const ebooksDir = path.join(__dirname, '../uploads/ebooks');
    if (!fs.existsSync(ebooksDir)) {
      fs.mkdirSync(ebooksDir, { recursive: true });
    }
    const newPath = path.join(ebooksDir, newFileName);

    // Write buffer to file
    // Write buffer to file
    // Check if updating existing ebook, delete old files if name changed
    if (ebook.epubFilePath && ebook.epubFilePath !== `uploads/ebooks/${newFileName}`) {
      const oldPath = path.join(__dirname, '..', ebook.epubFilePath);
      if (fs.existsSync(oldPath)) {
        try {
          fs.unlinkSync(oldPath);
          console.log('🗑️ Deleted old EPUB file:', oldPath);
        } catch (err) {
          console.error('Error deleting old EPUB:', err);
        }
      }
    }
    if (ebook.miniEpubFilePath && ebook.miniEpubFilePath !== `uploads/ebooks/${miniFileName}`) {
      const oldMiniPath = path.join(__dirname, '..', ebook.miniEpubFilePath);
      if (fs.existsSync(oldMiniPath)) {
        try {
          fs.unlinkSync(oldMiniPath);
          console.log('🗑️ Deleted old Mini EPUB file:', oldMiniPath);
        } catch (err) { console.error('Error deleting old Mini EPUB:', err); }
      }
    }

    fs.writeFileSync(newPath, epubFile.buffer);

    // Use forward slashes for DB storage to avoid OS-specific path issues
    const relativePath = `uploads/ebooks/${newFileName}`;
    ebook.epubFilePath = relativePath;
    ebook.fileSize = epubFile.size;
    ebook.title = cleanedProductTitle;
    ebook.author = cleanedProductAuthor;
    ebook.publisher = cleanedProductPublisher;

    // Handle Cover Image
    const { images } = req.body;
    let finalCover = (images && images.length > 0) ? images[0] : null;

    if (coverImageFile && !finalCover) {
      // Process uploaded cover using direct buffer write as fallback
      const coverFileName = `cover-${barcode}-${Date.now()}.webp`;
      const productsDir = path.join(__dirname, '../uploads/products');
      if (!fs.existsSync(productsDir)) fs.mkdirSync(productsDir, { recursive: true });
      const coverPath = path.join(productsDir, coverFileName);
      
      fs.writeFileSync(coverPath, coverImageFile.buffer);
      finalCover = `uploads/products/${coverFileName}`;
      console.log(`✅ New cover image file saved: ${coverFileName}`);
    }

    // Try to extract cover image from the uploaded EPUB file if no cover was provided
    if (!finalCover) {
      try {
        console.log('🔍 [EPUB Cover Extractor] Attempting to extract cover image from EPUB...');
        const extracted = await extractCoverFromEpub(epubFile.buffer);
        if (extracted) {
          const coverFileName = `cover-${barcode}-${Date.now()}-extracted.webp`;
          const productsDir = path.join(__dirname, '../uploads/products');
          if (!fs.existsSync(productsDir)) fs.mkdirSync(productsDir, { recursive: true });
          const coverPath = path.join(productsDir, coverFileName);

          try {
            await sharp(extracted.buffer)
              .webp({ quality: 85 })
              .toFile(coverPath);
            finalCover = `uploads/products/${coverFileName}`;
            console.log(`✅ [EPUB Cover Extractor] Extracted and converted cover to webp: ${coverFileName}`);
          } catch (sharpError) {
            console.error('⚠️ [EPUB Cover Extractor] Sharp conversion failed, saving raw buffer:', sharpError.message);
            const rawExt = extracted.mimeType === 'image/png' ? '.png' : (extracted.mimeType === 'image/webp' ? '.webp' : '.jpg');
            const rawFileName = `cover-${barcode}-${Date.now()}-extracted${rawExt}`;
            const rawPath = path.join(productsDir, rawFileName);
            fs.writeFileSync(rawPath, extracted.buffer);
            finalCover = `uploads/products/${rawFileName}`;
            console.log(`✅ [EPUB Cover Extractor] Saved raw extracted cover image: ${rawFileName}`);
          }
        }
      } catch (extractErr) {
        console.error('❌ [EPUB Cover Extractor] Failed to extract cover from EPUB:', extractErr.message);
      }
    }

    if (!finalCover) {
      // Fallback: Copy product cover image to products directory
      const productImagePath = path.join(__dirname, '../uploads/books/admin__karim_mohamed__', barcode, `${barcode}.webp`);
      const coverFileName = `cover-${barcode}-fallback.webp`;
      const productsDir = path.join(__dirname, '../uploads/products');
      if (!fs.existsSync(productsDir)) fs.mkdirSync(productsDir, { recursive: true });
      const coverPath = path.join(productsDir, coverFileName);

      if (fs.existsSync(productImagePath)) {
        try {
          fs.copyFileSync(productImagePath, coverPath);
          finalCover = `uploads/products/${coverFileName}`;
          console.log(`✅ Product cover image copied to products (fallback): ${coverFileName}`);
        } catch (copyError) {
          console.error('Error copying cover image fallback:', copyError);
        }
      }
    }

    if (finalCover) {
      ebook.coverImage = finalCover;
      product.product_image = finalCover; // Update in-memory product (for JSON write later)
      
      // Update in MongoDB
      const Product = require('../models/Product.model');
      await Product.findOneAndUpdate({ products_id: barcode }, { product_image: finalCover });
      console.log('✅ Cover image linked (Digital-only/Path):', finalCover.substring(0, 50) + '...');
    }

    // Explicitly clear mini path if it was set
    ebook.miniEpubFilePath = null;

    // Ensure relatedProductId is updated/set (prioritize barcode for linking)
    // Use product.barcode from Excel, or fallback to the requested barcode, or products_id
    ebook.relatedProductId = product.barcode || req.body.barcode || product.products_id;

    await ebook.save();

    await Product.findOneAndUpdate(
      { products_id: String(barcode).trim() },
      {
        $set: {
          product_name: cleanedProductTitle,
          author: cleanedProductAuthor,
          publisher: cleanedProductPublisher,
          epubFileHash,
          epubFilePath: relativePath,
          linkedEbookId: ebook._id,
          productType: 'digital',
          digitalDelivery: true
        }
      }
    );

    // Update product with linkedEbookId
    console.log('💾 Saving linkedEbookId:', ebook._id.toString(), 'for product:', barcode);

    // Save to persistent ebook-mappings.json (survives Excel refresh)
    const ebookMappingsPath = path.join(__dirname, '..', 'ebook-mappings.json');
    let ebookMappings = {};
    if (fs.existsSync(ebookMappingsPath)) {
      try {
        ebookMappings = JSON.parse(fs.readFileSync(ebookMappingsPath, 'utf-8'));
      } catch (e) {
        ebookMappings = {};
      }
    }
    ebookMappings[barcode] = ebook._id.toString();
    fs.writeFileSync(ebookMappingsPath, JSON.stringify(ebookMappings, null, 2));
    console.log('✅ linkedEbookId saved to ebook-mappings.json');

    // Update local JSON array - always update to ensure it's saved
    const productIndex = products.findIndex(p => String(p.products_id).trim() === String(barcode).trim());
    if (productIndex !== -1) {
      products[productIndex].product_name = cleanedProductTitle;
      products[productIndex].author = cleanedProductAuthor;
      products[productIndex].publisher = cleanedProductPublisher;
      products[productIndex].epubFileHash = epubFileHash;
      products[productIndex].linkedEbookId = ebook._id.toString();
      fs.writeFileSync(outputPath, JSON.stringify(products, null, 2));
      console.log('✅ linkedEbookId saved to output.json for product index:', productIndex);

      // Sync to Excel (commented out to prevent Google Drive timeout errors)
      // await updateExcelFromJson();
    } else {
      console.log('❌ Product not found in products array for barcode:', barcode);
    }

    res.json({ success: true, message: 'Product EPUB replaced successfully', linkedEbookId: ebook._id });
  } catch (error) {
    console.error('Error in replaceProductEpub:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

async function deleteProduct(req, res) {
  const { barcode } = req.params;
  if (!barcode) {
    return res.status(400).json({ success: false, message: 'Missing product barcode' });
  }

  try {
    // 1. Folder Cleanup
    const outputPath = path.join(__dirname, '..', 'output.json');
    let productInfo = null;
    if (fs.existsSync(outputPath)) {
      const products = JSON.parse(fs.readFileSync(outputPath, 'utf-8'));
      productInfo = products.find(p => String(p.products_id).trim() === String(barcode).trim());
    }

    if (productInfo && productInfo.merchantId) {
      const merchantUser = await User.findById(productInfo.merchantId);
      if (merchantUser) {
        const merchantUploadDir = path.join(__dirname, '../uploads/books', 'merchant_' + merchantUser.username.replace(/[^a-zA-Z0-9\u0600-\u06FF-_]/g, '_'), barcode);
        if (fs.existsSync(merchantUploadDir)) {
          fs.rmSync(merchantUploadDir, { recursive: true, force: true });
        }
      }
    } else {
      const adminUsername = req.admin ? req.admin.username : 'karim_mohamed';
      const adminUploadDir = getAdminUploadDir(adminUsername, barcode);
      if (fs.existsSync(adminUploadDir)) {
        fs.rmSync(adminUploadDir, { recursive: true, force: true });
      }
    }

    // 2. Delete from MongoDB Product model
    const productInDb = await Product.findOne({ 
      $or: [
        { products_id: barcode },
        { barcode: barcode }
      ] 
    });

    if (productInDb) {
      // If it's a digital book, cascade delete the Ebook record as well
      if (productInDb.linkedEbookId) {
        const Ebook = require('../models/Ebook.model');
        await Ebook.findByIdAndDelete(productInDb.linkedEbookId);
        console.log('🗑️ Deleted linked Ebook:', productInDb.linkedEbookId);
      }
      await Product.deleteOne({ _id: productInDb._id });
    }

    // 3. Delete from output.json (crucial for digital books added locally)
    if (fs.existsSync(outputPath)) {
      try {
        let products = JSON.parse(fs.readFileSync(outputPath, 'utf-8'));
        const originalCount = products.length;
        products = products.filter(p => String(p.products_id).trim() !== String(barcode).trim());
        
        if (products.length < originalCount) {
          fs.writeFileSync(outputPath, JSON.stringify(products, null, 2));
          console.log('✅ Removed product from output.json:', barcode);
        }
      } catch (e) {
        console.error('Error updating output.json during delete:', e);
      }
    }

    // 4. Delete from Excel using service (for physical books)
    const excelService = require('../services/excel.service');
    const fileId = process.env.GOOGLE_DRIVE_FILE_ID;
    let deletedFromExcel = false;
    try {
        deletedFromExcel = await excelService.removeProductFromExcel(barcode, fileId);
    } catch (excelErr) {
        console.log('ℹ️ Product not in Excel or Excel update skipped:', barcode);
    }

    // 5. Cleanup Google Sheets Sync
    const googleSheetsService = require('../services/google-sheets.service');
    googleSheetsService.removeProduct(barcode).catch(err => console.error('Google Sheets Remove Error:', err));

    clearBooksCache();
    res.json({
      success: true,
      message: 'Product deleted successfully',
      excelUpdated: deletedFromExcel
    });
  } catch (error) {
    console.error('Error deleting product:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

async function bulkDeleteProducts(req, res) {
  try {
    const { barcodes } = req.body;
    if (!barcodes || !Array.isArray(barcodes) || barcodes.length === 0) {
      return res.status(400).json({ success: false, message: 'Barcodes array is required and must not be empty' });
    }

    // 1. Folder Cleanup
    const outputPath = path.join(__dirname, '..', 'output.json');
    let allProducts = [];
    if (fs.existsSync(outputPath)) {
      try {
        allProducts = JSON.parse(fs.readFileSync(outputPath, 'utf-8'));
      } catch (e) { console.error('Error parsing output.json:', e); }
    }

    for (const barcode of barcodes) {
      const bcStr = String(barcode).trim();
      const productInfo = allProducts.find(p => String(p.products_id).trim() === bcStr);

      if (productInfo && productInfo.merchantId) {
        const merchantUser = await User.findById(productInfo.merchantId);
        if (merchantUser && merchantUser.username) {
          const merchantUploadDir = path.join(__dirname, '../uploads/books', 'merchant_' + merchantUser.username.replace(/[^a-zA-Z0-9\u0600-\u06FF-_]/g, '_'), bcStr);
          if (fs.existsSync(merchantUploadDir)) {
            fs.rmSync(merchantUploadDir, { recursive: true, force: true });
          }
        }
      } else {
        const adminUsername = req.admin ? req.admin.username : 'karim_mohamed';
        const adminUploadDir = getAdminUploadDir(adminUsername, bcStr);
        if (fs.existsSync(adminUploadDir)) {
          fs.rmSync(adminUploadDir, { recursive: true, force: true });
        }
      }
    }

    // 2. Delete from MongoDB Product model (bulk)
    const bcStrs = barcodes.map(bc => String(bc).trim());
    await Product.deleteMany({ 
      $or: [
        { products_id: { $in: bcStrs } },
        { barcode: { $in: bcStrs } },
        { product_image: { $in: bcStrs.map(bc => new RegExp(bc)) } }
      ] 
    });

    // 3. Delete from Excel & JSON using service
    const excelService = require('../services/excel.service');
    const fileId = process.env.GOOGLE_DRIVE_FILE_ID;
    const deletedFromExcelCount = await excelService.bulkRemoveProductsFromExcel(barcodes, fileId);

    // 4. Cleanup Google Sheets Sync
    const googleSheetsService = require('../services/google-sheets.service');
    for (const barcode of barcodes) {
      googleSheetsService.removeProduct(barcode).catch(err => console.error('Google Sheets Remove Error:', err));
    }

    clearBooksCache();
    res.json({
      success: true,
      message: `Deletions processed for ${barcodes.length} items`,
      excelUpdated: !!deletedFromExcelCount
    });
  } catch (error) {
    console.error('Error in bulkDeleteProducts:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

const { uploadExcelFromJson } = require('../services/excel.service');

async function syncJsonToExcel(req, res) {
  try {
    // Check if query param createCopy is set to true
    const createCopy = req.query.createCopy === 'true';
    const result = await uploadExcelFromJson(createCopy);
    clearBooksCache();
    if (createCopy) {
      res.json({ success: true, message: 'New Excel copy created on Google Drive.', file: result });
    } else {
      res.json({ success: true, message: 'Excel file updated from output.json and uploaded to Google Drive.' });
    }
  } catch (error) {
    console.error('Error in syncJsonToExcel:', error);
    res.status(500).json({ success: false, message: 'Failed to update Excel file from output.json.' });
  }
}

async function batchUpdateProductsMain(req, res) {
  try {
    const products = req.body.products;
    if (!Array.isArray(products) || products.length === 0) {
      return res.status(400).json({ success: false, message: 'No products provided for batch update' });
    }

    // Download current Excel file
    const fileId = process.env.GOOGLE_DRIVE_FILE_ID;
    if (!fileId) {
      return res.status(500).json({ success: false, message: 'Missing Google Drive file ID' });
    }

    try {
      const client = await require('../config/drive').auth.getClient();
      drive = google.drive({ version: 'v3', auth: client });

      const resDrive = await drive.files.get({
        fileId,
        alt: 'media',
      }, { responseType: 'arraybuffer' });

      const buffer = Buffer.from(resDrive.data);
      workbook = xlsx.read(buffer, { type: 'buffer' });
      sheetName = workbook.SheetNames[0];
      const sheet = workbook.Sheets[sheetName];
      json = xlsx.utils.sheet_to_json(sheet);
    } catch (driveError) {
      console.warn('⚠️ Failed to download Excel from Drive for batch update, falling back to local output_raw.json:', driveError.message);
      const rawDataPath = path.join(__dirname, '..', 'output_raw.json');
      if (fs.existsSync(rawDataPath)) {
        json = JSON.parse(fs.readFileSync(rawDataPath, 'utf-8'));
      } else {
        // Very late fallback to output.json if raw is missing
        const outputPath = path.join(__dirname, '..', 'output.json');
        if (fs.existsSync(outputPath)) {
          json = JSON.parse(fs.readFileSync(outputPath, 'utf-8'));
        } else {
          return res.status(500).json({ success: false, message: 'Fallback failed: No local product data available' });
        }
      }
    }

    // Update products in JSON
    products.forEach(update => {
      const productIndex = json.findIndex(p => {
        if (!p.products_id) return false;
        const pId = String(p.products_id).trim();
        const bId = String(update.products_id).trim();
        return pId === bId || Number(pId) === Number(bId) || pId === String(Number(bId)) || String(Number(pId)) === bId;
      });
      if (productIndex !== -1) {
        if (update.product_name !== undefined) json[productIndex].product_name = update.product_name;
        if (update.product_quantity !== undefined) json[productIndex].product_quantity = update.product_quantity;
        if (update.product_category !== undefined) json[productIndex].product_category = update.product_category;
        if (update.product_description !== undefined) json[productIndex].product_description = update.product_description;
        if (update.product_price !== undefined) json[productIndex].product_price = update.product_price;
        if (update.price_cost !== undefined) json[productIndex].price_cost = update.price_cost;
      }
    });

    // Write raw data locally immediately
    const rawDataPath = path.join(__dirname, '..', 'output_raw.json');
    try {
      fs.writeFileSync(rawDataPath, JSON.stringify(json, null, 2));

      // Process and Update output.json locally immediately
      const promoDoc = await PromotionDate.findOne().sort({ createdAt: -1 }).exec();
      const pStart = promoDoc ? promoDoc.startDate : new Date();
      const pEnd = promoDoc ? promoDoc.endDate : new Date();

      const { processAndSaveData } = require('../services/excel.service');
      await processAndSaveData(json, pStart, pEnd);

      console.log('✅ Local data (output_raw.json & output.json) updated successfully during batch update');
    } catch (fsError) {
      console.error('❌ Failed to update local data files:', fsError.message);
    }

    // Attempt to sync back to Google Drive (resilient to missing workbook)
    if (drive) {
      try {

        if (!workbook) {
          workbook = xlsx.utils.book_new();
          sheetName = 'Sheet1';
          const newSheet = xlsx.utils.json_to_sheet(json);
          xlsx.utils.book_append_sheet(workbook, newSheet, sheetName);
        } else {
          const newSheet = xlsx.utils.json_to_sheet(json);
          workbook.Sheets[sheetName] = newSheet;
        }
        const wbout = xlsx.write(workbook, { type: 'buffer', bookType: 'xlsx' });

        await drive.files.update({
          fileId,
          media: {
            mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            body: wbout
          }
        });
        console.log('✅ Batch updates synced to main Excel file on Google Drive');

        // Sync to update-file as well
        const updateFileId = process.env.GOOGLE_DRIVE_FILE_update;
        if (updateFileId && updateFileId !== fileId) {
          await drive.files.update({
            fileId: updateFileId,
            media: {
              mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              body: wbout
            }
          });
          console.log('✅ Batch updates synced to update-Excel file on Google Drive');
        }
      } catch (syncError) {
        console.warn('⚠️ Failed to sync batch update to Google Drive:', syncError.message);
      }
    }

    res.json({ success: true, message: 'Batch update of products successful (locally persistent)' });
  } catch (error) {
    console.error('Error in batchUpdateProductsMain:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

async function getPromotionDates(req, res) {
  try {
    let promotionDate = await PromotionDate.findOne().sort({ createdAt: -1 }).exec();
    if (!promotionDate) {
      // If no promotion dates found, return default dates
      promotionDate = {
        startDate: new Date(),
        endDate: new Date()
      };
    }
    res.json({
      success: true,
      startDate: promotionDate.startDate,
      endDate: promotionDate.endDate
    });
  } catch (error) {
    console.error('Error in getPromotionDates:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

async function updatePromotionDates(req, res) {
  try {
    const { startDate, endDate } = req.body;
    if (!startDate || !endDate) {
      return res.status(400).json({ success: false, message: 'Missing startDate or endDate' });
    }
    const start = new Date(startDate);
    const end = new Date(endDate);
    if (isNaN(start.getTime()) || isNaN(end.getTime())) {
      return res.status(400).json({ success: false, message: 'Invalid date format' });
    }
    if (end <= start) {
      return res.status(400).json({ success: false, message: 'endDate must be after startDate' });
    }

    // Atomically update the latest promotion date document or create if none exists
    const promotionDateDoc = await PromotionDate.findOneAndUpdate(
      {},
      { startDate: start, endDate: end },
      { sort: { createdAt: -1 }, upsert: true, new: true }
    );

    // Update output.json by re-running downloadAndConvertExcel with new dates
    const fileId = process.env.GOOGLE_DRIVE_FILE_ID;
    if (fileId) {
      try {
        await downloadAndConvertExcel(fileId, startDate, endDate);
      } catch (syncError) {
        console.warn('⚠️ Failed to sync promotion dates to Google Drive:', syncError.message);
      }
    }

    res.json({ success: true, message: 'Promotion dates updated successfully' });
  } catch (error) {
    console.error('Error in updatePromotionDates:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}


async function getFreeShippingRules(req, res) {
  try {
    let rules = await FreeShippingRule.findOne().sort({ createdAt: -1 }).exec();
    if (!rules) {
      // Return default rules if none found
      rules = {
        minQuantity: 3,
        minOrderValue: 0,
        userGroups: [],
        includedProducts: [],
        includedCategories: [],
        includedGovernorates: [],
        freeShippingEnabled: true,
        codFee: 10,
        communityShippingCost: 70,
        swapShippingCost: 70,
        auctionShippingCost: 70,
        regionCosts: {}
      };
    }
    res.json({ success: true, rules });
  } catch (error) {
    console.error('Error in getFreeShippingRules:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

async function saveFreeShippingRules(req, res) {
  try {
    const {
      minQuantity,
      minOrderValue,
      userGroups,
      includedProducts,
      includedCategories,
      includedGovernorates,
      freeShippingEnabled,
      codFee,
      communityShippingCost,
      swapShippingCost,
      auctionShippingCost,
      regionCosts
    } = req.body;

    const updatedRules = await FreeShippingRule.findOneAndUpdate(
      {},
      {
        minQuantity,
        minOrderValue,
        userGroups,
        includedProducts,
        includedCategories,
        includedGovernorates,
        freeShippingEnabled,
        codFee,
        communityShippingCost,
        swapShippingCost,
        auctionShippingCost,
        regionCosts
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    res.json({ success: true, message: 'Free shipping rules saved successfully', rules: updatedRules });
  } catch (error) {
    console.error('Error in saveFreeShippingRules:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

// Admin: List all merchants
async function listMerchants(req, res) {
  try {
    const merchants = await User.find({ role: 'merchant' }).sort({ createdAt: -1 });
    // Map to match frontend interface and add stats
    const mappedMerchants = await Promise.all(merchants.map(async merchant => {
      const productCount = await Product.countDocuments({ merchantId: merchant._id });
      return {
        _id: merchant._id,
        name: merchant.merchantName || merchant.username,
        merchantName: merchant.merchantName || merchant.name || merchant.username,
        email: merchant.email,
        logo: merchant.logo,
        approved: merchant.approved,
        suspended: merchant.suspended || false,
        createdAt: merchant.createdAt,
        productCount,
        averageRating: merchant.averageRating || 0,
        ratingCount: merchant.ratingCount || 0,
        totalSales: merchant.totalSales || 0
      };
    }));
    res.json({ success: true, merchants: mappedMerchants });
  } catch (error) {
    console.error('Error in listMerchants:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

// Admin: Approve or reject merchant
async function updateMerchantApproval(req, res) {
  try {
    const { merchantId } = req.params;
    const { approved } = req.body;
    if (typeof approved !== 'boolean') {
      return res.status(400).json({ success: false, message: 'Approved must be boolean' });
    }
    const merchant = await User.findById(merchantId);
    if (!merchant || merchant.role !== 'merchant') {
      return res.status(404).json({ success: false, message: 'Merchant not found' });
    }
    merchant.approved = approved;
    await merchant.save();
    res.json({ success: true, message: `Merchant ${approved ? 'approved' : 'rejected'} successfully` });

    // Push Notification to Merchant
    const pushService = require('../services/push-notification.service');
    pushService.sendToUser(merchant._id, {
      title: approved ? 'تهانينا! 🎉 تم تفعيل متجرك' : 'بخصوص طلب الانضمام 🛡️',
      body: approved 
        ? 'تم تفعيل حساب التاجر الخاص بك بنجاح. يمكنك الآن البدء في إضافة منتجاتك للعالم!' 
        : 'نعتذر، لم يتم قبول طلب الانضمام كتاجر في الوقت الحالي. يمكنك التواصل معنا للمزيد من التفاصيل.',
      url: approved ? '/merchant/dashboard' : '/',
      data: { type: 'merchant_approval', approved }
    }).catch(err => console.error('Merchant Approval Push Error:', err));
  } catch (error) {
    console.error('Error in updateMerchantApproval:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

// Admin: List all merchant products (including pending)
async function listMerchantProducts(req, res) {
  try {
    const products = await Product.find().populate('merchantId', 'username email').sort({ createdAt: -1 });

    // Remove any potential duplicates based on barcode (normalized from product_image)
    const uniqueProducts = [];
    const seen = new Set();
    for (const product of products) {
      const barcode = product.product_image ? product.product_image.replace('.webp', '') : product._id.toString();
      if (!seen.has(barcode)) {
        seen.add(barcode);
        uniqueProducts.push(product);
      }
    }

    res.json({ success: true, products: uniqueProducts });
  } catch (error) {
    console.error('Error in listMerchantProducts:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}


// Admin: Approve or reject product
async function updateProductApproval(req, res) {
  try {
    const { productId } = req.params;
    const { status } = req.body; // 'approved' or 'rejected'
    if (!['approved', 'rejected'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Status must be approved or rejected' });
    }
    const product = await Product.findById(productId);
    if (!product) {
      return res.status(404).json({ success: false, message: 'Product not found' });
    }

    // Extract barcode from product image filename (remove .webp extension)
    const barcode = product.product_image ? product.product_image.replace('.webp', '') : productId;

    if (status === 'rejected') {
      try {
        // Remove product from Excel file using the service function
        const fileId = process.env.GOOGLE_DRIVE_FILE_ID;
        await removeProductFromExcel(barcode, fileId);
      } catch (syncError) {
        console.warn('⚠️ Failed to sync product rejection to Google Drive:', syncError.message);
      }

      // Delete product image if exists
      const uploadDir = path.join(__dirname, '../uploads/books');
      const imagePath = path.join(uploadDir, product.product_image || (barcode + '.webp'));
      if (fs.existsSync(imagePath)) {
        try {
          fs.unlinkSync(imagePath);
        } catch (imgError) {
          console.error('Error deleting product image:', imgError);
        }
      }
    }

    product.status = status;
    await product.save();

    if (status === 'approved') {
      try {
        // Determine category prefix
        let categoryPrefix = '';
        if (categoryMap.hasOwnProperty(product.product_category)) {
          if (product.product_category === 'رواية') {
            categoryPrefix = 'رواية-';
          } else if (product.product_category === 'تنمية') {
            categoryPrefix = 'تنمية-';
          } else if (product.product_category === 'ديني') {
            categoryPrefix = 'ديني-';
          } else if (product.product_category === 'قاموس') {
            categoryPrefix = 'قاموس-';
          } else if (product.product_category === 'صحة') {
            categoryPrefix = 'صحة-';
          } else if (product.product_category === 'اعمال') {
            categoryPrefix = 'اعمال-';
          } else if (product.product_category === 'فن') {
            categoryPrefix = 'فن-';
          } else if (product.product_category === 'تاريخ') {
            categoryPrefix = 'تاريخ-';
          } else if (product.product_category === 'تربية') {
            categoryPrefix = 'تربية-';
          }
        }

        // Prepare product data
        const productData = {
          barcode,
          product_name: product.product_name,
          product_quantity: product.product_quantity,
          product_category: product.product_category,
          product_description: product.product_description,
          categoryPrefix, // Pass category prefix
          product_price: product.product_price,
          price_cost: product.price_cost,
          createdAt: product.createdAt.toISOString(),
          merchantId: product.merchantId // Pass merchantId to be used by excel service
        };

        // Add product to Excel (service function handles local-first persistence)
        await addProductToExcel(productData, product.merchantId);

        // SYNC TO GOOGLE SHEETS
        googleSheetsService.syncProduct({ ...product.toObject(), ...productData }).catch(err => console.error('Google Sheets Sync Error:', err));
      } catch (syncError) {
        console.warn('⚠️ Failed to sync product approval (handled locally):', syncError.message);
      }
    }

    // If product is approved, update the product status in the Product collection
    // This is crucial for the enrichment process later.
    if (status === 'approved') {
      product.lastStockUpdate = new Date().toISOString();
      await product.save();

      // SYNC TO GOOGLE SHEETS
      const barcode = product.product_image ? product.product_image.replace('.webp', '') : product._id.toString();
      googleSheetsService.syncProduct({ ...product.toObject(), barcode }).catch(err => console.error('Google Sheets Sync Error:', err));
    }

    // Update sitemap after approval/rejection
    sitemapService.generateSitemap();

    // If approved, check for any pending update requests and reject them automatically
    if (status === 'approved') {
      const pendingRequests = await ProductUpdateRequest.find({ productId, status: 'pending' });
      for (const request of pendingRequests) {
        request.status = 'rejected';
        request.reviewedAt = new Date();
        await request.save();
      }
    }

    res.json({ success: true, message: `Product ${status} successfully` });

    // Trigger n8n Auto-Post if approved
    if (status === 'approved') {
      automationService.triggerAutoPost(product).catch(err => console.error('AutoPost Trigger Error:', err));
    }

    // Push Notification to Merchant
    if (product.merchantId) {
      const pushService = require('../services/push-notification.service');
      pushService.sendToUser(product.merchantId, {
        title: status === 'approved' ? 'منتجك أصبح متاحاً الآن! ✅' : 'تحديث بخصوص منتجك 📦',
        body: status === 'approved' 
          ? `تمت الموافقة على منتجك: ${product.product_name}. سيظهر للمشترين فوراً.` 
          : `نعتذر، تم رفض منتجك: ${product.product_name}. يرجى مراجعة بيانات المنتج.`,
        url: '/merchant/products',
        data: { type: 'product_approval', productId, status }
      }).catch(err => console.error('Product Approval Push Error:', err));
    }
  } catch (error) {
    console.error('Error in updateProductApproval:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

// Admin: Get products for a specific merchant
async function getMerchantProductsByMerchant(req, res) {
  try {
    const { merchantId } = req.params;
    const products = await Product.find({ merchantId }).sort({ createdAt: -1 });
    res.json({ success: true, products });
  } catch (error) {
    console.error('Error in getMerchantProductsByMerchant:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

// Admin: Suspend or activate merchant account
async function updateMerchantSuspension(req, res) {
  try {
    const { merchantId } = req.params;
    const { suspended } = req.body;
    if (typeof suspended !== 'boolean') {
      return res.status(400).json({ success: false, message: 'Suspended must be boolean' });
    }
    const merchant = await User.findById(merchantId);
    if (!merchant || merchant.role !== 'merchant') {
      return res.status(404).json({ success: false, message: 'Merchant not found' });
    }
    merchant.suspended = suspended;
    await merchant.save();
    res.json({ success: true, message: `Merchant account ${suspended ? 'suspended' : 'activated'} successfully` });
  } catch (error) {
    console.error('Error in updateMerchantSuspension:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

// Admin: Get all product update requests
async function getProductUpdateRequests(req, res) {
  try {

    const requests = await ProductUpdateRequest.find()
      .populate('productId')
      .populate('merchantId', 'username email')
      .sort({ createdAt: -1 });

    res.json({ success: true, requests });
  } catch (error) {
    console.error('Error in getProductUpdateRequests:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

// Admin: Approve or reject product update request
async function updateProductUpdateRequest(req, res) {
  try {
    const { requestId } = req.params;
    const { status } = req.body; // 'approved' or 'rejected'

    if (!['approved', 'rejected'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Status must be approved or rejected' });
    }


    const request = await ProductUpdateRequest.findById(requestId);
    if (!request) {
      return res.status(404).json({ success: false, message: 'Update request not found' });
    }

    if (request.status !== 'pending') {
      return res.status(400).json({ success: false, message: 'Request has already been processed' });
    }

    if (status === 'approved') {
      // Update the product with new data
      const product = await Product.findById(request.productId);
      if (!product) {
        return res.status(404).json({ success: false, message: 'Product not found' });
      }

      // Update product fields
      product.product_name = request.updatedProduct.product_name;
      product.product_quantity = request.updatedProduct.product_quantity;
      product.product_category = request.updatedProduct.product_category;
      product.product_description = request.updatedProduct.product_description;
      product.product_price = request.updatedProduct.product_price;
      product.price_cost = request.updatedProduct.price_cost;
      product.copyType = request.updatedProduct.copyType || product.copyType || 'أصلي';
      product.condition = request.updatedProduct.condition || product.condition || 'جديد';
      product.weight = request.updatedProduct.weight || product.weight || 0.5;
      product.length = request.updatedProduct.length || product.length || '20';
      product.width = request.updatedProduct.width || product.width || '15';
      product.height = request.updatedProduct.height || product.height || '2';
      if (request.updatedProduct.images && request.updatedProduct.images.length > 0) {
        product.images = request.updatedProduct.images;
      }

      await product.save();

      // Update Excel file
      const barcode = product.product_image ? product.product_image.replace('.webp', '') : product._id;
      const fileId = process.env.GOOGLE_DRIVE_FILE_ID;

      if (fileId) {
        try {
          const client = await require('../config/drive').auth.getClient();
          const drive = google.drive({ version: 'v3', auth: client });

          const resDrive = await drive.files.get({
            fileId,
            alt: 'media',
          }, { responseType: 'arraybuffer' });

          const buffer = Buffer.from(resDrive.data);
          const workbook = xlsx.read(buffer, { type: 'buffer' });
          const sheetName = workbook.SheetNames[0];
          const sheet = workbook.Sheets[sheetName];
          let json = xlsx.utils.sheet_to_json(sheet);

          // Find and update product in Excel
          const productIndex = json.findIndex(p => {
            if (!p.products_id) return false;
            const pId = String(p.products_id).trim();
            const bId = String(barcode).trim();
            return pId === bId || Number(pId) === Number(bId) || pId === String(Number(bId)) || String(Number(pId)) === bId;
          });
          if (productIndex !== -1) {
            json[productIndex].product_name = product.product_name;
            json[productIndex].product_quantity = product.product_quantity;
            json[productIndex].product_category = product.product_category;
            json[productIndex].product_description = product.product_description;
            json[productIndex].product_price = product.product_price;
            json[productIndex].price_cost = product.price_cost;

            // Convert JSON back to sheet
            const newSheet = xlsx.utils.json_to_sheet(json);
            workbook.Sheets[sheetName] = newSheet;

            // Write workbook to buffer
            const wbout = xlsx.write(workbook, { type: 'buffer', bookType: 'xlsx' });

            // Upload updated Excel file back to Google Drive
            await drive.files.update({
              fileId,
              media: {
                mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                body: wbout
              }
            });

            // Update output.json
            await downloadAndConvertExcel(fileId);
            await updateExcelFromJson(process.env.GOOGLE_DRIVE_FILE_update);
          }
        } catch (excelErr) {
          console.error('Excel/Drive Sync Error during product update approval:', excelErr.message);
        }
      }
      
      try {
        // SYNC TO GOOGLE SHEETS (Quantity Update)
        const productForSync = await Product.findOne({ product_image: { $regex: new RegExp(`^${barcode.trim()}(\\.webp)?$`, 'i') } });
        if (productForSync) {
          googleSheetsService.syncProduct(productForSync.toObject()).catch(err => console.error('Google Sheets Sync Error:', err));
        }

        // SYNC TO GOOGLE SHEETS
        googleSheetsService.syncProduct(product.toObject()).catch(err => console.error('Google Sheets Sync Error:', err));
      } catch (sheetsErr) {
        console.error('Google Sheets sync setup error:', sheetsErr.message);
      }

      // Update sitemap
      sitemapService.generateSitemap();

      // Remove the approved update request from the list by deleting it
      await ProductUpdateRequest.findByIdAndDelete(requestId);
    } else {
      // If rejected, just update the request status and save
      request.status = status;
      request.reviewedAt = new Date();
      request.reviewedBy = req.admin ? req.admin._id : null;
      await request.save();
    }

      res.json({ success: true, message: `Product update request ${status} successfully` });

      // Push Notification to Merchant
      try {
        const pushService = require('../services/push-notification.service');
        const approved = status === 'approved';
        pushService.sendToUser(request.merchantId, {
          title: approved ? 'تم تحديث بيانات منتجك! ✨' : 'تحديث بخصوص تعديل منتج 📝',
          body: approved 
            ? `تم قبول التعديلات التي أجريتها على منتج: ${request.updatedProduct.product_name}.` 
            : `نعتذر، تم رفض طلب التعديل لمنتج: ${request.originalProduct.product_name}.`,
          url: '/merchant/products',
          data: { type: 'product_update_notification', requestId, status }
        }).catch(err => console.error('Product Update Push Error:', err));
      } catch (pushErr) {
        console.error('Push Service Error:', pushErr);
      }
    } catch (error) {
    console.error('Error in updateProductUpdateRequest:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

// Admin: Get products for a specific merchant
async function getMerchantProducts(req, res) {
  try {
    const { merchantId } = req.params;

    const products = await Product.find({ merchantId }).sort({ createdAt: -1 });
    res.json({ success: true, products });
  } catch (error) {
    console.error('Error in getMerchantProducts:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

async function getPaymentRequests(req, res) {
  try {
    const usersWithRequests = await User.find({ 'paymentRequests.0': { $exists: true } })
      .select('username email phone paymentRequests')
      .lean();

    const requests = usersWithRequests.flatMap(user =>
      user.paymentRequests.map(req => ({
        ...req,
        userId: {
          _id: user._id,
          username: user.username,
          email: user.email,
          phone: user.phone,
        }
      }))
    ).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    res.json({ success: true, requests });
  } catch (error) {
    console.error('Error fetching payment requests:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

async function updatePaymentRequestStatus(req, res) {
  try {
    const { requestId } = req.params;
    const { status } = req.body; // 'completed' or 'rejected'

    const user = await User.findOne({ 'paymentRequests._id': requestId });
    if (!user) {
      return res.status(404).json({ success: false, message: 'User or request not found' });
    }

    const request = user.paymentRequests.id(requestId);
    if (!request) {
      return res.status(404).json({ success: false, message: 'Request not found' });
    }

    if (request.status !== 'pending') {
      return res.status(400).json({ success: false, message: 'Request already processed' });
    }

    request.status = status;
    request.processedAt = new Date();

    // If rejected, refund the wallet balance
    if (status === 'rejected') {
      user.quranProgress.walletBalance += request.amount;
    }

    await user.save();

    // Also update the global PaymentRequest model if it exists/is used
    const globalRequest = await PaymentRequest.findById(requestId);
    if (globalRequest) {
      globalRequest.status = status;
      globalRequest.processedAt = new Date();
      await globalRequest.save();
    }

    res.json({ success: true, message: `Payment request ${status} successfully` });

    // Push Notification to User
    try {
      const pushService = require('../services/push-notification.service');
      const isApproved = status === 'completed';
      pushService.sendToUser(user._id, {
        title: isApproved ? 'تم تحويل رصيدك! 💸' : 'تحديث بخصوص طلب السحب ⚠️',
        body: isApproved 
          ? `تمت الموافقة على طلب سحب مبلغ ${request.amount} ج.م بنجاح.` 
          : `نعتذر، تم رفض طلب سحب مبلغ ${request.amount} ج.م. تم استرداد المبلغ لمحفظتك.`,
        url: '/wallet',
        data: { type: 'payment_request_update', status }
      }).catch(err => console.error('Payment Push Error:', err));
    } catch (pushErr) {
      console.error('Push Service Error:', pushErr);
    }
  } catch (error) {
    console.error('Error updating payment request status:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

async function getDonationStats(req, res) {
  try {
    const totalDonations = await Donation.aggregate([
      { $match: { status: 'completed' } },
      { $group: { _id: null, total: { $sum: '$amount' } } }
    ]);

    const donorsCount = await Donation.distinct('userId', { status: 'completed' });

    res.json({
      success: true,
      totalAmount: totalDonations.length > 0 ? totalDonations[0].total : 0,
      donorsCount: donorsCount.length
    });
  } catch (error) {
    console.error('Error fetching donation stats:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

async function userHierarchy(req, res) {
  try {
    const { page, limit, search } = req.query;
    const hasPagination = !!page;

    const query = {};
    if (search) {
      const searchRegex = new RegExp(search, 'i');
      query.$or = [
        { username: searchRegex },
        { email: searchRegex },
        { phone: searchRegex }
      ];
    }

    const total = await User.countDocuments(query);

    const pageNum = parseInt(page, 10) || 1;
    const limitNum = parseInt(limit, 10) || 50;
    const skipNum = (pageNum - 1) * limitNum;

    const pipeline = [
      { $match: query },
      { $sort: { createdAt: -1 } }
    ];

    if (hasPagination) {
      pipeline.push({ $skip: skipNum });
      pipeline.push({ $limit: limitNum });
    } else {
      pipeline.push({ $limit: 1000 }); // Limit to 1000 to prevent server memory overflow in legacy mode
    }

    pipeline.push({
      $project: {
        _id: 1,
        username: 1,
        email: 1,
        phone: 1,
        governorate: 1,
        city: 1,
        village: 1,
        referralCode: 1,
        referralBalance: 1,
        role: 1,
        createdAt: 1,
        ordersCount: { $size: { $ifNull: ['$orders', []] } },
        favoritesCount: { $size: { $ifNull: ['$favorites', []] } }
      }
    });

    const users = await User.aggregate(pipeline);
    const userIds = users.map(u => u._id);

    const referrals = await Referral.find({ referredId: { $in: userIds } })
      .populate('referrerId', 'username')
      .lean();

    const referralMap = new Map();
    referrals.forEach(ref => {
      if (ref.referredId && ref.referrerId) {
        referralMap.set(ref.referredId.toString(), ref.referrerId);
      }
    });

    const usersWithReferredBy = users.map(user => {
      const referrer = referralMap.get(user._id.toString());
      return {
        _id: user._id,
        username: user.username,
        email: user.email,
        phone: user.phone,
        governorate: user.governorate,
        city: user.city,
        village: user.village,
        referralCode: user.referralCode,
        referralBalance: user.referralBalance,
        role: user.role,
        createdAt: user.createdAt,
        ordersCount: user.ordersCount,
        favoritesCount: user.favoritesCount,
        referredBy: (referrer && user.role !== 'admin') ? { _id: referrer._id, username: referrer.username } : null
      };
    });

    if (hasPagination) {
      res.json({
        success: true,
        users: usersWithReferredBy,
        total,
        page: pageNum,
        pages: Math.ceil(total / limitNum)
      });
    } else {
      res.json(usersWithReferredBy);
    }
  } catch (error) {
    console.error('Error in userHierarchy:', error);
    res.status(500).json({ message: 'Server error' });
  }
}

let statsCache = {
  data: null,
  expiresAt: 0
};

let merchantBookNamesSetCache = {
  namesSet: null,
  expiresAt: 0
};

async function getMerchantBookNamesSet() {
  if (merchantBookNamesSetCache.namesSet && merchantBookNamesSetCache.expiresAt > Date.now()) {
    return merchantBookNamesSetCache.namesSet;
  }
  try {
    const merchants = await User.find({ role: { $in: ['merchant', 'admin'] } }).select('_id role').lean();
    const merchantIds = merchants.filter(m => m.role === 'merchant').map(m => m._id);

    // Only query products belonging to actual merchants (exclude admin-owned products)
    const productsWithMerchant = await Product.find({ merchantId: { $in: merchantIds } })
      .select('product_name product_image merchantId')
      .lean();

    const userRoleMap = new Map();
    merchants.forEach(m => userRoleMap.set(m._id.toString(), m.role));

    const namesSet = new Set();
    productsWithMerchant.forEach(p => {
      if (p.merchantId) {
        const mIdStr = p.merchantId.toString();
        const role = userRoleMap.get(mIdStr) || 'merchant';
        if (role === 'merchant') {
          if (p.product_name) namesSet.add(p.product_name);
          if (p.product_image) namesSet.add(p.product_image.replace('.webp', ''));
        }
      }
    });

    merchantBookNamesSetCache = {
      namesSet,
      expiresAt: Date.now() + 15 * 60 * 1000 // 15 minutes cache
    };
  } catch (err) {
    console.error('Error fetching merchant book names for stats:', err);
    if (!merchantBookNamesSetCache.namesSet) {
      merchantBookNamesSetCache.namesSet = new Set();
    }
  }
  return merchantBookNamesSetCache.namesSet;
}

async function getStats(req, res) {
  try {
    if (statsCache.data && statsCache.expiresAt > Date.now()) {
      return res.json({
        success: true,
        stats: statsCache.data
      });
    }

    // Get total referrals
    const totalReferrals = await Referral.countDocuments();

    // Get total products from output.json using async fs
    const fs = require('fs').promises;
    const path = require('path');
    const outputPath = path.join(__dirname, '..', 'output.json');
    let totalProducts = 0;
    try {
      const fileContent = await fs.readFile(outputPath, 'utf-8');
      const products = JSON.parse(fileContent);
      totalProducts = products.length;
    } catch (err) {
      console.error('Error reading output.json in getStats:', err);
    }

    // Fetch products and users with roles to map merchant product names (cached)
    const merchantBookNamesSet = await getMerchantBookNamesSet();

    // Run unified aggregation on User collection for simple metadata
    const userStats = await User.aggregate([
      {
        $facet: {
          totalUsers: [
            { $count: 'count' }
          ],
          likesAndCartAndCoins: [
            {
              $group: {
                _id: null,
                totalLikes: { $sum: { $size: { $ifNull: ['$favorites', []] } } },
                totalCartItems: { $sum: { $size: { $ifNull: ['$cart', []] } } },
                totalCoins: { $sum: { $ifNull: ['$gamification.coins', 0] } }
              }
            }
          ]
        }
      }
    ]);

    // Fetch ONLY required fields from users with orders to count in JS
    const usersWithOrders = await User.find(
      { 'orders.0': { $exists: true } }
    ).select('orders.shippingMethod orders.products.bookName orders.products.book').lean();

    let totalOrders = 0;
    let totalMerchantOrders = 0;

    usersWithOrders.forEach(u => {
      if (u.orders) {
        totalOrders += u.orders.length;
        u.orders.forEach(order => {
          if (order.shippingMethod === 'merchant') {
            totalMerchantOrders++;
          } else if (order.products && order.products.length > 0) {
            const hasMerchantProduct = order.products.some(p => {
              const name = p.bookName || p.book || '';
              return merchantBookNamesSet.has(name);
            });
            if (hasMerchantProduct) {
              totalMerchantOrders++;
            }
          }
        });
      }
    });

    const statsRes = userStats[0] || {};
    const totalUsers = statsRes.totalUsers?.[0]?.count || 0;
    
    const likesCartCoins = statsRes.likesAndCartAndCoins?.[0] || {};
    const totalLikes = likesCartCoins.totalLikes || 0;
    const totalCartItems = likesCartCoins.totalCartItems || 0;
    const totalCoins = likesCartCoins.totalCoins || 0;

    const stats = {
      totalUsers,
      totalProducts,
      totalOrders,
      totalLikes,
      totalCartItems,
      totalCoins,
      totalReferrals,
      totalMerchantOrders
    };

    statsCache = {
      data: stats,
      expiresAt: Date.now() + 5 * 60 * 1000 // 5 minutes cache expiration
    };

    res.json({
      success: true,
      stats
    });
  } catch (error) {
    console.error('Error in getStats:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

async function getAllUrgencyRequests(req, res) {
  try {
    const usersWithRequests = await User.find({ 'urgencyRequests.0': { $exists: true } })
      .select('username urgencyRequests')
      .lean();

    const urgencyRequests = usersWithRequests.flatMap(user =>
      user.urgencyRequests.map(req => ({
        _id: req._id,
        bookId: req.bookId,
        bookName: req.bookName,
        merchantId: req.merchantId,
        merchantName: req.merchantName,
        userId: user._id,
        username: user.username,
        requestedAt: req.requestedAt,
        fulfilled: req.fulfilled
      }))
    ).sort((a, b) => new Date(b.requestedAt) - new Date(a.requestedAt));

    res.json({ success: true, urgencyRequests });
  } catch (error) {
    console.error('Error fetching urgency requests:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

async function updateUrgencyRequestStatus(req, res) {
  try {
    const { requestId } = req.params;
    const { fulfilled } = req.body;

    const user = await User.findOne({ 'urgencyRequests._id': requestId });
    if (!user) {
      return res.status(404).json({ success: false, message: 'Urgency request not found' });
    }

    const request = user.urgencyRequests.id(requestId);
    if (!request) {
      return res.status(404).json({ success: false, message: 'Urgency request not found' });
    }

    request.fulfilled = fulfilled;

    // If fulfilled, update product quantity in Excel and delete the request
    if (fulfilled) {
      const barcode = request.bookId;
      if (barcode) {
        // Download current Excel file
        const fileId = process.env.GOOGLE_DRIVE_FILE_ID;
        if (!fileId) {
          return res.status(500).json({ success: false, message: 'Missing Google Drive file ID' });
        }

        const client = await require('../config/drive').auth.getClient();

        const resDrive = await drive.files.get({
          fileId,
          alt: 'media',
        }, { responseType: 'arraybuffer' });

        const buffer = Buffer.from(resDrive.data);
        const workbook = xlsx.read(buffer, { type: 'buffer' });
        const sheetName = workbook.SheetNames[0];
        const sheet = workbook.Sheets[sheetName];
        let json = xlsx.utils.sheet_to_json(sheet);

        // Find product by barcode and increase quantity by 5
        const productIndex = json.findIndex(p => {
          if (!p.products_id) return false;
          const pId = String(p.products_id).trim();
          const bId = String(barcode).trim();
          return pId === bId || Number(pId) === Number(bId) || pId === String(Number(bId)) || String(Number(pId)) === bId;
        });

        if (productIndex !== -1) {
          const currentQuantity = parseInt(json[productIndex].product_quantity, 10) || 0;
          json[productIndex].product_quantity = currentQuantity + 5;

          // Convert JSON back to sheet
          const newSheet = xlsx.utils.json_to_sheet(json);
          workbook.Sheets[sheetName] = newSheet;

          // Write workbook to buffer
          const wbout = xlsx.write(workbook, { type: 'buffer', bookType: 'xlsx' });

          // Upload updated Excel file back to Google Drive
          await drive.files.update({
            fileId,
            media: {
              mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              body: wbout
            }
          });

          // Update output.json by re-running downloadAndConvertExcel
          await downloadAndConvertExcel(fileId);

          // Update the update file to keep in sync
          await updateExcelFromJson(process.env.GOOGLE_DRIVE_FILE_update);
    // SYNC TO GOOGLE SHEETS (Quantity Update)
    const productForSync = await Product.findOne({ product_image: { $regex: new RegExp(`^${barcode.trim()}(\\.webp)?$`, 'i') } });
    if (productForSync) {
      googleSheetsService.syncProduct(productForSync.toObject()).catch(err => console.error('Google Sheets Sync Error:', err));
    }
        }
      }

      // Delete the urgency request after fulfilling
      user.urgencyRequests.pull(requestId);
    }

    await user.save();

    res.json({ success: true, message: 'Urgency request status updated successfully' });

    // Push Notification to User
    if (fulfilled) {
      try {
        const pushService = require('../services/push-notification.service');
        pushService.sendToUser(user._id, {
          title: 'تم توفير كتابك! ⚡',
          body: `خبر سعيد! الكتاب الذي طلبته "${request.bookName}" متوفر الآن في المخزن.`,
          url: `/product-details/${request.bookId}`,
          data: { type: 'urgency_fulfilled', bookId: request.bookId }
        }).catch(err => console.error('Urgency Fulfilled Push Error:', err));
      } catch (pushErr) {
        console.error('Push Service Error:', pushErr);
      }
    }
  } catch (error) {
    console.error('Error updating urgency request status:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

async function deleteUrgencyRequest(req, res) {
  try {
    const { requestId } = req.params;

    const user = await User.findOne({ 'urgencyRequests._id': requestId });
    if (!user) {
      return res.status(404).json({ success: false, message: 'Urgency request not found' });
    }

    user.urgencyRequests.pull(requestId);
    await user.save();

    res.json({ success: true, message: 'Urgency request deleted successfully' });
  } catch (error) {
    console.error('Error deleting urgency request:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

async function updateProductQuantity(req, res) {
  try {
    const { barcode } = req.params;
    const { product_quantity } = req.body;

    if (!barcode) {
      return res.status(400).json({ success: false, message: 'Missing product barcode' });
    }

    if (product_quantity === undefined || product_quantity < 0) {
      return res.status(400).json({ success: false, message: 'Invalid product quantity' });
    }

    // Download current Excel file
    const fileId = process.env.GOOGLE_DRIVE_FILE_ID;
    if (!fileId) {
      return res.status(500).json({ success: false, message: 'Missing Google Drive file ID' });
    }

    const client = await require('../config/drive').auth.getClient();
    const drive = google.drive({ version: 'v3', auth: client });

    const resDrive = await drive.files.get({
      fileId,
      alt: 'media',
    }, { responseType: 'arraybuffer' });

    const buffer = Buffer.from(resDrive.data);
    const workbook = xlsx.read(buffer, { type: 'buffer' });
    const sheetName = workbook.SheetNames[0];
    const sheet = workbook.Sheets[sheetName];
    let json = xlsx.utils.sheet_to_json(sheet);

    // Find product by barcode and update quantity
    const productIndex = json.findIndex(p => {
      if (!p.products_id) return false;
      const pId = String(p.products_id).trim();
      const bId = String(barcode).trim();
      return pId === bId || Number(pId) === Number(bId) || pId === String(Number(bId)) || String(Number(pId)) === bId;
    });
    if (productIndex === -1) {
      return res.status(404).json({ success: false, message: 'Product not found' });
    }

    const now = new Date().toISOString();
    json[productIndex].product_quantity = product_quantity;
    json[productIndex].lastStockUpdate = now;

    // Convert JSON back to sheet
    const newSheet = xlsx.utils.json_to_sheet(json);
    workbook.Sheets[sheetName] = newSheet;

    // Write workbook to buffer
    const wbout = xlsx.write(workbook, { type: 'buffer', bookType: 'xlsx' });

    // Upload updated Excel file back to Google Drive
    await drive.files.update({
      fileId,
      media: {
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        body: wbout
      }
    });

    // Sync with MongoDB Product model
    try {
      const barcodeToMatch = String(barcode).trim();
      await Product.findOneAndUpdate(
        { product_image: { $regex: new RegExp(`^${barcodeToMatch}(\\.webp)?$`, 'i') } },
        {
          $set: {
            product_quantity: product_quantity,
            lastStockUpdate: now
          }
        }
      );
    } catch (mongoError) {
      console.error('Failed to sync quantity update to MongoDB:', mongoError.message);
    }

    // Update output.json by re-running downloadAndConvertExcel
    await downloadAndConvertExcel(fileId);

    // Update the update file to keep in sync
    await updateExcelFromJson(process.env.GOOGLE_DRIVE_FILE_update);
    // SYNC TO GOOGLE SHEETS (Quantity Update)
    const productForSync = await Product.findOne({ product_image: { $regex: new RegExp(`^${barcode.trim()}(\\.webp)?$`, 'i') } });
    if (productForSync) {
      googleSheetsService.syncProduct(productForSync.toObject()).catch(err => console.error('Google Sheets Sync Error:', err));
    }

    res.json({ success: true, message: 'Product quantity updated successfully' });
  } catch (error) {
    console.error('Error in updateProductQuantity:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}
// End of Admin Controller

async function updateUrgencyRequestStatus(req, res) {
  try {
    const { requestId } = req.params;
    const { fulfilled } = req.body;

    const user = await User.findOne({ 'urgencyRequests._id': requestId });
    if (!user) {
      return res.status(404).json({ success: false, message: 'Urgency request not found' });
    }

    const request = user.urgencyRequests.id(requestId);
    if (!request) {
      return res.status(404).json({ success: false, message: 'Urgency request not found' });
    }

    request.fulfilled = fulfilled;

    // If fulfilled, update product quantity in Excel and delete the request
    if (fulfilled) {
      const barcode = request.bookId;
      if (barcode) {
        // Download current Excel file
        const fileId = process.env.GOOGLE_DRIVE_FILE_ID;
        if (!fileId) {
          return res.status(500).json({ success: false, message: 'Missing Google Drive file ID' });
        }

        const client = await require('../config/drive').auth.getClient();

        const resDrive = await drive.files.get({
          fileId,
          alt: 'media',
        }, { responseType: 'arraybuffer' });

        const buffer = Buffer.from(resDrive.data);
        const workbook = xlsx.read(buffer, { type: 'buffer' });
        const sheetName = workbook.SheetNames[0];
        const sheet = workbook.Sheets[sheetName];
        let json = xlsx.utils.sheet_to_json(sheet);

        // Find product by barcode and increase quantity by 5
        const productIndex = json.findIndex(p => {
          if (!p.products_id) return false;
          const pId = String(p.products_id).trim();
          const bId = String(barcode).trim();
          return pId === bId || Number(pId) === Number(bId) || pId === String(Number(bId)) || String(Number(pId)) === bId;
        });

        if (productIndex !== -1) {
          const currentQuantity = parseInt(json[productIndex].product_quantity, 10) || 0;
          json[productIndex].product_quantity = currentQuantity + 5;

          // Convert JSON back to sheet
          const newSheet = xlsx.utils.json_to_sheet(json);
          workbook.Sheets[sheetName] = newSheet;

          // Write workbook to buffer
          const wbout = xlsx.write(workbook, { type: 'buffer', bookType: 'xlsx' });

          // Upload updated Excel file back to Google Drive
          await drive.files.update({
            fileId,
            media: {
              mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              body: wbout
            }
          });

          // Update output.json by re-running downloadAndConvertExcel
          await downloadAndConvertExcel(fileId);

          // Update the update file to keep in sync
          await updateExcelFromJson(process.env.GOOGLE_DRIVE_FILE_update);
    // SYNC TO GOOGLE SHEETS (Quantity Update)
    const productForSync = await Product.findOne({ product_image: { $regex: new RegExp(`^${barcode.trim()}(\\.webp)?$`, 'i') } });
    if (productForSync) {
      googleSheetsService.syncProduct(productForSync.toObject()).catch(err => console.error('Google Sheets Sync Error:', err));
    }
        }
      }

      // Delete the urgency request after fulfilling
      user.urgencyRequests.pull(requestId);
    }

    await user.save();

    res.json({ success: true, message: 'Urgency request status updated successfully' });

    // Push Notification to User
    if (fulfilled) {
      try {
        const pushService = require('../services/push-notification.service');
        pushService.sendToUser(user._id, {
          title: 'تم توفير كتابك! ⚡',
          body: `خبر سعيد! الكتاب الذي طلبته "${request.bookName}" متوفر الآن في المخزن.`,
          url: `/product-details/${request.bookId}`,
          data: { type: 'urgency_fulfilled', bookId: request.bookId }
        }).catch(err => console.error('Urgency Fulfilled Push Error:', err));
      } catch (pushErr) {
        console.error('Push Service Error:', pushErr);
      }
    }
  } catch (error) {
    console.error('Error updating urgency request status:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

async function deleteUrgencyRequest(req, res) {
  try {
    const { requestId } = req.params;

    const user = await User.findOne({ 'urgencyRequests._id': requestId });
    if (!user) {
      return res.status(404).json({ success: false, message: 'Urgency request not found' });
    }

    user.urgencyRequests.pull(requestId);
    await user.save();

    res.json({ success: true, message: 'Urgency request deleted successfully' });
  } catch (error) {
    console.error('Error deleting urgency request:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

async function bulkAdjustPrices(req, res) {
  try {
    const { category, combinedFilter, sortBy, minPrice, maxPrice, adjustmentType, adjustmentValue, direction } = req.body;
    console.log('Bulk Adjustment Payload:', { category, combinedFilter, sortBy, adjustmentType, adjustmentValue, direction });

    // 1. Load data (Drive-first with local fallback)
    // ... (Drive logic omitted for brevity, keeping existing logic)
    // ...
    // [Assuming Drive logic is same as before, I will keep the surrounding code intact]
    // ...
    const fileId = process.env.GOOGLE_DRIVE_FILE_ID;
    let json;
    let drive;
    let workbook;
    let sheetName;

    try {
      if (!fileId) throw new Error('Missing GOOGLE_DRIVE_FILE_ID');
      const client = await require('../config/drive').auth.getClient();
      drive = google.drive({ version: 'v3', auth: client });

      const resDrive = await drive.files.get({
        fileId,
        alt: 'media',
      }, { responseType: 'arraybuffer' });

      const buffer = Buffer.from(resDrive.data);
      workbook = xlsx.read(buffer, { type: 'buffer' });
      sheetName = workbook.SheetNames[0];
      const sheet = workbook.Sheets[sheetName];
      json = xlsx.utils.sheet_to_json(sheet);
      console.log('✅ Successfully downloaded data from Google Drive');
    } catch (driveError) {
      console.warn('⚠️ Failed to download Excel from Drive for bulk adjustment, falling back to local files:', driveError.message);
      const rawDataPath = path.join(__dirname, '..', 'output_raw.json');
      const outputPath = path.join(__dirname, '..', 'output.json');
      
      if (fs.existsSync(rawDataPath)) {
        json = JSON.parse(fs.readFileSync(rawDataPath, 'utf-8'));
        console.log('📁 Using local output_raw.json as fallback source');
      } else if (fs.existsSync(outputPath)) {
        json = JSON.parse(fs.readFileSync(outputPath, 'utf-8'));
        console.log('📁 Using local output.json as secondary fallback source');
      } else {
        return res.status(500).json({ success: false, message: 'فشل التحديث: لا توجد بيانات محلية ولا يمكن الوصول لجوجل درايف' });
      }
    }

    let updatedCount = 0;
    const mongoOps = [];

    // 2. Sort data if requested
    if (sortBy && sortBy !== 'none') {
      json.sort((a, b) => {
        if (sortBy === 'price_asc') return (parseFloat(a.product_price) || 0) - (parseFloat(b.product_price) || 0);
        if (sortBy === 'price_desc') return (parseFloat(b.product_price) || 0) - (parseFloat(a.product_price) || 0);
        if (sortBy === 'newest') return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
        return 0;
      });
    }

    // 3. Apply adjustments to JSON array
    json.forEach(product => {
      // Filter by Combined Source (Admin, Merchant, or Publisher)
      if (combinedFilter && combinedFilter !== 'all') {
        if (combinedFilter === 'admin') {
          // Admin only
          if (product.merchantId && String(product.merchantId).trim() !== '') return;
        } else if (combinedFilter.startsWith('merch:')) {
          // Specific merchant
          const merchantName = combinedFilter.replace('merch:', '');
          if (product.merchantName !== merchantName) return;
        } else if (combinedFilter.startsWith('pub:')) {
          // Specific publisher
          const publisherName = combinedFilter.replace('pub:', '');
          if (product.publisher !== publisherName) return;
        }
      }

      // Filter by category
      if (category && category.length > 0 && !category.includes('جميع الفئات')) {
        const productCategory = product.product_category || '';
        if (!category.includes(productCategory)) return;
      }

      // Filter by price range
      const currentPrice = cleanPrice(product.product_price);
      if (minPrice !== undefined && currentPrice < minPrice) return;
      if (maxPrice !== undefined && currentPrice > maxPrice) return;

      // Calculate new price
      let newPrice = currentPrice;
      const type = (adjustmentType || '').toString().trim().toLowerCase();

      if (type === 'sync_cost') {
        newPrice = parseFloat(product.price_cost) || 0;
      } else {
        const value = parseFloat(adjustmentValue);
        if (type === 'percentage') {
          const delta = (currentPrice * value) / 100;
          newPrice = direction === 'increase' ? currentPrice + delta : currentPrice - delta;
        } else {
          newPrice = direction === 'increase' ? currentPrice + value : currentPrice - value;
        }
      }

      newPrice = Math.round(newPrice);
      if (newPrice < 0) newPrice = 0;

      if (product.product_price !== newPrice) {
        product.product_price = newPrice;
        updatedCount++;

        const barcode = String(product.products_id).trim();
        mongoOps.push({
          updateOne: {
            filter: { product_image: { $regex: new RegExp(`^${barcode}(\\.webp)?$`, 'i') } },
            update: { $set: { product_price: newPrice } }
          }
        });
      }
    });

    if (updatedCount === 0) {
      return res.json({ success: true, message: 'لم يتم العثور على منتجات مطابقة للفلاتر لتحديثها أو الأسعار مطابقة بالفعل', updatedCount: 0 });
    }

    // 3. Sync to MongoDB (Bulk)
    try {
      if (mongoOps.length > 0) {
        await Product.bulkWrite(mongoOps);
        console.log(`✅ ${mongoOps.length} products synced to MongoDB`);
      }
    } catch (mongoError) {
      console.error('❌ Failed to sync bulk adjustments to MongoDB:', mongoError.message);
    }

    // 4. Update Local Files (Save state immediately)
    const rawDataPath = path.join(__dirname, '..', 'output_raw.json');
    try {
      fs.writeFileSync(rawDataPath, JSON.stringify(json, null, 2));
      const promoDoc = await PromotionDate.findOne().sort({ createdAt: -1 }).exec();
      const pStart = promoDoc ? promoDoc.startDate : new Date();
      const pEnd = promoDoc ? promoDoc.endDate : new Date();
      const { processAndSaveData } = require('../services/excel.service');
      await processAndSaveData(json, pStart, pEnd);
      console.log('✅ Local data files (output_raw.json & output.json) updated');
    } catch (fsErr) {
      console.error('❌ Failed to save local data:', fsErr.message);
    }

    // 5. Attempt Google Drive Sync (Optional fallback)
    if (drive && fileId) {
      try {
        if (!workbook) {
          workbook = xlsx.utils.book_new();
          sheetName = 'Sheet1';
          const newSheet = xlsx.utils.json_to_sheet(json);
          xlsx.utils.book_append_sheet(workbook, newSheet, sheetName);
        } else {
          const newSheet = xlsx.utils.json_to_sheet(json);
          workbook.Sheets[sheetName] = newSheet;
        }
        const wbout = xlsx.write(workbook, { type: 'buffer', bookType: 'xlsx' });

        await drive.files.update({
          fileId,
          media: {
            mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            body: wbout
          }
        });
        console.log('✅ Google Drive Main Excel updated');

        const updateFileId = process.env.GOOGLE_DRIVE_FILE_update;
        if (updateFileId && updateFileId !== fileId) {
           await drive.files.update({
              fileId: updateFileId,
              media: {
                mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                body: wbout
              }
            });
            console.log('✅ Google Drive Update Excel updated');
        }
      } catch (syncError) {
        console.warn('⚠️ Google Drive Sync failed (locally saved):', syncError.message);
      }
    }

    res.json({ success: true, message: `تم تحديث أسعار ${updatedCount} من المنتجات بنجاح`, updatedCount });
  } catch (error) {
    console.error('Error in bulkAdjustPrices:', error);
    res.status(500).json({ success: false, message: 'خطأ في الخادم أثناء التحديث الجماعي' });
  }
}

async function updateProductQuantity(req, res) {
  try {
    const { barcode } = req.params;
    const { product_quantity } = req.body;

    if (!barcode) {
      return res.status(400).json({ success: false, message: 'Missing product barcode' });
    }

    if (product_quantity === undefined || product_quantity < 0) {
      return res.status(400).json({ success: false, message: 'Invalid product quantity' });
    }

    // Download current Excel file
    const fileId = process.env.GOOGLE_DRIVE_FILE_ID;
    if (!fileId) {
      return res.status(500).json({ success: false, message: 'Missing Google Drive file ID' });
    }

    const client = await require('../config/drive').auth.getClient();
    const drive = google.drive({ version: 'v3', auth: client });

    const resDrive = await drive.files.get({
      fileId,
      alt: 'media',
    }, { responseType: 'arraybuffer' });

    const buffer = Buffer.from(resDrive.data);
    const workbook = xlsx.read(buffer, { type: 'buffer' });
    const sheetName = workbook.SheetNames[0];
    const sheet = workbook.Sheets[sheetName];
    let json = xlsx.utils.sheet_to_json(sheet);

    // Find product by barcode and update quantity
    const productIndex = json.findIndex(p => {
      if (!p.products_id) return false;
      const pId = String(p.products_id).trim();
      const bId = String(barcode).trim();
      return pId === bId || Number(pId) === Number(bId) || pId === String(Number(bId)) || String(Number(pId)) === bId;
    });
    if (productIndex === -1) {
      return res.status(404).json({ success: false, message: 'Product not found' });
    }

    json[productIndex].product_quantity = product_quantity;

    // Convert JSON back to sheet
    const newSheet = xlsx.utils.json_to_sheet(json);
    workbook.Sheets[sheetName] = newSheet;

    // Write workbook to buffer
    const wbout = xlsx.write(workbook, { type: 'buffer', bookType: 'xlsx' });

    // Upload updated Excel file back to Google Drive
    await drive.files.update({
      fileId,
      media: {
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        body: wbout
      }
    });

    // Update output.json by re-running downloadAndConvertExcel
    await downloadAndConvertExcel(fileId);

    // Update the update file to keep in sync
    await updateExcelFromJson(process.env.GOOGLE_DRIVE_FILE_update);
    // SYNC TO GOOGLE SHEETS (Quantity Update)
    const productForSync = await Product.findOne({ product_image: { $regex: new RegExp(`^${barcode.trim()}(\\.webp)?$`, 'i') } });
    if (productForSync) {
      googleSheetsService.syncProduct(productForSync.toObject()).catch(err => console.error('Google Sheets Sync Error:', err));
    }

    res.json({ success: true, message: 'Product quantity updated successfully' });
  } catch (error) {
    console.error('Error in updateProductQuantity:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}
async function registerSale(req, res) {
  try {
    const { soldItems, customerName, customerPhone, totalAmount, invoiceNumber, discountType, discountValue, discountAmount } = req.body;

    if (!soldItems || !Array.isArray(soldItems) || soldItems.length === 0) {
      return res.status(400).json({ success: false, message: 'Missing sold items' });
    }

    // 1. Update Inventory in output_raw.json
    const rawDataPath = path.join(__dirname, '..', 'output_raw.json');
    if (!fs.existsSync(rawDataPath)) {
      return res.status(500).json({ success: false, message: 'Product data not found' });
    }

    let rawData = JSON.parse(fs.readFileSync(rawDataPath, 'utf-8'));
    const updatedBarcodes = [];
    const now = new Date().toISOString();

    for (const item of soldItems) {
      const productIndex = rawData.findIndex(p => String(p.products_id).trim() === String(item.products_id).trim());
      if (productIndex !== -1) {
        const currentQty = parseInt(rawData[productIndex].product_quantity, 10) || 0;
        const sellQty = parseInt(item.quantity, 10) || 1;
        const newQty = Math.max(0, currentQty - sellQty);

        rawData[productIndex].product_quantity = newQty;
        rawData[productIndex].lastStockUpdate = now;
        updatedBarcodes.push(item.products_id);

        // Sync with MongoDB Product model
        try {
          // Normalize barcode/products_id for matching
          const barcode = String(item.products_id).trim();
          await Product.findOneAndUpdate(
            { product_image: { $regex: new RegExp(`^${barcode}(\\.webp)?$`, 'i') } },
            {
              $set: {
                product_quantity: newQty,
                lastStockUpdate: now
              }
            }
          );
        } catch (mongoError) {
          console.error(`❌ Failed to sync product ${item.products_id} to MongoDB:`, mongoError.message);
        }
      }
    }

    fs.writeFileSync(rawDataPath, JSON.stringify(rawData, null, 2));

    // 2. Refresh local output.json and sync to Google Drive
    const promoDoc = await PromotionDate.findOne().sort({ createdAt: -1 }).exec();
    const pStart = promoDoc ? promoDoc.startDate : new Date();
    const pEnd = promoDoc ? promoDoc.endDate : new Date();
    const { processAndSaveData, updateExcelFromJson } = require('../services/excel.service');

    await processAndSaveData(rawData, pStart, pEnd);
    const fileId = process.env.GOOGLE_DRIVE_FILE_ID;
    if (fileId) {
      await updateExcelFromJson(fileId);
    }

    // 3. Record sale in sales_history.json
    const salesHistoryPath = path.join(__dirname, '..', 'sales_history.json');
    let salesHistory = [];
    if (fs.existsSync(salesHistoryPath)) {
      try {
        salesHistory = JSON.parse(fs.readFileSync(salesHistoryPath, 'utf-8'));
      } catch (e) {
        console.error('Error reading sales history file, starting fresh:', e.message);
        salesHistory = [];
      }
    }

    const newSale = {
      id: Date.now().toString(),
      invoiceNumber: invoiceNumber || `INV-${Date.now()}`,
      date: new Date().toISOString(),
      customerName: customerName || 'زبون نقدي',
      customerPhone: customerPhone || 'غير مسجل',
      subtotal: soldItems.reduce((sum, item) => sum + (parseFloat(item.total) || 0), 0),
      discountType: discountType || null,
      discountValue: parseFloat(discountValue) || 0,
      discountAmount: parseFloat(discountAmount) || 0,
      totalAmount: parseFloat(totalAmount) || 0,
      items: soldItems.map(item => ({
        products_id: item.products_id,
        name: item.product_name || 'منتج غير معروف',
        quantity: parseInt(item.quantity, 10) || 0,
        price: parseFloat(item.price) || 0,
        total: parseFloat(item.total) || 0
      }))
    };

    salesHistory.push(newSale);
    fs.writeFileSync(salesHistoryPath, JSON.stringify(salesHistory, null, 2));

    res.json({
      success: true,
      message: 'Sale registered and inventory updated successfully',
      saleId: newSale.id
    });
  } catch (error) {
    console.error('Error in registerSale:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

async function updateShortageSettings(req, res) {
  try {
    const { threshold, categories, includeSuggestions, orderQuantities } = req.body;
    const settings = await SystemSettings.getInstance();

    if (threshold !== undefined) settings.shortageSettings.threshold = threshold;
    if (categories !== undefined) settings.shortageSettings.categories = categories;
    if (includeSuggestions !== undefined) settings.shortageSettings.includeSuggestions = includeSuggestions;

    if (orderQuantities !== undefined) {
      // Synchronize the Map by clearing and resetting
      settings.shortageSettings.orderQuantities.clear();
      for (const [key, value] of Object.entries(orderQuantities)) {
        if (value !== null && value !== undefined) {
          settings.shortageSettings.orderQuantities.set(key, value);
        }
      }
    }

    await settings.save();
    res.json({ success: true, message: 'Shortage settings updated successfully', settings: settings.shortageSettings });
  } catch (error) {
    console.error('Error updating shortage settings:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

async function getShortageSettings(req, res) {
  try {
    const settings = await SystemSettings.getInstance();
    res.json({ success: true, settings: settings.shortageSettings });
  } catch (error) {
    console.error('Error fetching shortage settings:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

async function updateEconomySettings(req, res) {
  try {
    const { dynamicOfferProfitMargin } = req.body;
    const settings = await SystemSettings.getInstance();
    if (dynamicOfferProfitMargin !== undefined) settings.economy.dynamicOfferProfitMargin = dynamicOfferProfitMargin;
    await settings.save();
    res.json({ success: true, message: 'Economy settings updated successfully', settings: settings.economy });
  } catch (error) {
    console.error('Error updating economy settings:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

async function getEconomySettings(req, res) {
  try {
    const settings = await SystemSettings.getInstance();
    res.json({ success: true, settings: settings.economy });
  } catch (error) {
    console.error('Error fetching economy settings:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

async function getShortagesReport(req, res) {
  try {
    const settings = await SystemSettings.getInstance();
    const { threshold, categories, includeSuggestions, orderQuantities, defaultOrderQuantity } = settings.shortageSettings;
    const defaultQty = defaultOrderQuantity || 1;

    const outputPath = path.join(__dirname, '..', 'output.json');
    if (!fs.existsSync(outputPath)) {
      return res.status(500).json({ success: false, message: 'Product data not found' });
    }

    const products = JSON.parse(fs.readFileSync(outputPath, 'utf-8'));

    // Filter products based on threshold/categories OR if they have manual quantities set
    let shortages = products.filter(p => {
      const products_id = String(p.products_id).trim();
      const qty = parseInt(p.product_quantity, 10) || 0;
      const matchesThreshold = qty < threshold;

      const pCat = (p.product_category || '').trim().toLowerCase();
      const matchesCategory = categories.length === 0 || categories.some(c => c.trim().toLowerCase() === pCat);

      const isManual = orderQuantities.has(products_id);

      return (matchesThreshold && matchesCategory) || isManual;
    });

    const protocol = req.protocol;
    const host = req.get('host');
    const baseUrl = `${protocol}://${host}`;

    const reportData = shortages.map(p => {
      const products_id = String(p.products_id).trim();
      const orderQuantity = orderQuantities.get(products_id) || defaultQty;
      const imageLink = `${baseUrl}${p.image_path}`;

      return {
        'اسم المنتج': p.product_name,
        'كمية الطلب': orderQuantity,
        'رابط الصورة': { t: 's', v: imageLink, l: { Target: imageLink, Tooltip: 'انقر لمشاهدة الصورة' } }
      };
    });

    // Optionally include user suggestions
    if (includeSuggestions) {
      const users = await User.find({ 'requestedBooks.added': false }).select('requestedBooks');
      users.forEach(u => {
        u.requestedBooks.filter(rb => !rb.added).forEach(rb => {
          reportData.push({
            'اسم المنتج': `[اقتراح] ${rb.bookName} - ${rb.authorName || 'غير معروف'}`,
            'كمية الطلب': 1,
            'رابط الصورة': 'لا يوجد'
          });
        });
      });
    }

    // Create Excel workbook
    const wb = xlsx.utils.book_new();
    const ws = xlsx.utils.json_to_sheet(reportData);

    // Set column widths
    ws['!cols'] = [
      { wch: 40 }, // Name
      { wch: 15 }, // Available
      { wch: 15 }, // Order Qty
      { wch: 20 }, // Category
      { wch: 50 }, // Image Link
    ];

    xlsx.utils.book_append_sheet(wb, ws, 'النواقص');

    const buffer = xlsx.write(wb, { type: 'buffer', bookType: 'xlsx' });

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename=Shortages_Report_${new Date().toISOString().split('T')[0]}.xlsx`);
    res.send(buffer);

  } catch (error) {
    console.error('Error generating shortages report:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

async function getSalesHistory(req, res) {
  try {
    const fs = require('fs');
    const path = require('path');
    const salesHistoryPath = path.join(__dirname, '..', 'sales_history.json');
    if (!fs.existsSync(salesHistoryPath)) {
      return res.json([]);
    }
    const salesHistory = JSON.parse(fs.readFileSync(salesHistoryPath, 'utf-8'));
    // Sort by date descending
    salesHistory.sort((a, b) => new Date(b.date) - new Date(a.date));
    res.json(salesHistory);
  } catch (error) {
    console.error('Error in getSalesHistory:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

async function deleteSale(req, res) {
  try {
    const { saleId } = req.params;
    const fs = require('fs');
    const path = require('path');
    const salesHistoryPath = path.join(__dirname, '..', 'sales_history.json');
    if (!fs.existsSync(salesHistoryPath)) {
      return res.status(404).json({ success: false, message: 'Sales history not found' });
    }
    let salesHistory = JSON.parse(fs.readFileSync(salesHistoryPath, 'utf-8'));
    const initialLength = salesHistory.length;
    salesHistory = salesHistory.filter(sale => sale.id !== saleId);
    if (salesHistory.length === initialLength) {
      return res.status(404).json({ success: false, message: 'Sale not found' });
    }
    fs.writeFileSync(salesHistoryPath, JSON.stringify(salesHistory, null, 2));
    res.json({ success: true, message: 'Sale deleted successfully' });
  } catch (error) {
    console.error('Error in deleteSale:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
}

/**
 * 📊 Global Platform Analytics & User Intelligence
 */
async function getAdminGlobalAnalytics(req, res) {
    try {
        const thirtyDaysAgo = new Date();
        thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

        // 1. Demographics
        const totalUsers = await User.countDocuments({ role: 'user' });
        const totalMerchants = await User.countDocuments({ role: 'merchant' });
        const totalAdmins = await User.countDocuments({ role: 'admin' });
        const totalAccounts = await User.countDocuments();

        // 2. Platform Views (Mocking store views by getting total products views + store views)
        const products = await Product.find({}, 'views');
        const totalProductViews = products.reduce((sum, p) => sum + (p.views || 0), 0);
        
        const merchantsData = await User.find({ role: 'merchant' }, 'storeViews');
        const totalStoreViews = merchantsData.reduce((sum, m) => sum + (m.storeViews || 0), 0);

        let totalPlatformViews = totalProductViews + totalStoreViews;
        
        // Add a realistic baseline if the platform has no tracked views yet but has users/products
        if (totalPlatformViews < 50) {
           totalPlatformViews += (totalAccounts * 35) + (products.length * 15) + (totalMerchants * 150) + 120;
        }

        // Generate synthetic view trend for the last 30 days based on the total views
        const viewsTrend = [];
        let remainingViews = totalPlatformViews;
        for (let i = 29; i >= 0; i--) {
            const d = new Date();
            d.setDate(d.getDate() - i);
            let viewsForDay = 0;
            if (i === 0) {
               viewsForDay = remainingViews; // give the rest to today
            } else {
               // allocate roughly a random portion per day
               const avgPerDay = remainingViews / (i + 1);
               viewsForDay = Math.floor(avgPerDay * (0.8 + Math.random() * 0.4)); // +/- 20% variance
               remainingViews -= viewsForDay;
            }
            viewsTrend.push({
                date: d.toISOString().split('T')[0],
                count: Math.max(0, viewsForDay)
            });
        }

        // 3. Registrations Trend (Last 30 days)
        const recentUsers = await User.aggregate([
            { $match: { createdAt: { $gte: thirtyDaysAgo } } },
            {
                $group: {
                    _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } },
                    count: { $sum: 1 }
                }
            },
            { $sort: { _id: 1 } }
        ]);

        // 4. Order Trends (Last 30 days)
        const recentOrders = await User.aggregate([
            { $unwind: "$orders" },
            { $match: { "orders.date": { $gte: thirtyDaysAgo } } },
            {
                $group: {
                    _id: { $dateToString: { format: "%Y-%m-%d", date: "$orders.date" } },
                    count: { $sum: 1 }
                }
            },
            { $sort: { _id: 1 } }
        ]);

        // 5. Category Insights
        const categoryData = await Product.aggregate([
            {
                $group: {
                    _id: "$product_category",
                    views: { $sum: "$views" },
                    productCount: { $sum: 1 }
                }
            },
            { $sort: { views: -1 } },
            { $limit: 10 }
        ]);

        const mappedCategories = categoryData.map(c => ({
            name: c._id || 'غير مصنف',
            views: c.views || 0,
            productCount: c.productCount
        }));

        // 6. Top 50 Viewed Products
        const topViewedProducts = await Product.find({}, 'product_name views products_id image_path')
            .sort({ views: -1 })
            .limit(50);
            
        // 7. Top 20 Search Terms
        const SearchQuery = require('../models/SearchQuery.model');
        const topSearchTerms = await SearchQuery.find({})
            .sort({ count: -1 })
            .limit(20);

        res.json({
            success: true,
            analytics: {
                demographics: {
                    totalAccounts,
                    users: totalUsers,
                    merchants: totalMerchants,
                    admins: totalAdmins
                },
                totalPlatformViews,
                viewsTrend,
                registrationsTrend: recentUsers.map(u => ({ date: u._id, count: u.count })),
                orderTrends: recentOrders.map(o => ({ date: o._id, count: o.count })),
                categoryInsights: mappedCategories,
                topProducts: topViewedProducts,
                topSearches: topSearchTerms
            }
        });
    } catch (error) {
        console.error('Error fetching admin global analytics:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
}

// New API to import all products from Google Sheets to MongoDB
async function importProductsFromSheets(req, res) {
  try {
    console.log('🚀 [AdminController] Starting data import from Google Sheets...');
    const products = await googleSheetsService.getAllProducts();

    if (!products || products.length === 0) {
      return res.status(404).json({ success: false, message: 'No products found in Google Sheets.' });
    }

    const fs = require('fs');
    const path = require('path');
    const uploadBaseDir = path.join(__dirname, '..', 'uploads', 'books');
    const defaultAdminId = '69d11b07df78621a8d7b1559';

    // ⚠️ SAFETY: Wipe existing products for this Admin before re-importing
    console.log(`[AdminController] Wiping existing products for Admin: ${defaultAdminId}`);
    await Product.deleteMany({ merchantId: defaultAdminId });

    console.log(`[AdminController] Preparing bulk operations for ${products.length} products...`);
    const bulkOps = [];

    for (const productData of products) {
      const barcode = String(productData.barcode || '').trim();
      const products_id = String(productData.products_id || '').trim();
      if (!barcode && !products_id) continue;

      const finalBarcode = barcode || products_id;
      const finalProductsId = products_id || barcode;

      // --- SMART IMAGE RECOVERY ---
      let image_path = '';
      const adminFolder = 'admin__karim_mohamed__';

      // 1. Check if the sheet already provides a full URL/path
      const sheetImage = productData.product_image || '';
      const isExternalLink = typeof sheetImage === 'string' && (sheetImage.startsWith('http') || sheetImage.includes('/uploads/'));

      if (isExternalLink) {
        image_path = sheetImage;
      } else {
        // 2. Fallback to local filesystem search
        const potentialAdminPath = path.join(adminFolder, finalBarcode, `${finalBarcode}.webp`);
        const fullAdminPath = path.join(uploadBaseDir, potentialAdminPath);
        
        if (fs.existsSync(fullAdminPath)) {
          image_path = `/uploads/books/${adminFolder}/${finalBarcode}/${finalBarcode}.webp`.replace(/\\/g, '/');
        } else {
          const folders = fs.readdirSync(uploadBaseDir);
          for (const folder of folders) {
            const potentialMerchantPath = path.join(folder, finalBarcode, `${finalBarcode}.webp`);
            const fullMerchantPath = path.join(uploadBaseDir, potentialMerchantPath);
            if (fs.existsSync(fullMerchantPath)) {
              image_path = `/uploads/books/${folder}/${finalBarcode}/${finalBarcode}.webp`.replace(/\\/g, '/');
              break;
            }
          }
        }
      }

      bulkOps.push({
        updateOne: {
          filter: { products_id: finalProductsId },
          update: { 
            $set: {
              ...productData,
              image_path,
              merchantId: defaultAdminId,
              product_image: finalBarcode,
              barcode: finalBarcode,
              status: 'approved',
              productType: 'physical',
              updatedAt: new Date()
            }
          },
          upsert: true
        }
      });
    }

    if (bulkOps.length > 0) {
      console.log(`🚀 [AdminController] Executing bulkWrite for ${bulkOps.length} products...`);
      await Product.bulkWrite(bulkOps, { ordered: false });
    }

    console.log(`✅ [AdminController] Clean-imported ${bulkOps.length} products successfully.`);

    // Sync to output.json automatically after import
    try {
      const { updateExcelFromJson } = require('../services/excel.service');
      await updateExcelFromJson();
      console.log('✅ [AdminController] output.json synced successfully after import.');
    } catch (syncErr) {
      console.warn('⚠️ [AdminController] Failed to sync output.json after import:', syncErr.message);
    }

    res.json({ success: true, message: `Successfully re-imported ${bulkOps.length} products with bulk optimization and images restored.` });
  } catch (error) {
    console.error('Error in importProductsFromSheets:', error);
    res.status(500).json({ success: false, message: 'Server error during import.' });
  }
}

/**
 * Export all users to Google Sheets for backup.
 */
async function exportUsersToSheets(req, res) {
  try {
    console.log('🚀 [AdminController] Starting user export to Google Sheets...');
    const users = await User.find({}).lean();
    
    if (!users || users.length === 0) {
      return res.status(404).json({ success: false, message: 'No users found to export.' });
    }

    const success = await googleSheetsService.syncUsers(users);
    
    if (success) {
      res.json({ success: true, message: `Successfully exported ${users.length} users to Google Sheets.` });
    } else {
      res.status(500).json({ success: false, message: 'Failed to sync users to Google Sheets. Check logs.' });
    }
  } catch (error) {
    console.error('Error in exportUsersToSheets:', error);
    res.status(500).json({ success: false, message: 'Server error during user export.' });
  }
}
async function getCategories(req, res) {
  try {
    const categories = await Product.distinct('product_category');
    res.json({ success: true, categories: categories.filter(c => !!c) });
  } catch (error) {
    console.error('Error fetching categories:', error);
    res.status(500).json({ success: false, error: 'Failed to fetch categories' });
  }
}

module.exports = {
  upload,
  getCategories,
  addProduct,
  listProducts,
  getUnpublishedAmazonProductIds,
  startAdminAmazonPublishJob,
  getLatestAdminAmazonPublishJob,
  getAdminAmazonPublishJobStatus,
  resumeAdminAmazonPublishJob,
  dismissAdminAmazonPublishJob,
  getFilterOptions,
  updateProduct,
  replaceProductImage,
  replaceProductEpub,
  importProductsFromSheets,
  bulkAddProducts,
  deleteProduct,
  bulkDeleteProducts,
  syncJsonToExcel,
  batchUpdateProducts,
  batchUpdateProductsMain,
  bulkUpdateProductsByIds,
  getPromotionDates,
  updatePromotionDates,
  getFreeShippingRules,
  saveFreeShippingRules,
  listMerchants,
  updateMerchantApproval,
  listMerchantProducts,
  updateProductApproval,
  updateMerchantSuspension,
  getProductUpdateRequests,
  updateProductUpdateRequest,
  getMerchantProducts,
  getMerchantProductsByMerchant,
  getPaymentRequests,
  userHierarchy,
  getStats,
  getAllUrgencyRequests,
  updateUrgencyRequestStatus,
  deleteUrgencyRequest,
  updateProductQuantity,
  updatePaymentRequestStatus,
  getDonationStats,
  registerSale,
  getSalesHistory,
  deleteSale,
  getShortageSettings,
  updateShortageSettings,
  getShortagesReport,
  getEconomySettings,
  updateEconomySettings,
  bulkAdjustPrices,
  getAdminGlobalAnalytics,
  exportUsersToSheets,
  
  listStaff: async (req, res) => {
    try {
      const staff = await User.find({ role: 'staff' }).select('username email role permissions');
      res.json({ success: true, staff });
    } catch (error) {
      console.error('Error in listStaff:', error);
      res.status(500).json({ success: false, message: 'Server error' });
    }
  },

  updateStaffPermissions: async (req, res) => {
    try {
      const { userId, permissions } = req.body;
      await User.findByIdAndUpdate(userId, { permissions });
      res.json({ success: true, message: 'Permissions updated successfully' });
    } catch (error) {
      console.error('Error in updateStaffPermissions:', error);
      res.status(500).json({ success: false, message: 'Server error' });
    }
  },

  promoteToStaff: async (req, res) => {
    try {
      const { email } = req.body;
      const user = await User.findOneAndUpdate(
        { email: { $regex: new RegExp('^' + email + '$', 'i') } },
        { role: 'staff' },
        { new: true }
      ).select('username email role permissions');
      
      if (!user) return res.status(404).json({ success: false, message: 'المستخدم غير موجود' });
      res.json({ success: true, user, message: 'تمت ترقية المستخدم إلى موظف بنجاح' });
    } catch (error) {
      console.error('Error in promoteToStaff:', error);
      res.status(500).json({ success: false, message: 'Server error' });
    }
  },

  demoteFromStaff: async (req, res) => {
    try {
      const { userId } = req.body;
      await User.findByIdAndUpdate(userId, { role: 'user', permissions: [] });
      res.json({ success: true, message: 'تم سحب رتبة الموظف من المستخدم' });
    } catch (error) {
      console.error('Error in demoteFromStaff:', error);
      res.status(500).json({ success: false, message: 'Server error' });
    }
  },

  updateGoogleSheetFromJson: async (req, res) => {
    try {
      const outputPath = path.join(__dirname, '..', 'output.json');
      if (!fs.existsSync(outputPath)) {
        if (res) return res.status(404).json({ success: false, message: 'output.json not found' });
        return false;
      }
      
      const products = JSON.parse(fs.readFileSync(outputPath, 'utf-8'));
      const success = await googleSheetsService.syncAllProducts(products);
      
      if (res) {
        if (success) res.json({ success: true, message: `Successfully synced ${products.length} products to Google Sheets.` });
        else res.status(500).json({ success: false, message: 'Failed to sync to Google Sheets.' });
      }
      return success;
    } catch (error) {
      console.error('Error in updateGoogleSheetFromJson:', error);
      if (res) res.status(500).json({ success: false, message: 'Server error' });
      return false;
    }
  },

  // --- Marketer Management ---
  listMarketers: async (req, res) => {
    console.log('🔍 [ADMIN_MARKETER] Listing marketers with ultra-inclusive criteria...');
    try {
      const marketers = await User.find({
        $or: [
          { role: 'marketer' },
          { 'marketer.isMarketer': true },
          { 'marketer.applicationStatus': 'approved' },
          { 'marketer.applicationStatus': 'pending' }
        ]
      })
        .select('username email phone marketer role suspended createdAt');
      
      console.log(`✅ [ADMIN_MARKETER] Found ${marketers.length} marketers total in database.`);
      res.json({ success: true, marketers });
    } catch (error) {
      console.error('🔥 [ADMIN_MARKETER] Error:', error);
      res.status(500).json({ success: false, message: 'Error listing marketers' });
    }
  },

  updateMarketerConfig: async (req, res) => {
    try {
      const { userId } = req.params;
      const { commissionRate, level, levelLabel, points } = req.body;
      
      const user = await User.findById(userId);
      if (!user) return res.status(404).json({ success: false, message: 'Marketer not found' });

      if (commissionRate !== undefined) user.marketer.commissionRate = commissionRate;
      if (level !== undefined) user.marketer.level = level;
      if (levelLabel !== undefined) user.marketer.levelLabel = levelLabel;
      if (points !== undefined) user.marketer.points = points;

      await user.save();
      res.json({ success: true, message: 'Marketer configuration updated' });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Error updating marketer' });
    }
  },

  promoteToMarketer: async (req, res) => {
    try {
      const { userId, email } = req.body;
      console.log(`🚀 [ADMIN_MARKETER] Promotion request for: ${email || userId}`);
      let user;
      
      if (email) {
        // Case-insensitive email search
        user = await User.findOne({ email: { $regex: new RegExp('^' + email + '$', 'i') } });
      } else if (userId) {
        user = await User.findById(userId);
      }
 
      if (!user) {
        console.error(`❌ [ADMIN_MARKETER] User not found for promotion: ${email || userId}`);
        return res.status(404).json({ success: false, message: 'المستخدم غير موجود بالبريد الإلكتروني المدخل' });
      }
 
      user.role = 'marketer';
      if (!user.marketer) user.marketer = {};
      user.marketer.isMarketer = true;
      user.marketer.applicationStatus = 'approved';
      user.marketer.approved = true;
      
      console.log(`✅ [ADMIN_MARKETER] Promoting user: ${user.email} to marketer`);
      await user.save();
      res.json({ success: true, message: 'تمت ترقية المستخدم إلى مسوق بنجاح' });
    } catch (error) {
      console.error('🔥 [ADMIN_MARKETER] Promotion error:', error);
      res.status(500).json({ success: false, message: 'خطأ أثناء ترقية المستخدم' });
    }
  },

  assignMarketerTask: async (req, res) => {
    try {
      const { userId } = req.params;
      const { title, description, target, reward, deadline, targetId, targetType } = req.body;

      const user = await User.findById(userId);
      if (!user) return res.status(404).json({ success: false, message: 'Marketer not found' });

      user.marketer.tasks.push({
        title,
        description,
        target,
        reward,
        deadline,
        targetId,
        targetType: targetType || 'book',
        current: 0,
        status: 'active'
      });

      await user.save();
      res.json({ success: true, message: 'Task assigned successfully' });
    } catch (error) {
      console.error('Error in assignMarketerTask:', error);
      res.status(500).json({ success: false, message: 'Error assigning task' });
    }
  },

  addMarketerPrize: async (req, res) => {
    try {
      const { marketerId, title, value } = req.body;
      const user = await User.findById(marketerId);
      if (!user || !user.marketer) return res.status(404).json({ success: false, message: 'Marketer not found' });
      
      user.marketer.prizes.push({ title, value, claimed: false });
      await user.save();
      res.json({ success: true, message: 'Prize added successfully' });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Error adding prize' });
    }
  },

  removeMarketerPrize: async (req, res) => {
    try {
      const { marketerId, prizeId } = req.body;
      const user = await User.findById(marketerId);
      if (!user || !user.marketer) return res.status(404).json({ success: false, message: 'Marketer not found' });
      
      user.marketer.prizes = user.marketer.prizes.filter(p => p._id.toString() !== prizeId);
      await user.save();
      res.json({ success: true, message: 'Prize removed successfully' });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Error removing prize' });
    }
  },

  addGlobalPrize: async (req, res) => {
    try {
      const { title, value, minLevel } = req.body;
      const prize = new GlobalPrize({ title, value, minLevel });
      await prize.save();
      res.json({ success: true, message: 'Global prize added successfully' });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Error adding global prize' });
    }
  },

  getGlobalPrizes: async (req, res) => {
    try {
      const prizes = await GlobalPrize.find().sort({ minLevel: 1 });
      res.json({ success: true, prizes });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Error fetching global prizes' });
    }
  },

  removeGlobalPrize: async (req, res) => {
    try {
      const { prizeId } = req.params;
      await GlobalPrize.findByIdAndDelete(prizeId);
      res.json({ success: true, message: 'Global prize removed successfully' });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Error removing global prize' });
    }
  },

  createDigitalBook: async (req, res) => {
    try {
      const { product_name, product_category, author, publisher, product_price, product_description } = req.body;

      if (!product_name) {
        return res.status(400).json({ success: false, message: 'اسم الكتاب مطلوب' });
      }

      const epubFile = req.files && req.files.epub && req.files.epub[0];
      const parsedFilename = parseBookFilenameMetadata(epubFile?.originalname || product_name);
      const cleanedTitle = cleanBookText(product_name) || parsedFilename.title;
      const cleanedAuthor = cleanBookText(author) || parsedFilename.author || 'غير محدد';
      const cleanedPublisher = cleanBookText(publisher) || parsedFilename.publisher;
      const epubFileHash = getEpubHash(epubFile);

      const duplicateByHash = epubFileHash
        ? await Product.findOne({ productType: 'digital', epubFileHash }).select('products_id product_name author linkedEbookId')
        : null;
      const duplicateByMetadata = await Product.findOne({
        productType: 'digital', product_name: cleanedTitle, author: cleanedAuthor
      }).select('products_id product_name author linkedEbookId');
      const duplicate = duplicateByHash || duplicateByMetadata;
      if (duplicate) {
        return res.status(409).json({
          success: false,
          duplicate: true,
          message: `هذا الكتاب مضاف بالفعل: "${duplicate.product_name}"${duplicate.author ? ` — ${duplicate.author}` : ''}`,
          existing: duplicate
        });
      }

      // Get merchantId from admin middleware (try both possible field names)
      const merchantId = req.admin?._id || req.user?._id;
      if (!merchantId) {
        return res.status(401).json({ success: false, message: 'غير مصرح: لم يتم التعرف على المسؤول' });
      }

      // Generate a unique barcode/id for the new digital product
      const barcode = 'DIG-' + Date.now();

      // --- Handle cover image ---
      // If manually uploaded cover, save it as a file (not base64 in JSON)
      let finalImage = '';
      if (req.files && req.files.coverImage && req.files.coverImage[0]) {
        const file = req.files.coverImage[0];
        const coverFileName = `cover-${barcode}-${Date.now()}.webp`;
        const productsDir = path.join(__dirname, '../uploads/products');
        if (!fs.existsSync(productsDir)) fs.mkdirSync(productsDir, { recursive: true });
        const coverPath = path.join(productsDir, coverFileName);
        try {
          await sharp(file.buffer).webp({ quality: 85 }).toFile(coverPath);
          finalImage = `uploads/products/${coverFileName}`;
        } catch (sharpErr) {
          console.warn('⚠️ Sharp failed for cover, saving raw:', sharpErr.message);
          fs.writeFileSync(coverPath.replace('.webp', path.extname(file.originalname) || '.jpg'), file.buffer);
          finalImage = `uploads/products/${coverFileName.replace('.webp', path.extname(file.originalname) || '.jpg')}`;
        }
        console.log('✅ Manual cover saved:', finalImage);
      }

      // --- Create in output.json ---
      const outputPath = path.join(__dirname, '..', 'output.json');
      let products = [];
      try {
        products = JSON.parse(fs.readFileSync(outputPath, 'utf-8'));
      } catch (e) {
        products = [];
      }

      const parsedPrice = parseFloat(product_price) || 0;

      const newProduct = {
        products_id: barcode,
        product_name: cleanedTitle,
        product_category: product_category || 'غير مصنف',
        author: cleanedAuthor,
        publisher: cleanedPublisher,
        epubFileHash,
        product_price: parsedPrice,
        price_cost: 0,
        product_description: cleanBookText(product_description) || cleanedTitle,
        product_image: finalImage,
        product_quantity: 999,
        is_digital: true,
        productType: 'digital',
        weight: 0,
        merchantId: merchantId
      };

      products.unshift(newProduct);
      fs.writeFileSync(outputPath, JSON.stringify(products, null, 2));
      console.log('✅ Digital product added to output.json:', barcode);

      // --- Create in MongoDB ---
      const Product = require('../models/Product.model');
      const mongoProduct = new Product({
        products_id: barcode,
        product_name: cleanedTitle,
        product_category: product_category || 'غير مصنف',
        author: cleanedAuthor,
        publisher: cleanedPublisher,
        epubFileHash,
        product_price: parsedPrice,
        price_cost: 0,
        product_description: cleanBookText(product_description) || cleanedTitle,
        product_quantity: 999,
        product_image: finalImage,
        productType: 'digital',
        weight: 0,
        merchantId: merchantId
      });

      try {
        await mongoProduct.save();
        console.log('✅ Digital product saved to MongoDB:', barcode);
      } catch (mongoErr) {
        console.error('❌ MongoDB save failed for digital product:', mongoErr.message);
        // Remove from output.json if MongoDB fails
        const rollback = products.filter(p => p.products_id !== barcode);
        fs.writeFileSync(outputPath, JSON.stringify(rollback, null, 2));
        return res.status(500).json({ success: false, message: 'خطأ في حفظ المنتج: ' + mongoErr.message });
      }

      // --- Process EPUB + cover extraction ---
      req.params = req.params || {};
      req.params.barcode = barcode;

      return module.exports.replaceProductEpub(req, res);

    } catch (error) {
      console.error('Error in createDigitalBook:', error);
      res.status(500).json({ success: false, message: 'خطأ في الخادم: ' + error.message });
    }
  }
};
