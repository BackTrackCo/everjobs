// The read-back by kind: a value the form writes its own way passes, a value that means something else does not.
import test from 'node:test';
import assert from 'node:assert/strict';
import { dateIn, isPhone, sameValue } from '../../skills/everjobs-start/scripts/lib/values.mjs';

const check = (field, rows, code) => { for (const [got, ok] of rows) assert.equal(sameValue(field, got, code), ok, `${JSON.stringify(field.value ?? field.pay)} against ${JSON.stringify(got)}`); };

test('pay: the same amount in any format passes; another amount, a currency that is not the sheet\'s, or a word that the sheet does not have does not', () => {
  check({ value: '150000', kind: 'money', currency: 'CAD' }, [['150000', true], ['$150,000', true], ['150,000.00', true], ['150 000', true], ['$150k', true], ['CA$150,000', true], ['150,000 CAD', true], ['CAD $150,000', true],
    ['15000', false], ['1500000', false], ['150,000 USD', false], ['$150,000 USD', false], ['€150,000', false], ['US$150,000', false], ['$150,000 per month', false], ['$150,000 / hour', false], ['$150,000 total compensation', false], ['$150,000 - $160,000', false], ['', false], [null, false]]);
  check({ value: '15000 CAD', kind: 'money', currency: 'CAD' }, [['$150,000', false], ['15,000', true]]);
  check({ value: '80', kind: 'money', currency: 'EUR' }, [['€80', true], ['80,00', true], ['$80', false]]);
  // the value itself is no proof: it says another currency than the one it was picked in
  check({ value: '$150,000 USD', kind: 'money', currency: 'CAD' }, [['$150,000 USD', false]]);
});

test('an amount the person typed for one form passes in the form\'s format, and never with a word they did not write', () => {
  check({ value: '150000', kind: 'money' }, [['$150,000', true], ['150,000', true], ['$150,000 per month', false], ['$15,000', false]]);
  check({ value: '150000 USD per year', kind: 'money' }, [['$150,000 USD per year', true], ['150,000 per year', true], ['150000', false], ['€150,000', false], ['$150,000 per month', false]]);
  check({ value: '150000 CAD base', kind: 'money' }, [['$150,000 CAD base', true], ['150,000 base', true], ['150000 CAD', false], ['150000 CAD total', false]]);
  check({ value: '150000 (CAD)', kind: 'money' }, [['150,000', true], ['CAD 150,000', true]]);
  check({ value: 'negotiable', kind: 'money' }, [['negotiable', true], ['', false], ['0', false]]);
});

test('a phone is the same digits, or the same without a country code that is known: 1, 7, or the one the form\'s picker shows', () => {
  check({ value: '+1 416 555 0123', kind: 'phone' }, [['(416) 555-0123', true], ['+14165550123', true], ['1-416-555-0123', true], ['(416) 555-0124', false], ['+44 416 555 0123', false], ['416 555 012', false], ['16 555 0123', false], ['+4165550123', false]]);
  const uk = { value: '+44 20 7946 0958', kind: 'phone' };
  check(uk, [['020 7946 0958', true], ['20 7946 0958', true], ['+442079460958', true], ['+1 207 946 0958', false], ['7946 0958', false], ['07946 0958', false]], '44');
  check(uk, [['+442079460958', true], ['442079460958', true], ['020 7946 0958', false], ['07946 0958', false]]);
  check({ value: '+39 06 1234 5678', kind: 'phone' }, [['06 1234 5678', true]], '39');
  check({ value: '+353 1 234 5678', kind: 'phone' }, [['01 234 5678', true]], '353');
  assert.deepEqual(['+1 416 555 0123', '416 555 0123', '+49 1', ''].map(isPhone), [true, false, false, false], 'a number with no country code is asked for');
});

test('a saved date is typed the way the box shows it; a date in words, or a format that is not whole, leaves it as it is', () => {
  assert.deepEqual([dateIn('2027-03-04', 'MM/DD/YYYY'), dateIn('2027-03-04', 'dd.mm.yyyy'), dateIn('2027-03-04', 'YYYY-MM-DD')], ['03/04/2027', '04.03.2027', '2027-03-04']);
  assert.deepEqual([dateIn('2027-03-04'), dateIn('2027-03-04', 'MM/YYYY'), dateIn('In 2 weeks', 'MM/DD/YYYY')], ['2027-03-04', '2027-03-04', 'In 2 weeks']);
});

test('text is compared exactly: only spaces at the ends and line ends may differ', () => {
  check({ value: 'I led the ledger move.\nIt took a year.' }, [['I led the ledger move.\r\nIt took a year. ', true], ['I led the ledger move. It took a year.', false], ['I led the ledger move.', false]]);
});
