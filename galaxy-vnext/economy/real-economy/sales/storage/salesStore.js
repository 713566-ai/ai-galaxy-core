'use strict';

const fs = require('fs');
const path = require('path');
const { err } = require('../../../../kernel/errors');
const { validateCustomerProfile } = require('../contracts/customerSchema');
const { validateCatalogItem } = require('../contracts/catalogSchema');
const { validateLead } = require('../contracts/leadSchema');
const { validateOrder } = require('../contracts/orderSchema');
const { validateSalesEvent } = require('../contracts/salesEventSchema');

const SALES_STORE_FILES = Object.freeze({
  customers: 'customers.json',
  leads: 'leads.json',
  catalog: 'catalog.json',
  strategies: 'strategies.json',
  campaigns: 'campaigns.json',
  communications: 'communications.json',
  proposals: 'proposals.json',
  orders: 'orders.json',
  fulfillment: 'fulfillment.json',
  salesEvents: 'sales-events.json',
  analytics: 'analytics.json',
});

class SalesStore {
  constructor(config, deps = {}) {
    this.config = config;
    this.fs = deps.fsAdapter || fs;
    this._loaded = false;
    this._corruptedSkipped = 0;
    this._data = {
      customers: new Map(),
      leads: new Map(),
      catalog: new Map(),
      strategies: new Map(),
      campaigns: new Map(),
      communications: new Map(),
      proposals: new Map(),
      orders: new Map(),
      fulfillment: new Map(),
      salesEvents: [],
      analytics: null,
    };
  }

  _filePath(key) {
    return path.join(this.config.dataDir, SALES_STORE_FILES[key]);
  }

  _loadArray(key, validator) {
    const fp = this._filePath(key);
    if (!this.fs.existsSync(fp)) return [];
    let parsed;
    try {
      parsed = JSON.parse(this.fs.readFileSync(fp, 'utf8'));
    } catch (_) {
      this._corruptedSkipped += 1;
      return [];
    }
    if (!parsed || !Array.isArray(parsed.records)) {
      this._corruptedSkipped += 1;
      return [];
    }
    const out = [];
    for (const r of parsed.records) {
      try {
        if (validator) validator(r);
        out.push(r);
      } catch (_) {
        this._corruptedSkipped += 1;
      }
    }
    return out;
  }

  load() {
    this._corruptedSkipped = 0;
    for (const k of Object.keys(this._data)) {
      if (this._data[k] instanceof Map) this._data[k].clear();
    }
    this._data.salesEvents = [];
    this._data.analytics = null;

    for (const c of this._loadArray('customers', validateCustomerProfile).slice(0, this.config.maxCustomers)) {
      this._data.customers.set(c.customerId, c);
    }
    for (const l of this._loadArray('leads', validateLead).slice(0, this.config.maxLeads)) {
      this._data.leads.set(l.leadId, l);
    }
    for (const cat of this._loadArray('catalog', validateCatalogItem).slice(0, this.config.maxCatalogItems)) {
      this._data.catalog.set(cat.catalogItemId, cat);
    }
    for (const s of this._loadArray('strategies').slice(0, this.config.maxStrategies)) {
      if (s && s.strategyId) this._data.strategies.set(s.strategyId, s);
    }
    for (const cmp of this._loadArray('campaigns').slice(0, this.config.maxCampaigns)) {
      if (cmp && cmp.campaignId) this._data.campaigns.set(cmp.campaignId, cmp);
    }
    for (const cm of this._loadArray('communications').slice(0, this.config.maxCommunications)) {
      if (cm && cm.communicationId) this._data.communications.set(cm.communicationId, cm);
    }
    for (const p of this._loadArray('proposals').slice(0, this.config.maxProposals)) {
      if (p && p.proposalId) this._data.proposals.set(p.proposalId, p);
    }
    for (const o of this._loadArray('orders', validateOrder).slice(0, this.config.maxOrders)) {
      this._data.orders.set(o.orderId, o);
    }
    for (const f of this._loadArray('fulfillment').slice(0, this.config.maxFulfillments)) {
      if (f && f.fulfillmentId) this._data.fulfillment.set(f.fulfillmentId, f);
    }
    this._data.salesEvents = this._loadArray('salesEvents', validateSalesEvent).slice(-this.config.maxEvents);

    const analyticsFp = this._filePath('analytics');
    if (this.fs.existsSync(analyticsFp)) {
      try {
        const a = JSON.parse(this.fs.readFileSync(analyticsFp, 'utf8'));
        if (a && typeof a === 'object') this._data.analytics = a.snapshot || null;
      } catch (_) {
        this._corruptedSkipped += 1;
      }
    }

    this._loaded = true;
    return this.stats();
  }

