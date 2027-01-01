'use strict';

const { err } = require('../../../../kernel/errors');
const { validateArchitecture } = require('../contracts/architectureSchema');

function _selectStyle(productType) {
  switch (productType) {
    case 'developer_tool': return 'cli_tool';
    case 'api':
    case 'ai_service':
    case 'saas':
    case 'web_app': return 'http_service';
    case 'software_library': return 'library_package';
    case 'data_processing_tool':
    case 'automation_tool': return 'worker_pipeline';
    default: return 'modular_monolith';
  }
}

class ArchitecturePlanner {
  constructor({ config, store }) {
    this.config = config;
    this.store = store;
  }

  planArchitecture(productId, options = {}) {
    const product = this.store.getProduct(productId);
    const spec = this.store.getSpecification(productId);
    if (!product || !spec) {
      throw err('conflict.invalid_state', `product and specification required before planning architecture for ${productId}`);
    }

    const style = _selectStyle(spec.productType);
    const nowIso = options.nowIso || new Date().toISOString();

    const architecture = validateArchitecture({
      productId,
      style,
      targetRuntime: 'Node.js >= 18 (Android/Termux ARM64 compatible, zero GPU/external DB required)',
      components: [
        { name: 'core', file: 'src/index.js', responsibility: 'Deterministic domain logic & public API' },
        { name: 'validator', file: 'src/validator.js', responsibility: 'Input schema and boundary validation' },
        { name: 'tests', file: 'tests/index.test.js', responsibility: 'Automated local verification suite' },
      ],
      interfaces: [
        { name: 'createService', inputs: ['config'], outputs: ['{ execute, getStatus }'] },
        { name: 'execute', inputs: ['payload'], outputs: ['{ ok, result }'] },
      ],
      dataFlows: [
        'caller -> validator -> core.execute -> deterministic JSON result',
      ],
      dependencies: [], // Zero external dependencies by default for Android/Termux safety
      technicalRisks: [
        'Limited memory on mobile/Termux environments; enforce bounded payloads',
        'No external SaaS/DB assumed in local factory mode',
      ],
      implementationPlan: [
        'Initialize product workspace and package manifest',
        'Implement validator and core deterministic module',
        'Implement local unit tests verifying functional and error paths',
        'Generate README, ARCHITECTURE, and CHANGELOG documentation',
      ],
      createdAt: nowIso,
    });

    spec.architecture = architecture;
    spec.status = 'planned';
    spec.updatedAt = nowIso;
    this.store.upsertSpecification(spec);

    product.status = 'planned';
    product.updatedAt = nowIso;
    this.store.upsertProduct(product);

    this.store.appendHistory({
      productId,
      kind: 'architecture_planned',
      details: { style: architecture.style, components: architecture.components.length },
    });

    return architecture;
  }
}

module.exports = { ArchitecturePlanner };
