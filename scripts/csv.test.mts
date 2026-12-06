import assert from 'node:assert/strict';
import { test } from 'node:test';

import { escapeCsv, parseCsv, toCsv } from './lib/csv.mts';

test('neutralizes spreadsheet formulas in CSV text', () => {
  assert.equal(
    escapeCsv('=HYPERLINK("https://example.com")'),
    '"\'=HYPERLINK(""https://example.com"")"',
  );
  assert.equal(escapeCsv('user@example.com'), 'user@example.com');
  assert.equal(escapeCsv('last, first'), '"last, first"');
  assert.equal(escapeCsv('-1+1'), "'-1+1");
  assert.equal(escapeCsv('+34@mail.example'), "'+34@mail.example");
});

test('keeps numbers numeric and blanks empty', () => {
  assert.equal(escapeCsv(-50), '-50');
  assert.equal(escapeCsv(true), 'true');
  assert.equal(escapeCsv(null), '');
  assert.equal(escapeCsv(undefined), '');
});

test('writes a header and one line per row', () => {
  assert.equal(
    toCsv(
      ['id', 'email'],
      [
        ['a', '=1'],
        ['b', null],
      ],
    ),
    "id,email\na,'=1\nb,\n",
  );
});

test('parses quoted commas, doubled quotes, newlines and CRLF', () => {
  const { columns, rows } = parseCsv(
    'source_id,end_reasons , note\r\n' +
      'a,"[""credit_limit""]","two\nlines"\r\n' +
      '\r\n' +
      'b,,plain\n',
  );

  assert.deepEqual(columns, ['source_id', 'end_reasons', 'note']);
  assert.deepEqual(rows, [
    { end_reasons: '["credit_limit"]', note: 'two\nlines', source_id: 'a' },
    { end_reasons: '', note: 'plain', source_id: 'b' },
  ]);
});

test('rejects truncated records when complete rows are required', () => {
  assert.throws(
    () =>
      parseCsv('id,username,current_credits\n\na,alice', {
        requireCompleteRows: true,
      }),
    /CSV record 3: expected 3 fields, found 2/,
  );
  assert.deepEqual(
    parseCsv('id,username,current_credits\n\na,alice,', {
      requireCompleteRows: true,
    }).rows,
    [{ current_credits: '', id: 'a', username: 'alice' }],
  );
});

test('rejects unclosed quoted fields even when the field count is complete', () => {
  const text = 'id,username,current_credits\na,alice,"5';
  assert.throws(
    () => parseCsv(text, { requireCompleteRows: true }),
    /CSV record 2: unclosed quoted field/,
  );
  assert.throws(() => parseCsv(text), /CSV record 2: unclosed quoted field/);
  assert.deepEqual(parseCsv(`${text}"`).rows, [
    { current_credits: '5', id: 'a', username: 'alice' },
  ]);
});

test('reads back what it writes', () => {
  const text = toCsv(
    ['name', 'value'],
    [
      ['comma, inside', 'quote " inside'],
      ['plain', 'x'],
    ],
  );
  assert.deepEqual(parseCsv(text).rows, [
    { name: 'comma, inside', value: 'quote " inside' },
    { name: 'plain', value: 'x' },
  ]);
});
