// The read-back by kind: a value the form writes its own way passes, a value that means something else does not.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sameValue } from '../../skills/everjobs-start/scripts/lib/values.mjs';

const check = (field, rows) => { for (const [got, ok] of rows) assert.equal(sameValue(field, got), ok, `${JSON.stringify(field.value ?? field.pay)} against ${JSON.stringify(got)}`); };

test('pay the skill worked out: the same amount in any format passes; another amount, currency, period or kind of pay does not', () => {
  const base = { value: '150000', pay: { amount: 150000, currency: 'CAD', period: 'year', basis: 'base' } };
  check(base, [['150000', true], ['$150,000', true], ['150,000.00', true], ['150 000', true], ['$150k', true], ['CA$150,000', true], ['150,000 CAD per year', true], ['CAD 150,000 / year', true], ['150000 base', true],
    ['15000', false], ['1500000', false], ['150,000 USD', false], ['€150,000', false], ['US$150,000', false], ['$150,000 per month', false], ['$150,000 / hour', false], ['$150,000 total compensation', false], ['$150,000 - $160,000', false], ['', false], [null, false]]);
  check({ value: '80', pay: { amount: 80, currency: 'EUR', period: 'hour', basis: 'base' } }, [['€80/hour', true], ['80,00', true], ['80 per day', false], ['$80', false]]);
});

test('an amount the person typed for one form passes in the form\'s format, and never with a word they did not write', () => {
  check({ value: '150000', kind: 'money' }, [['$150,000', true], ['150,000', true], ['$150,000 per month', false], ['$15,000', false]]);
  check({ value: '150000 USD', kind: 'money' }, [['$150,000 USD', true], ['150000', true], ['€150,000', false]]);
  check({ value: 'negotiable', kind: 'money' }, [['negotiable', true], ['', false], ['0', false]]);
});

test('a phone is the same number, whatever its format; another country or a missing digit is not', () => {
  check({ value: '+1 416 555 0123', kind: 'phone' }, [['(416) 555-0123', true], ['+14165550123', true], ['1-416-555-0123', true], ['(416) 555-0124', false], ['+44 416 555 0123', false], ['416 555 012', false]]);
  check({ value: '+44 20 7946 0958', kind: 'phone' }, [['020 7946 0958', true], ['+442079460958', true], ['+1 207 946 0958', false]]);
});

test('a date is the same day, whatever its format, when the format is clear; when it is not, only the exact text or the form\'s own format counts', () => {
  check({ value: '2027-03-14', kind: 'date' }, [['Mar 14, 2027', true], ['14 March 2027', true], ['03/14/2027', true], ['14/03/2027', true], ['2027-03-15', false], ['March 2027', false]]);
  check({ value: '2027-03-04', kind: 'date' }, [['03/04/2027', false], ['March 4, 2027', true]]);
  check({ value: '2027-03-04', kind: 'date', format: 'MM/DD/YYYY' }, [['03/04/2027', true], ['04/03/2027', false]]);
});

test('text is compared exactly: only spaces at the ends and line ends may differ', () => {
  check({ value: 'I led the ledger move.\nIt took a year.' }, [['I led the ledger move.\r\nIt took a year. ', true], ['I led the ledger move. It took a year.', false], ['I led the ledger move.', false]]);
});
