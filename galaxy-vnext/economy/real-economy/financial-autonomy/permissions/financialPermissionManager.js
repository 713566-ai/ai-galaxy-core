'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');
const { PERMISSION_LEVELS, levelIndex } = require('../contracts/permissionSchema');
const { assertAutonomySafety } = require('../safety/autonomySafetyPolicy');

class FinancialPermissionManager {
  constructor({ config, store }) {
    this.config = config;
    this.store = store;
  }

  grantPermission(input = {}, options = {}) {
    assertAutonomySafety(this.config, 'permission.grant', { ...options, isWrite: true });
    if (options.ownerApproved !== true) {
      throw err('auth.forbidden', 'permission grant requires explicit ownerApproved=true (cannot self-escalate)');
    }
    const maxLevel = input.maxLevel || 'APPROVE_LOCAL';
    if (!PERMISSION_LEVELS.includes(maxLevel)) {
      throw err('validation.invalid', `invalid permission level: ${maxLevel}`);
    }
    const grantId = input.grantId || `perm_${crypto.createHash('sha256').update(`${input.actorId || 'actor'}:${maxLevel}:${Date.now()}`).digest('hex').slice(0, 10)}`;
    const grant = {
      grantId,
      actorId: String(input.actorId || 'galaxy_finance_agent'),
      maxLevel,
      allowedScopes: Array.isArray(input.allowedScopes) ? input.allowedScopes : ['budget', 'transaction_local', 'allocation'],
      currency: input.currency || this.config.defaultCurrency,
      singleOpLimitMinor: Number.isSafeInteger(input.singleOpLimitMinor) ? input.singleOpLimitMinor : this.config.singleOpLimitMinor,
      dailyLimitMinor: Number.isSafeInteger(input.dailyLimitMinor) ? input.dailyLimitMinor : this.config.dailyLimitMinor,
      monthlyLimitMinor: Number.isSafeInteger(input.monthlyLimitMinor) ? input.monthlyLimitMinor : this.config.monthlyLimitMinor,
      spentTodayMinor: 0,
      spentMonthMinor: 0,
      expiresAt: input.expiresAt || null,
      ownerApproved: true,
      revoked: false,
      createdAt: options.nowIso || new Date().toISOString(),
    };
    this.store.upsertPermission(grant);
    this.store.appendAuditEvent({
      kind: 'permission_granted',
      details: { grantId, actorId: grant.actorId, maxLevel },
    });
    return grant;
  }

  checkAuthorization(request = {}) {
    const requiredLevel = request.requiredLevel || 'EXECUTE_LOCAL';
    if (!PERMISSION_LEVELS.includes(requiredLevel)) {
      return { allowed: false, reason: 'invalid_required_level' };
    }
    if (this.config.readOnlyMode === true && levelIndex(requiredLevel) > levelIndex('OBSERVE')) {
      return { allowed: false, reason: 'read_only_mode_active' };
    }
    if (request.apiToken && !request.grantId) {
      return { allowed: false, reason: 'api_token_alone_is_not_financial_permission' };
    }

    const isExternal = requiredLevel === 'EXTERNAL_EXECUTION' || request.isExternal === true;
    if (isExternal) {
      if (this.config.emergencyStopExternal === true) {
        return { allowed: false, reason: 'emergency_stop_external_active' };
      }
      if (this.config.externalExecutionEnabled !== true) {
        return { allowed: false, reason: 'external_execution_disabled_by_default' };
      }
      if (request.ownerConfirmed !== true) {
        return { allowed: false, reason: 'owner_confirmation_required_for_external' };
      }
      if (request.providerId && !this.config.allowedProviders.includes(request.providerId)) {
        return { allowed: false, reason: `provider_not_allowlisted:${request.providerId}` };
      }
      if (request.recipient && this.config.allowedRecipients.length > 0 && !this.config.allowedRecipients.includes(request.recipient)) {
        return { allowed: false, reason: `recipient_not_allowlisted:${request.recipient}` };
      }
    }

    const grant = request.grantId ? this.store.getPermission(request.grantId) : null;
    if (!grant || grant.revoked) {
      return { allowed: false, reason: 'missing_or_revoked_permission_grant' };
    }
    if (grant.ownerApproved !== true) {
      return { allowed: false, reason: 'grant_not_owner_approved' };
    }
    if (grant.expiresAt && Date.parse(grant.expiresAt) <= (request.nowMs || Date.now())) {
      return { allowed: false, reason: 'permission_grant_expired' };
    }
    if (levelIndex(grant.maxLevel) < levelIndex(requiredLevel)) {
      return { allowed: false, reason: `insufficient_permission_level:${grant.maxLevel}<${requiredLevel}` };
    }
    if (request.scope && Array.isArray(grant.allowedScopes) && !grant.allowedScopes.includes(request.scope)) {
      return { allowed: false, reason: `scope_not_allowed:${request.scope}` };
    }

    const amountMinor = Number(request.amountMinor || 0);
    if (amountMinor > 0) {
      if (grant.currency && request.currency && grant.currency !== request.currency) {
        return { allowed: false, reason: 'permission_currency_mismatch' };
      }
      if (amountMinor > grant.singleOpLimitMinor) {
        return { allowed: false, reason: 'exceeds_single_op_limit' };
      }
      if ((grant.spentTodayMinor + amountMinor) > grant.dailyLimitMinor) {
        return { allowed: false, reason: 'exceeds_daily_limit' };
      }
      if ((grant.spentMonthMinor + amountMinor) > grant.monthlyLimitMinor) {
        return { allowed: false, reason: 'exceeds_monthly_limit' };
      }
    }

    return { allowed: true, grantId: grant.grantId, level: grant.maxLevel };
  }

  recordUsage(grantId, amountMinor) {
    const grant = this.store.getPermission(grantId);
    if (!grant) return;
    grant.spentTodayMinor += amountMinor;
    grant.spentMonthMinor += amountMinor;
    this.store.upsertPermission(grant);
  }
}

module.exports = { FinancialPermissionManager };
