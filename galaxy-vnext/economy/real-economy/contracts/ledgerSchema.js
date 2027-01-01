'use strict';

const LEDGER_ENTRY_TYPES = Object.freeze([
  'revenue',
  'expense',
  'refund',
  'adjustment',
  'reserve',
  'release',
  'budget_allocation',
]);

const LEDGER_ENTRY_STATUSES = Object.freeze([
  'pending',
  'confirmed',
  'rejected',
  'cancelled',
  'reversed',
]);

const EVIDENCE_STATUSES = Object.freeze([
  'simulated',
  'manually_recorded',
  'externally_verified',
]);

function validateLedgerEntry(entry) {
  const errors = [];
  if (!entry || typeof entry !== 'object') return { valid: false, errors: ['entry_must_be_object'] };
  if (typeof entry.id !== 'string' || !entry.id.trim()) errors.push('invalid_id');
  if (typeof entry.operationId !== 'string' || !entry.operationId.trim()) errors.push('invalid_operation_id');
  if (typeof entry.projectId !== 'string' || !entry.projectId.trim()) errors.push('invalid_project_id');
  if (!LEDGER_ENTRY_TYPES.includes(entry.type)) errors.push('invalid_type');
  if (!LEDGER_ENTRY_STATUSES.includes(entry.status)) errors.push('invalid_status');
  if (!EVIDENCE_STATUSES.includes(entry.evidenceStatus)) errors.push('invalid_evidence_status');
  if (!entry.amount || typeof entry.amount !== 'object' || !Number.isSafeInteger(entry.amount.amountMinor)) {
    errors.push('invalid_amount');
  }
  if (typeof entry.currency !== 'string' || !/^[A-Z]{3}$/.test(entry.currency)) {
    errors.push('invalid_currency');
  }
  return { valid: errors.length === 0, errors };
}

module.exports = {
  LEDGER_ENTRY_TYPES,
  LEDGER_ENTRY_STATUSES,
  EVIDENCE_STATUSES,
  validateLedgerEntry,
};