  _ensureLoaded() {
    if (!this._loaded) this.load();
  }

  _writeAtomic(key, bodyObj) {
    const fp = this._filePath(key);
    this.fs.mkdirSync(path.dirname(fp), { recursive: true });
    const payload = JSON.stringify(bodyObj, null, 2);
    if (Buffer.byteLength(payload, 'utf8') > this.config.maxStoreFileBytes) {
      throw err('limit.exceeded', `sales store file ${SALES_STORE_FILES[key]} exceeds maxStoreFileBytes`);
    }
    const tmp = `${fp}.${process.pid}.tmp`;
    try {
      this.fs.writeFileSync(tmp, payload, 'utf8');
      this.fs.renameSync(tmp, fp);
    } catch (e) {
      try { if (this.fs.existsSync(tmp)) this.fs.unlinkSync(tmp); } catch (_) {}
      throw err('storage.write_failed', `failed to persist ${SALES_STORE_FILES[key]}: ${e.message}`);
    }
  }

  _saveMap(key, idField) {
    const records = Array.from(this._data[key].values()).sort((a, b) => String(a[idField]).localeCompare(String(b[idField])));
    this._writeAtomic(key, { version: 1, records });
  }

  upsertCustomer(c) {
    this._ensureLoaded();
    validateCustomerProfile(c);
    if (!this._data.customers.has(c.customerId) && this._data.customers.size >= this.config.maxCustomers) {
      throw err('limit.exceeded', 'maxCustomers limit reached');
    }
    this._data.customers.set(c.customerId, c);
    this._saveMap('customers', 'customerId');
    return c;
  }
  getCustomer(id) { this._ensureLoaded(); return this._data.customers.get(id) || null; }
  listCustomers() { this._ensureLoaded(); return Array.from(this._data.customers.values()).sort((a, b) => a.customerId.localeCompare(b.customerId)); }

  upsertLead(l) {
    this._ensureLoaded();
    validateLead(l);
    if (!this._data.leads.has(l.leadId) && this._data.leads.size >= this.config.maxLeads) {
      throw err('limit.exceeded', 'maxLeads limit reached');
    }
    this._data.leads.set(l.leadId, l);
    this._saveMap('leads', 'leadId');
    return l;
  }
  getLead(id) { this._ensureLoaded(); return this._data.leads.get(id) || null; }
  listLeads() { this._ensureLoaded(); return Array.from(this._data.leads.values()).sort((a, b) => a.leadId.localeCompare(b.leadId)); }

  upsertCatalogItem(item) {
    this._ensureLoaded();
    validateCatalogItem(item);
    if (!this._data.catalog.has(item.catalogItemId) && this._data.catalog.size >= this.config.maxCatalogItems) {
      throw err('limit.exceeded', 'maxCatalogItems limit reached');
    }
    this._data.catalog.set(item.catalogItemId, item);
    this._saveMap('catalog', 'catalogItemId');
    return item;
  }
  getCatalogItem(id) { this._ensureLoaded(); return this._data.catalog.get(id) || null; }
  listCatalog() { this._ensureLoaded(); return Array.from(this._data.catalog.values()).sort((a, b) => a.catalogItemId.localeCompare(b.catalogItemId)); }

  upsertStrategy(s) {
    this._ensureLoaded();
    if (!this._data.strategies.has(s.strategyId) && this._data.strategies.size >= this.config.maxStrategies) {
      throw err('limit.exceeded', 'maxStrategies limit reached');
    }
    this._data.strategies.set(s.strategyId, s);
    this._saveMap('strategies', 'strategyId');
    return s;
  }
  listStrategies() { this._ensureLoaded(); return Array.from(this._data.strategies.values()).sort((a, b) => a.strategyId.localeCompare(b.strategyId)); }

