'use strict';

const { err } = require('../../../../kernel/errors');

const ALLOWED_SALES_OPERATIONS = Object.freeze(new Set([
  'sales.status',
  'sales.discover_local',
  'sales.customer_upsert',
  'sales.customer_score',
  'sales.catalog_sync',
  'sales.strategy_plan',
  'sales.lead_manage',
  'sales.proposal_draft',
  'sales.communication_draft',
  'sales.communication_send',
  'sales.order_create',
  'sales.order_transition',
  'sales.fulfillment',
  'sales.analytics',
  'sales.finance_sync',
  'sales.learning_feedback',
]));

const FORBIDDEN_SALES_OPERATIONS = Object.freeze(new Set([
  'sales.publish_external',
  'sales.mass_outreach',
  'sales.payment_accept_real',
  'sales.bank_transfer',
  'sales.auto_spend',
  'sales.set_externally_verified',
  'sales.scrape_unauthorized',
]));

function assertSalesOperationAllowed(operation, config, options = {}) {
  if (FORBIDDEN_SALES_OPERATIONS.has(operation)) {
    throw err('policy.forbidden', `operation ${operation} is forbidden in Stage 6.3 Autonomous Sales`);
  }
  if (!ALLOWED_SALES_OPERATIONS.has(operation)) {
    throw err('policy.forbidden', `unrecognized sales operation: ${operation}`);
  }
  if (config.emergencyStopExternal === true && (operation === 'sales.communication_send' || options.external === true)) {
    throw err('policy.emergency_stop', 'external sales actions halted by emergencyStopExternal');
  }
  if (operation === 'sales.communication_send') {
    if (config.communicationMode === 'DRAFT_ONLY' || config.externalSendAllowed !== true) {
      throw err('policy.forbidden', 'external message sending blocked in DRAFT_ONLY mode');
    }
    if (!options.ownerConfirmed) {
      throw err('policy.forbidden', 'external message sending requires explicit owner confirmation');
    }
    const adapterId = String(options.adapterId || '');
    if (!adapterId || !config.allowedChannelAdapters.includes(adapterId)) {
      throw err('policy.forbidden', `channel adapter ${adapterId || '<none>'} is not in allowedChannelAdapters`);
    }
  }
  if (options.massCampaign === true) {
    throw err('policy.forbidden', 'unsolicited mass outreach campaigns are forbidden');
  }
  if (options.publishExternal === true) {
    throw err('policy.forbidden', 'external product publication is forbidden in Stage 6.3');
  }
  if (options.evidenceStatus === 'externally_verified' || options.acceptRealPayment === true) {
    throw err('policy.forbidden', 'accepting real payments or setting externally_verified is forbidden in Stage 6.3');
  }
  return true;
}

module.exports = {
  ALLOWED_SALES_OPERATIONS,
  FORBIDDEN_SALES_OPERATIONS,
  assertSalesOperationAllowed,
};
