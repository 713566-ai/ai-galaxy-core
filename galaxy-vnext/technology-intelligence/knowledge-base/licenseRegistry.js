'use strict';

const KNOWN_LICENSES = Object.freeze({
  'MIT': { spdx: 'MIT', category: 'permissive', aliases: ['mit', 'mit license', 'the mit license'] },
  'Apache-2.0': { spdx: 'Apache-2.0', category: 'permissive', aliases: ['apache-2.0', 'apache 2.0', 'apache2', 'apache license 2.0'] },
  'GPL-2.0': { spdx: 'GPL-2.0', category: 'copyleft_strong', aliases: ['gpl-2.0', 'gplv2', 'gpl-2.0-only', 'gpl-2.0-or-later', 'gnu gpl v2'] },
  'GPL-3.0': { spdx: 'GPL-3.0', category: 'copyleft_strong', aliases: ['gpl-3.0', 'gplv3', 'gpl-3.0-only', 'gpl-3.0-or-later', 'gnu gpl v3'] },
  'LGPL': { spdx: 'LGPL', category: 'copyleft_weak', aliases: ['lgpl', 'lgpl-2.1', 'lgpl-3.0', 'lgpl-2.1-only', 'lgpl-3.0-only'] },
  'BSD-2-Clause': { spdx: 'BSD-2-Clause', category: 'permissive', aliases: ['bsd-2-clause', 'bsd 2-clause', 'simplified bsd'] },
  'BSD-3-Clause': { spdx: 'BSD-3-Clause', category: 'permissive', aliases: ['bsd-3-clause', 'bsd 3-clause', 'new bsd'] },
  'MPL-2.0': { spdx: 'MPL-2.0', category: 'copyleft_weak', aliases: ['mpl-2.0', 'mpl 2.0', 'mozilla public license 2.0'] },
  'AGPL': { spdx: 'AGPL', category: 'copyleft_network', aliases: ['agpl', 'agpl-3.0', 'agpl-3.0-only', 'agpl-3.0-or-later'] },
  'Unlicense': { spdx: 'Unlicense', category: 'public_domain', aliases: ['unlicense', 'the unlicense'] },
  'Proprietary': { spdx: 'Proprietary', category: 'proprietary', aliases: ['proprietary', 'commercial'] },
  'Unknown': { spdx: 'Unknown', category: 'unknown', aliases: ['unknown', 'noassertion', 'other', ''] },
});

const ALIAS_MAP = (() => {
  const map = new Map();
  for (const [spdx, info] of Object.entries(KNOWN_LICENSES)) {
    map.set(spdx.toLowerCase(), info);
    for (const alias of info.aliases) {
      map.set(alias.toLowerCase(), info);
    }
  }
  return map;
})();

const LEGAL_DISCLAIMER = 'Normalized license metadata is informational only; no legal conclusion is drawn from license name alone.';

class LicenseRegistry {
  constructor() {
    this._byTech = new Map();
  }

  normalizeLicense(rawInput) {
    let rawLabel = 'Unknown';
    if (typeof rawInput === 'string' && rawInput.trim()) {
      rawLabel = rawInput.trim();
    } else if (rawInput && typeof rawInput === 'object') {
      rawLabel = String(rawInput.spdxId || rawInput.spdx_id || rawInput.key || rawInput.name || 'Unknown').trim() || 'Unknown';
    }

    const match = ALIAS_MAP.get(rawLabel.toLowerCase());
    const normalizedSpdx = match ? match.spdx : 'Unknown';
    const category = match ? match.category : 'unknown';
    const known = normalizedSpdx !== 'Unknown';

    return {
      rawLicense: rawLabel,
      normalizedSpdx,
      category,
      known,
      autoAdoptionBlocked: !known,
      requiresManualReview: !known || category === 'copyleft_network' || category === 'proprietary',
      legalDisclaimer: LEGAL_DISCLAIMER,
    };
  }

  registerForTechnology(techId, rawLicense) {
    const assessment = this.normalizeLicense(rawLicense);
    this._byTech.set(String(techId), assessment);
    return assessment;
  }

  getForTechnology(techId) {
    return this._byTech.get(String(techId)) || this.normalizeLicense('Unknown');
  }

  canAutoAdopt(rawOrAssessment) {
    const info = rawOrAssessment && typeof rawOrAssessment.normalizedSpdx === 'string'
      ? rawOrAssessment
      : this.normalizeLicense(rawOrAssessment);

    if (!info.known || info.normalizedSpdx === 'Unknown') {
      return {
        allowed: false,
        reason: 'unknown_license_blocks_auto_adoption',
        requiresManualReview: true,
        legalDisclaimer: LEGAL_DISCLAIMER,
      };
    }
    return {
      allowed: true,
      reason: 'known_spdx_subject_to_policy_review',
      requiresManualReview: info.requiresManualReview,
      legalDisclaimer: LEGAL_DISCLAIMER,
    };
  }

  listSupportedLicenses() {
    return Object.keys(KNOWN_LICENSES);
  }
}

module.exports = {
  KNOWN_LICENSES,
  LEGAL_DISCLAIMER,
  LicenseRegistry,
};
