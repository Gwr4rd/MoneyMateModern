import test from 'node:test';
import assert from 'node:assert/strict';
import { rangeFor, accountBalances, summary } from '../src/lib/finance.js';

for (const [anchor, start, end] of [
  ['2026-05-01', '2026-04-27', '2026-05-03'],
  ['2027-01-01', '2026-12-28', '2027-01-03'],
  ['2026-03-01', '2026-02-23', '2026-03-01'],
]) test(`weekly range crossing month/year at ${anchor}`, () => {
  const range = rangeFor('semanal', anchor);
  assert.equal(range.start, start);
  assert.equal(range.end, end);
});

test('transfers conserve total funds and do not count as earnings or spending', () => {
  const transactions = [{kind:'income',account:'Banco',amount:50},
    {kind:'expense',account:'Efectivo',amount:5},
    {kind:'transfer',account:'Banco',toAccount:'Efectivo',amount:20}];
  const accounts = [{name:'Banco',balance:100},{name:'Efectivo',balance:10}];
  assert.deepEqual(accountBalances({accounts,transactions}).map(a=>a.currentBalance), [130,25]);
  assert.deepEqual(summary(transactions), {income:50,expense:5,transfer:20,balance:45});
});
