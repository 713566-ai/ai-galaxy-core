'use strict';

class ExecutionPlanner {
  constructor({ techIntelligence = null }) {
    this.techIntelligence = techIntelligence;
  }

  proposeDevAgentTask(plan, options = {}) {
    if (!plan || !plan.id) return null;
    if (this.techIntelligence && typeof this.techIntelligence.createEngineeringTasks === 'function') {
      return this.techIntelligence.createEngineeringTasks({
        opportunities: [
          {
            technologyId: plan.opportunityId,
            technologyName: plan.productDescription,
            opportunityArea: 'developer_tooling',
            targetSubsystem: options.targetSubsystem || 'agents/dev',
            rationale: `Business plan ${plan.id} requires local engineering assessment`,
            confidence: 65,
            sourceReferences: { knowledgeId: plan.opportunityId },
          },
        ],
        nowMs: options.nowMs,
      });
    }
    return {
      delegated: false,
      plannedOnly: true,
      autoApplyAllowed: false,
      reason: 'no_tech_intelligence_devagent_bridge_attached',
    };
  }
}

module.exports = { ExecutionPlanner };
