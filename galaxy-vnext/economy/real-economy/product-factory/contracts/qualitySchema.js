'use strict';

const { err } = require('../../../../kernel/errors');

const DEFECT_SEVERITIES = Object.freeze(['low', 'medium', 'high', 'critical']);

function validateQualityReport(rep) {
  if (!rep || typeof rep !== 'object') throw err('schema.invalid', 'quality report must be an object');
  if (typeof rep.reportId !== 'string' || !rep.reportId.trim()) {
    throw err('schema.invalid', 'report.reportId is required');
  }
  if (typeof rep.productId !== 'string' || !rep.productId.trim()) {
    throw err('schema.invalid', 'report.productId is required');
  }
  if (!rep.scores || typeof rep.scores !== 'object') {
    throw err('schema.invalid', 'report.scores is required');
  }
  return rep;
}

module.exports = {
  DEFECT_SEVERITIES,
  validateQualityReport,
};
