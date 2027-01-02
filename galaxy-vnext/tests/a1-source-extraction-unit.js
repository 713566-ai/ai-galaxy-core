'use strict';

const assert = require('node:assert/strict');
const { extractSource } = require('../agents/engineering/providerAdapterGenerator');

function main() {
  const plain = "'use strict';\nmodule.exports = { ok: true };\n";
  const noTrailingNewline = "'use strict';\nmodule.exports = { ok: true };";
  const fence = String.fromCharCode(96).repeat(3);

  const cases = [
    ['plain source without a fence', plain, plain],
    ['js fence', fence + 'js\n' + plain + fence, plain],
    ['javascript fence', fence + 'javascript\n' + plain + fence, plain],
    ['cjs fence', fence + 'cjs\n' + plain + fence, plain],
    ['generic fence', fence + '\n' + plain + fence, plain],
    ['outer whitespace around fence', ' \n\t' + fence + 'js\n' + plain + fence + '\n  ', plain],
    ['fence language is case insensitive', fence + 'JavaScript\n' + plain + fence, plain],
    ['missing final newline is normalized', noTrailingNewline, noTrailingNewline + '\n'],
  ];

  for (const [label, input, expected] of cases) {
    assert.equal(extractSource(input), expected, label);
  }

  assert.throws(() => extractSource(null), TypeError);
  assert.throws(() => extractSource(123), TypeError);
  assert.throws(() => extractSource('   \n  '), RangeError);

  const oversized = "'use strict';\nconst value = " +
    JSON.stringify('x'.repeat(256 * 1024)) + ';\n';
  assert.throws(() => extractSource(oversized), RangeError);

  console.log('A1 source extraction unit: ' + cases.length +
    ' table cases plus type/empty/size rejection ok');
}

main();
