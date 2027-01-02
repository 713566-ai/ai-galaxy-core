'use strict';

const assert = require('node:assert/strict');
const { extractSource } = require('../agents/engineering/providerAdapterGenerator');

function main() {
  const plain = "'use strict';\\nmodule.exports = { ok: true };\\n";
  const noTrailingNewline = "'use strict';\\nmodule.exports = { ok: true };";

  const cases = [
    ['plain source without a fence', plain, plain],
    ['js fence', '\x60\x60\x60js\\n' + plain + '\x60\x60\x60', plain],
    ['javascript fence', '\x60\x60\x60javascript\\n' + plain + '\x60\x60\x60', plain],
    ['cjs fence', '```cjs\\n' + plain + '```', plain],
    ['generic fence', '```\\n' + plain + '```', plain],
    ['outer whitespace around fence', ' \\n\\t' + '```js\\n' + plain + '```' + '\\n  ', plain],
    ['fence language is case insensitive', '```JavaScript\\n' + plain + '```', plain],
    ['missing final newline is normalized', noTrailingNewline, noTrailingNewline + '\\n'],
  ];

  for (const [label, input, expected] of cases) {
    assert.equal(extractSource(input), expected, label);
  }

  assert.throws(() => extractSource(null), TypeError);
  assert.throws(() => extractSource(123), TypeError);
  assert.throws(() => extractSource('   \\n  '), RangeError);

  const oversized = "'use strict';\\nconst value = " +
    JSON.stringify('x'.repeat(256 * 1024)) + ';\\n';
  assert.throws(() => extractSource(oversized), RangeError);

  console.log(`A1 source extraction unit: ${cases.length} table cases plus type/empty/size rejection ok`);
}

main();
