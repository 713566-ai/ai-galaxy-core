'use strict';

class MessageTemplateEngine {
  renderIntroDraft({ customer, catalogItem, valueProposition }) {
    const firstNeed = (customer.needs && customer.needs[0]) || 'local workflow reliability';
    const subject = `Local tool option for ${firstNeed}: ${catalogItem.name}`;
    const body = [
      `Hello ${customer.name},`,
      '',
      `Based on your stated need (${firstNeed}), we prepared a local utility: ${catalogItem.name} (v${catalogItem.version}).`,
      `Summary: ${catalogItem.description}`,
      `Value: ${valueProposition || catalogItem.valueProposition}`,
      '',
      'All processing runs locally with no external dependencies. Reply if you would like to review the technical specification or opt out of further notes.',
    ].join('\n');
    return { subject, body };
  }
}

module.exports = { MessageTemplateEngine };
