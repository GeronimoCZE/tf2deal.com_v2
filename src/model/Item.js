import mongoose from "mongoose";

// create db_index in format: ''
const Instance = mongoose.Schema({
    index: {
        type: Number,
        required: true
    },
    status: { // 1 = active, 0 = inactive 
        type: Number,
        required: true
    },
    bptf_data: {
        type: Object,
        default: {
            sellorders: 0,
            buyorders: 0,
            lowest_sell: "0",
            highest_buy: "0",
            quicksell: null,
            listable: false,
            price: "0",
            key_price: "0",
            priced: 0,
            update_key_price: 0,
            quicksell: null
        }
    },
    bptf_listings: {
        type: Object,
        default: {
            active: false,
            sellorders: [],
            buyorders: []
        }
    },
    bp_sku: { type: String },
    steam_sku: { type: String },
    nameid: { type: String, default: 'false' },
    name: { type: String }, // default name (sug name) => use to find similar items
    qualityID: { type: String },
    grade: { type: String, default: 'false'},
    // the item's TF2 collection ("Concealed Killer Collection"), written by item_manager (its services/collections.js);
    // the item page lists the collection (service/item_lists.js collection). Named so because `collection` is taken in mongoose.
    item_collection: { type: String },
    effectID: { type: Number },
    defindex: { type: Array }, // array 
    priceindex: { type: Number, default: 0 },
    craftable: { type: String },
    type: { type: String }, // string
    classes: { type: Array, default: [] }, // string
    buy: {
        type: Number,
        default: 0
    },
    sell: {
        type: Number,
        default: 0
    }, 
    stock: {
        type: Object,
        default: {
            cur: 0,
            limit: 1,
            items: []
        }
    }, /* global for all ks-versions (every ks has it's limitations) */
    // used for weapons in form { ks_tier, kt, bp_sku, buy, sell, stock, limit, trade_history }. item_manager prices each tier
    // of a weapon (not skins) from its own backpack.tf listings as an item of its own and adds source ('bptf' = from its
    // listings, 'kit' / 'tier median' = the kit estimate), listable, buyorders, sellorders, priced, price_history
    // (service/item_lists.js ks_items)
    killstreak: {
        type: Array,
        default: []
    },
    // a Professional Killstreak Kit / Kit Fabricator's combo prices, written by item_manager: the bad sheen + killstreaker
    // combos and their lower price { low_end_sell, low_end_buy, bad_combos: ["VV+CD", ...] } and the top tier / primary
    // weapon premium { top_combos: ["TS+FH", ...], top_combo_sell, good_combo_sell } (a weapon's Professional Killstreak
    // tier carries the same fields in its killstreak entry; public/js/plugins/ks_combos.js, docs/KS_COMBOS.md)
    combo_price: {
        type: Object
    },
    // what the bots sold, one entry per day: [{ date: "YYYY-MM-DD", volume, sell, key_price }], written by item_manager
    // (services/tradeHistory.js) after each UTC day; each killstreak tier has its own. The item page draws it (sales_chart.js).
    trade_history: {
        type: Array,
        default: []
    },
    // a price set by hand in the admin panel (Bot manager → Prices, service/manual_prices.js): { locked, buy, sell, keys, ref,
    // buy_keys, buy_ref, at, by }; while locked, item_manager doesn't price the item
    manual_price: {
        type: Object
    },
    price_history: { 
        type: Array,
        default: []
    },
    image: {
        type: String,
        required: true
    },
    image_large:{
        type: String,
        required: true
    },
    image_missing: {
        type: Boolean,
        required: true
    },
    updated: {
        type: Number,
        required: true
    },
    created: {
        type: Number,
        required: true
    }
})

Instance.index({ bp_sku: 1 });
Instance.index({ 'stock.items.a': 1 }); // direct buy links look items up by assetid (service/buy_link.js)

export const item_model = mongoose.model('item_instances', Instance);    