  upsertProposal(p) {
    this._ensureLoaded();
    if (!this._data.proposals.has(p.proposalId) && this._data.proposals.size >= this.config.maxProposals) {
      throw err('limit.exceeded', 'maxProposals limit reached');
    }
    this._data.proposals.set(p.proposalId, p);
    this._saveMap('proposals', 'proposalId');
    return p;
  }
  getProposal(id) { this._ensureLoaded(); return this._data.proposals.get(id) || null; }
  listProposals() { this._ensureLoaded(); return Array.from(this._data.proposals.values()).sort((a, b) => a.proposalId.localeCompare(b.proposalId)); }

  upsertCommunication(cm) {
    this._ensureLoaded();
    if (!this._data.communications.has(cm.communicationId) && this._data.communications.size >= this.config.maxCommunications) {
      throw err('limit.exceeded', 'maxCommunications limit reached');
    }
    this._data.communications.set(cm.communicationId, cm);
    this._saveMap('communications', 'communicationId');
    return cm;
  }
  getCommunication(id) { this._ensureLoaded(); return this._data.communications.get(id) || null; }
  listCommunications() { this._ensureLoaded(); return Array.from(this._data.communications.values()).sort((a, b) => a.communicationId.localeCompare(b.communicationId)); }

  upsertOrder(o) {
    this._ensureLoaded();
    validateOrder(o);
    if (!this._data.orders.has(o.orderId) && this._data.orders.size >= this.config.maxOrders) {
      throw err('limit.exceeded', 'maxOrders limit reached');
    }
    this._data.orders.set(o.orderId, o);
    this._saveMap('orders', 'orderId');
    return o;
  }
  getOrder(id) { this._ensureLoaded(); return this._data.orders.get(id) || null; }
  listOrders() { this._ensureLoaded(); return Array.from(this._data.orders.values()).sort((a, b) => a.orderId.localeCompare(b.orderId)); }

  upsertFulfillment(f) {
    this._ensureLoaded();
    if (!this._data.fulfillment.has(f.fulfillmentId) && this._data.fulfillment.size >= this.config.maxFulfillments) {
      throw err('limit.exceeded', 'maxFulfillments limit reached');
    }
    this._data.fulfillment.set(f.fulfillmentId, f);
    this._saveMap('fulfillment', 'fulfillmentId');
    return f;
  }
  getFulfillment(id) { this._ensureLoaded(); return this._data.fulfillment.get(id) || null; }
  listFulfillments() { this._ensureLoaded(); return Array.from(this._data.fulfillment.values()).sort((a, b) => a.fulfillmentId.localeCompare(b.fulfillmentId)); }

  appendEvent(evt) {
    this._ensureLoaded();
    const record = {
      eventId: evt.eventId || `sevt_${this._data.salesEvents.length + 1}`,
      timestamp: evt.timestamp || new Date().toISOString(),
      kind: evt.kind,
      details: evt.details || {},
    };
    validateSalesEvent(record);
    this._data.salesEvents.push(record);
    if (this._data.salesEvents.length > this.config.maxEvents) {
      this._data.salesEvents = this._data.salesEvents.slice(-this.config.maxEvents);
    }
    this._writeAtomic('salesEvents', { version: 1, records: this._data.salesEvents });
    return record;
  }

  saveAnalyticsSnapshot(snapshot) {
    this._ensureLoaded();
    this._data.analytics = snapshot;
    this._writeAtomic('analytics', { version: 1, snapshot });
    return snapshot;
  }

  stats() {
    this._ensureLoaded();
    return {
      customersCount: this._data.customers.size,
      leadsCount: this._data.leads.size,
      catalogCount: this._data.catalog.size,
      strategiesCount: this._data.strategies.size,
      communicationsCount: this._data.communications.size,
      proposalsCount: this._data.proposals.size,
      ordersCount: this._data.orders.size,
      fulfillmentCount: this._data.fulfillment.size,
      eventsCount: this._data.salesEvents.length,
      corruptedSkipped: this._corruptedSkipped,
    };
  }
}

module.exports = { SalesStore, SALES_STORE_FILES };
