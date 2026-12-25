const mongoose = require('mongoose');

const systemSettingsSchema = mongoose.Schema({
    gamification: {
        loginPoints: { type: Number, default: 10 },
        readingPointsPerMinute: { type: Number, default: 1 },
        referralPoints: { type: Number, default: 50 },
        streakBonus7Days: { type: Number, default: 100 },
        streakBonus30Days: { type: Number, default: 500 },
        reviewPoints: { type: Number, default: 20 }
    },
    quranPoints: {
        VERSE_MEMORIZED: { type: Number, default: 5 },
        PAGE_COMPLETE: { type: Number, default: 10 },
        HIZB_COMPLETE: { type: Number, default: 50 },
        JUZ_COMPLETE: { type: Number, default: 100 },
        DAILY_STREAK: { type: Number, default: 20 },
        KHATMA_COMPLETE: { type: Number, default: 1000 },
        REVISION_PAGE_COMPLETE: { type: Number, default: 5 },
        REVISION_VERSE_COMPLETE: { type: Number, default: 2 }
    },
    economy: {
        coinExchangeRate: { type: Number, default: 50 }, // For Store/EPUB
        quranPointsPerEGP: { type: Number, default: 500 }, // For Quran
        quranMinConversionPoints: { type: Number, default: 5 },
        minimumWithdrawal: { type: Number, default: 500 },
        dynamicOfferProfitMargin: { type: Number, default: 50 }
    },
    amazon: {
        priceIncreasePercentage: { type: Number, default: 20 }, // Percentage to increase price for Amazon listings
        marketplaceId: { type: String, default: 'ARBP9OOSHTCHU' },
        region: { type: String, default: 'eu' }
    },
    subscription: {
        monthlyPrice: { type: Number, default: 50 },
        yearlyPrice: { type: Number, default: 500 },
        globalFreeReading: {
            enabled: { type: Boolean, default: false },
            endDate: { type: Date, default: null }
        }
    },
    notificationSchedules: {
        streakSaver: { hour: { type: Number, default: 20 }, minute: { type: Number, default: 0 } },
        dailyReward: { hour: { type: Number, default: 9 }, minute: { type: Number, default: 0 } },
        dailyWisdom: { hour: { type: Number, default: 14 }, minute: { type: Number, default: 0 } }
    },
    printing: {
        paperTypes: [{
            name: { type: String, required: true }, // A4, A3, etc.
            prices: {
                white: { type: Number, default: 0 },
                yellow: { type: Number, default: 0 },
                creamy: { type: Number, default: 0 }
            }
        }],
        printers: [{
            name: { type: String, required: true },
            inkPriceColor: { type: Number, default: 0 }, // Cost of full color set
            inkPriceBW: { type: Number, default: 0 },    // Cost of black ink
            pageYieldColor: { type: Number, default: 0 }, // Pages per 100% color
            pageYieldBW: { type: Number, default: 0 },    // Pages per 100% BW
            inkLevels: {
                black: { type: Number, default: 100 },
                cyan: { type: Number, default: 100 },
                magenta: { type: Number, default: 100 },
                yellow: { type: Number, default: 100 }
            },
            lastUpdatedPages: { type: Number, default: 0 }
        }],
        coverPrices: {
            soft: { type: Number, default: 25.0 },
            hard: { type: Number, default: 60.0 },
            luxuryLeather: { type: Number, default: 100.0 }
        }
    },
    maintenanceMode: { type: Boolean, default: false },
    bourseConfig: {
        isActive: { type: Boolean, default: false },
        netProfitMargin: { type: Number, default: 10 },
        freeGiftThreshold: { type: Number, default: 1000 },
        allowedCategories: [{ type: String }],
        booksPerSlot: { type: Number, default: 8 },
        includeMerchantProducts: { type: Boolean, default: false },
        allowPublisherUpload: { type: Boolean, default: true }
    },
    shortageSettings: {
        threshold: { type: Number, default: 10 },
        categories: [{ type: String }],
        includeSuggestions: { type: Boolean, default: false },
        defaultOrderQuantity: { type: Number, default: 1 },
        orderQuantities: { type: Map, of: Number, default: {} } // products_id -> quantity
    },
    heroConfig: {
        mode: { type: String, enum: ['slider', 'scrolling'], default: 'scrolling' },
        columnCount: { type: Number, default: 4 },
        scrollingSpeed: { type: String, default: 'fast' } // 'slow', 'medium', 'fast'
    },
    homeContent: {
        enabled: { type: Boolean, default: true },
        founderName: { type: String, default: 'كريم محمد السعيد' },
        founderBio: { type: String, default: '' },
        founderImage: { type: String, default: '' },
        headlinePre: { type: String, default: 'تـم تنفيـذ أكثر من' },
        subHeadline: { type: String, default: 'طلبًا بنجاح' },
        tagline: { type: String, default: 'نفخر بثقـة آلاف العملاء في' },
        useLiveStats: { type: Boolean, default: true },
        statsOverride: {
            orders: { type: Number, default: 0 },
            products: { type: Number, default: 0 },
            customers: { type: Number, default: 0 },
            rating: { type: Number, default: 0 },
            since: { type: Number, default: 0 }
        }
    }
}, { timestamps: true });

// Prevent multiple settings documents - Singleton Pattern
systemSettingsSchema.statics.getInstance = async function () {
    const settings = await this.findOne();
    if (settings) return settings;
    return await this.create({});
};

module.exports = mongoose.model('SystemSettings', systemSettingsSchema);
