const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { _parseSignedRequest: parse } = require('../server/routes/dataDeletion');
function sign(obj, secret) {
  const payload = Buffer.from(JSON.stringify(obj)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${sig}.${payload}`;
}
test('valid signature parses', () => {
  const d = parse(sign({ algorithm: 'HMAC-SHA256', user_id: '123' }, 's3'), ['s3']);
  assert.strictEqual(d.user_id, '123');
});
test('wrong secret, bad algorithm and garbage are rejected', () => {
  assert.strictEqual(parse(sign({ algorithm: 'HMAC-SHA256', user_id: '1' }, 'x'), ['s3']), null);
  assert.strictEqual(parse(sign({ algorithm: 'none', user_id: '1' }, 's3'), ['s3']), null);
  assert.strictEqual(parse('abc', ['s3']), null);
  assert.strictEqual(parse(undefined, ['s3']), null);
});
