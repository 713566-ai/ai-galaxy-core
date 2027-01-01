'use strict';

const assert = require('node:assert/strict');
const { extractSource } = require('../agents/engineering/providerAdapterGenerator');

function main() {
  const plain = "'use strict';\nmodule.exports = { ok: true };\n";
  assert.equal(extractSource(plain), plain);

  const jsFence = '```js\n' + plain + '```';
  assert.equal(extractSource(jsFence), plain);

  const javaScriptFence = '```javascript\n' + plain + '```';
  assert.equal(extractSource(javaScriptFence), plain);

  const cjsFence = '```cjs\n' + plain + '```';
  assert.equal(extractSource(cjsFence), plain);

  const genericFence = '```\n' + plain + '```';
  assert.equal(extractSource(genericFence), plain);

  const noTrailingNewline = "'use strict';\nmodule.exports = { ok: true };";
  assert.equal(extractSource(noTrailingNewline), `${noTrailingNewline}\n`,
    'extracted source is normalized to one trailing newline');

  assert.throws(() => extractSource(null), TypeError);
  assert.throws(() => extractSource(123), TypeError);
  assert.throws(() => extractSource('   \n  '), RangeError);

  const oversized = `'use strict';\nconst value = ${JSON.stringify('x'.repeat(256 * 1024))};\n`;
  assert.throws(() => extractSource(oversized), RangeError);

  console.log('A1 source extraction unit: plain/fenced normalization, type, empty, and size limits ok');
}

main();
