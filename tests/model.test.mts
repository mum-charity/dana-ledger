// Run with: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import L, { type OfferingInput, type State } from '../lib/model.ts';

function setup() {
  const s = L.emptyState();
  const fund = L.addFund(s, { name: 'Bhante 医疗费用', opening: 5000 }); // RM50 on hand at start
  const a = L.addMember(s, { fundId: fund.id, name: '陈美玲', pledge: 1000, startMonth: '2026-01' });
  const b = L.addMember(s, { fundId: fund.id, name: 'Tan Ah Kow 合家', pledge: 1000, startMonth: '2026-04', endMonth: '2026-08' });
  const c = L.addMember(s, { fundId: fund.id, name: '王小华', pledge: 0, startMonth: '2026-03' });
  return { s, fund, a, b, c };
}

test('parseAmount handles what people actually type', () => {
  assert.equal(L.parseAmount('10'), 1000);
  assert.equal(L.parseAmount('10.5'), 1050);
  assert.equal(L.parseAmount('10.50'), 1050);
  assert.equal(L.parseAmount('10.'), 1000);
  assert.equal(L.parseAmount('1,234.56'), 123456);
  assert.equal(L.parseAmount('RM 20'), 2000);
  assert.equal(L.parseAmount('rm20'), 2000);
  assert.equal(L.parseAmount('１０'), 1000);
  assert.equal(L.parseAmount('10。5'), 1050);
  assert.equal(L.parseAmount(' 7 '), 700);
  assert.equal(L.parseAmount(''), null);
  assert.equal(L.parseAmount('abc'), null);
  assert.equal(L.parseAmount('-5'), null);
  assert.equal(L.parseAmount('1.234'), null);
  // classic float trap: 0.1 + 0.2
  assert.equal(L.parseAmount('0.1')! + L.parseAmount('0.2')!, L.parseAmount('0.3'));
});

test('formatting', () => {
  assert.equal(L.fmtNum(1000), '10');
  assert.equal(L.fmtNum(1050), '10.50');
  assert.equal(L.fmtNum(123456789), '1,234,567.89');
  assert.equal(L.fmtMoney(-2500, 'RM'), '-RM 25');
  assert.equal(L.fmtPlain(1234500), '12345');
  assert.equal(L.shortDate('2026-02-05'), '5/2');
  assert.equal(L.monthLabel('2026-11'), '2026年11月');
});

test('month arithmetic crosses years both ways', () => {
  assert.equal(L.addMonths('2026-11', 2), '2027-01');
  assert.equal(L.addMonths('2026-01', -1), '2025-12');
  assert.equal(L.addMonths('2026-05', -17), '2024-12');
  assert.equal(L.addMonths('2026-12', 12), '2027-12');
});

test('month page lists only people active that month, plus anyone who paid', () => {
  const { s, fund, a, b, c } = setup();
  assert.deepEqual(L.membersForMonth(s, fund.id, '2026-02').map((m) => m.id), [a.id]);
  assert.deepEqual(L.membersForMonth(s, fund.id, '2026-04').map((m) => m.id), [a.id, b.id, c.id]);
  assert.deepEqual(L.membersForMonth(s, fund.id, '2026-09').map((m) => m.id), [a.id, c.id]);
  // b paid for September even though they stopped in August -> still shown that month
  L.setReceipt(s, { memberId: b.id, month: '2026-09', amount: 500, date: '2026-09-02' });
  assert.deepEqual(L.membersForMonth(s, fund.id, '2026-09').map((m) => m.id), [a.id, b.id, c.id]);
});

test('hand-checked scenario: grid totals and running balance', () => {
  const { s, fund, a, b, c } = setup();
  L.setReceipt(s, { memberId: a.id, month: '2026-01', amount: 1000, date: '2026-01-09' });
  L.setReceipt(s, { memberId: a.id, month: '2026-04', amount: 1000, date: '2026-04-20' });
  L.setReceipt(s, { memberId: b.id, month: '2026-04', amount: 1000, date: '2026-04-21' });
  L.setReceipt(s, { memberId: c.id, month: '2026-04', amount: 2900, date: '2026-04-22' }); // variable amount
  L.addPayout(s, { fundId: fund.id, month: '2026-04', date: '2026-04-23', amount: 4000, note: '交给 Bhante' });

  const g = L.yearGrid(s, fund.id, 2026);
  assert.equal(g.opening, 5000);
  assert.equal(g.received[0], 1000); // Jan
  assert.equal(g.received[3], 4900); // Apr: 10 + 10 + 29
  assert.equal(g.paidOut[3], 4000);
  // By hand: 50 + 10 (Jan) = 60, flat through Mar, + 49 - 40 = 69 in Apr, flat after.
  assert.deepEqual(g.balance.slice(0, 5), [6000, 6000, 6000, 6900, 6900]);
  assert.equal(g.balance[11], 6900);
  assert.equal(g.totalReceived, 5900);
  assert.equal(g.totalPaidOut, 4000);

  const row = g.rows.find((r) => r.member.id === b.id)!;
  assert.equal(row.cells[2].active, false); // March: not started
  assert.equal(row.cells[3].active, true);
  assert.equal(row.cells[8].active, false); // September: stopped
  assert.equal(row.total, 1000);

  const apr = L.monthSummary(s, fund.id, '2026-04');
  assert.equal(apr.opening, 6000);
  assert.equal(apr.received, 4900);
  assert.equal(apr.receivedCount, 3);
  assert.equal(apr.expected, 2000); // c has no fixed amount
  assert.equal(apr.closing, 6900);
  assert.equal(L.cashOnHand(s, fund.id), 6900);
});

test('one receipt per person per month; editing replaces it', () => {
  const { s, a } = setup();
  L.setReceipt(s, { memberId: a.id, month: '2026-03', amount: 1000, date: '2026-03-01' });
  L.setReceipt(s, { memberId: a.id, month: '2026-03', amount: 1500, date: '2026-03-02', note: '多给' });
  assert.equal(s.receipts.length, 1);
  assert.equal(s.receipts[0].amount, 1500);
  assert.equal(s.receipts[0].note, '多给');
});

test('prepay fills the next unpaid months and skips paid ones', () => {
  const { s, fund, a } = setup();
  L.setReceipt(s, { memberId: a.id, month: '2026-02', amount: 1000, date: '2026-02-01' });
  const made = L.prepay(s, { memberId: a.id, fromMonth: '2026-01', count: 12, amountEach: 2000, date: '2026-01-08', note: '已付全年' });
  assert.equal(made.length, 12);
  assert.deepEqual(made.map((r) => r.month).slice(0, 3), ['2026-01', '2026-03', '2026-04']);
  assert.equal(made[11].month, '2027-01');
  // February keeps its original payment
  assert.equal(L.receiptOf(s, a.id, '2026-02')!.amount, 1000);
  // Cash on hand counts the prepayment now; the month balance only counts months up to then.
  assert.equal(L.cashOnHand(s, fund.id), 5000 + 1000 + 12 * 2000);
  assert.equal(L.prepaidAfter(s, fund.id, '2026-01'), 1000 + 11 * 2000);
});

test('remove and restore (undo) a receipt and a payout', () => {
  const { s, fund, a } = setup();
  L.setReceipt(s, { memberId: a.id, month: '2026-05', amount: 1000, date: '2026-05-01' });
  const r = L.removeReceipt(s, a.id, '2026-05');
  assert.equal(s.receipts.length, 0);
  L.restoreReceipt(s, r);
  assert.equal(s.receipts.length, 1);
  const p = L.addPayout(s, { fundId: fund.id, month: '2026-05', date: '2026-05-08', amount: 1000 });
  L.removePayout(s, p.id);
  assert.equal(s.payouts.length, 0);
  L.restorePayout(s, p);
  assert.equal(s.payouts.length, 1);
});

test('members with receipts cannot be deleted; others can', () => {
  const { s, a, c } = setup();
  L.setReceipt(s, { memberId: a.id, month: '2026-01', amount: 1000, date: '2026-01-01' });
  assert.throws(() => L.deleteMember(s, a.id), /不能删除/);
  L.deleteMember(s, c.id);
  assert.equal(L.getMember(s, c.id), null);
});

test('removeFromYear takes people off from a year on, and leaves the years before alone', () => {
  const s = L.emptyState();
  const fund = L.addFund(s, { name: '福生', opening: 0 });
  const old = L.addMember(s, { fundId: fund.id, name: '去年起', pledge: 200, startMonth: '2025-06' });
  const fresh = L.addMember(s, { fundId: fund.id, name: '今年起', pledge: 200, startMonth: '2026-01' });
  const early = L.addMember(s, { fundId: fund.id, name: '今年起但去年先付', pledge: 200, startMonth: '2026-01' });
  const other = L.addMember(s, { fundId: fund.id, name: '不动', pledge: 200, startMonth: '2026-01' });
  const pay = (m: { id: string }, month: string) => L.setReceipt(s, { memberId: m.id, month, amount: 200, date: `${month}-01` });
  ['2025-11', '2025-12', '2026-01', '2026-02', '2027-01'].forEach((mo) => pay(old, mo));
  ['2026-01', '2026-02', '2026-03'].forEach((mo) => pay(fresh, mo));
  ['2025-12', '2026-01'].forEach((mo) => pay(early, mo));
  pay(other, '2026-01');
  const before = structuredClone(s);
  const dec2025 = L.yearGrid(s, fund.id, 2025);

  assert.deepEqual(L.fromYearPlan(s, old, 2026).receipts.map((r) => r.month), ['2026-01', '2026-02', '2027-01']);
  assert.equal(L.fromYearPlan(s, old, 2026).deletes, false);
  assert.equal(L.fromYearPlan(s, fresh, 2026).deletes, true);
  assert.equal(L.fromYearPlan(s, early, 2026).deletes, false, 'a receipt before the year keeps the person');

  const removed = L.removeFromYear(s, [old.id, fresh.id, early.id, old.id], 2026);
  assert.equal(removed.members.length, 3, 'each person once');
  assert.equal(removed.receipts.length, 7);
  // someone on the list since 2025 stops at December 2025 and keeps 2025's receipts
  assert.equal(L.getMember(s, old.id)!.endMonth, '2025-12');
  assert.deepEqual(s.receipts.filter((r) => r.memberId === old.id).map((r) => r.month), ['2025-11', '2025-12']);
  // someone who joined in 2026 is gone, with their receipts
  assert.equal(L.getMember(s, fresh.id), null);
  assert.equal(s.receipts.filter((r) => r.memberId === fresh.id).length, 0);
  // someone who joined in 2026 but paid for a 2025 month keeps that month
  assert.deepEqual([L.getMember(s, early.id)!.startMonth, L.getMember(s, early.id)!.endMonth], ['2025-12', '2025-12']);
  assert.deepEqual(s.receipts.filter((r) => r.memberId === early.id).map((r) => r.month), ['2025-12']);
  // nobody else is touched, 2026 shows only them, and 2025 adds up as before
  assert.deepEqual(L.getMember(s, other.id), before.members.find((m) => m.id === other.id));
  assert.deepEqual(L.yearGrid(s, fund.id, 2026).rows.map((r) => r.member.name), ['不动']);
  const after2025 = L.yearGrid(s, fund.id, 2025);
  assert.deepEqual([after2025.received, after2025.balance], [dec2025.received, dec2025.balance]);

  L.restoreFromYear(s, removed);
  const sorted = (x: State) => ({ members: L.fundMembers(x, fund.id), receipts: [...x.receipts].sort((a, b) => a.id.localeCompare(b.id)) });
  assert.deepEqual(sorted(s), sorted(before), '撤销 puts back the people, in their places, and every receipt');
  assert.throws(() => L.removeFromYear(s, [old.id], NaN), /年份不对/);
});

test('a number is the place in that year\'s list: the same all year, closing up on 1 January', () => {
  const s = L.emptyState();
  const fund = L.addFund(s, { name: '放生', opening: 0 });
  const [a, b, c, d] = ['阿一', '阿二', '阿三', '阿四'].map((name) => L.addMember(s, { fundId: fund.id, name, pledge: 200, startMonth: '2026-01' }));
  L.updateMember(s, b.id, { endMonth: '2026-03' }); // 阿二 stops in March
  L.removeFromYear(s, [c.id], 2027); // 阿三 stops at December 2026
  const rows = (year: number) => L.yearGrid(s, fund.id, year).rows.map((r) => `${r.no} ${r.member.name}`).join();
  const numbers = (year: number) => L.fundMembers(s, fund.id).map((m) => `${L.yearNumbers(s, fund.id, year).get(m.id) ?? '-'} ${m.name}`).join();
  assert.equal(numbers(2026), '1 阿一,2 阿二,3 阿三,4 阿四', 'all through 2026, 阿二 keeps 2 after March, so nobody else\'s number moves');
  assert.equal(rows(2026), numbers(2026), '全年表 has the same numbers');
  const page = (month: string) => L.monthSummary(s, fund.id, month).members.map((m) => `${L.yearNumbers(s, fund.id, 2026).get(m.id)} ${m.name}`).join();
  assert.equal(page('2026-12'), '1 阿一,3 阿三,4 阿四', 'December\'s page skips 2 rather than renumber');
  assert.equal(numbers(2027), '1 阿一,- 阿二,- 阿三,2 阿四', 'on 1 January the numbers close up; who stopped before 2027 has none');
  assert.equal(rows(2027), '1 阿一,2 阿四');
  assert.deepEqual([a.id, d.id].map((id) => L.yearNumbers(s, fund.id, 2027).get(id)), [1, 2]);
});

test('in one year\'s 名单 a person moves past the people of other years', () => {
  const s = L.emptyState();
  const fund = L.addFund(s, { name: '放生', opening: 0 });
  const [a, b, c, d] = ['阿一', '阿二', '阿三', '阿四'].map((name) => L.addMember(s, { fundId: fund.id, name, pledge: 200, startMonth: '2026-01' }));
  L.removeFromYear(s, [b.id], 2027); // 阿二 is not in 2027's list
  const shown = (year: number) => L.yearMembers(s, fund.id, year).map((m) => m.name).join();
  const whole = () => L.fundMembers(s, fund.id).map((m) => m.name).join();
  assert.equal(shown(2027), '阿一,阿三,阿四');
  assert.ok(L.moveMemberToPlaceOf(s, a.id, c.id), 'down: 阿一 goes just after 阿三');
  assert.equal(shown(2027), '阿三,阿一,阿四');
  assert.equal(whole(), '阿二,阿三,阿一,阿四', '阿二, not shown in 2027, stays where he was');
  assert.ok(L.moveMemberToPlaceOf(s, d.id, c.id), 'up: 阿四 goes just before 阿三');
  assert.equal(shown(2027), '阿四,阿三,阿一');
  assert.equal(whole(), '阿二,阿四,阿三,阿一');
  assert.equal(L.moveMemberToPlaceOf(s, d.id, d.id), false);
  assert.equal(shown(2026), '阿二,阿四,阿三,阿一', '2026 still lists all four');
});

test('validation rejects bad input', () => {
  const { s, fund, a } = setup();
  assert.throws(() => L.setReceipt(s, { memberId: a.id, month: '2026-01', amount: 0, date: '2026-01-01' }));
  assert.throws(() => L.setReceipt(s, { memberId: a.id, month: '2026-13', amount: 100, date: '2026-01-01' }));
  assert.throws(() => L.addMember(s, { fundId: fund.id, name: '  ', startMonth: '2026-01' }));
  assert.throws(() => L.addMember(s, { fundId: fund.id, name: 'x', startMonth: '2026-05', endMonth: '2026-04' }));
  assert.throws(() => L.addPayout(s, { fundId: fund.id, month: '2026-01', date: 'bad', amount: 100 }));
});

test('moveMember reorders within a fund', () => {
  const { s, fund, a, b, c } = setup();
  L.moveMember(s, c.id, -1);
  assert.deepEqual(L.fundMembers(s, fund.id).map((m) => m.id), [a.id, c.id, b.id]);
  assert.equal(L.moveMember(s, a.id, -1), false);
});

test('moveMemberTo puts a member at a place in the list', () => {
  const { s, fund, a, b, c } = setup();
  const ids = () => L.fundMembers(s, fund.id).map((m) => m.id);
  assert.equal(L.moveMemberTo(s, a.id, 2), true);
  assert.deepEqual(ids(), [b.id, c.id, a.id]);
  assert.equal(L.moveMemberTo(s, a.id, 0), true);
  assert.deepEqual(ids(), [a.id, b.id, c.id]);
  assert.equal(L.moveMemberTo(s, b.id, 1), false, 'already there');
  assert.equal(L.moveMemberTo(s, b.id, 99), true, 'past the end is the end');
  assert.deepEqual(ids(), [a.id, c.id, b.id]);
  assert.equal(L.moveMemberTo(s, 'nobody', 0), false);
  assert.deepEqual(L.fundMembers(s, fund.id).map((m) => m.order), [1, 2, 3]);
});

test('bulk paste parses names and monthly amounts', () => {
  const rows = L.parseBulkMembers(
    ['1 陈美玲 10', '2. 林志明、黄淑芬 20', '3、李国强，张丽华 20', 'Tan Ah Kow 合家 10', 'Wong Mei Ling RM3', '王小华', '已故刘德明 3/1/2026往生', '', '  郑家合家   5  '].join('\n')
  );
  assert.deepEqual(rows, [
    { name: '陈美玲', pledge: 1000 },
    { name: '林志明、黄淑芬', pledge: 2000 },
    { name: '李国强，张丽华', pledge: 2000 },
    { name: 'Tan Ah Kow 合家', pledge: 1000 },
    { name: 'Wong Mei Ling', pledge: 300 },
    { name: '王小华', pledge: 0 },
    { name: '已故刘德明 3/1/2026往生', pledge: 0 },
    { name: '郑家合家', pledge: 500 },
  ]);
});

test('backup round-trips and import drops broken records', () => {
  const { s, fund, a } = setup();
  L.setReceipt(s, { memberId: a.id, month: '2026-01', amount: 1000, date: '2026-01-09' });
  L.addPayout(s, { fundId: fund.id, month: '2026-01', date: '2026-02-05', amount: 1000 });
  L.setMonthNote(s, fund.id, '2026-01', 'Chiro 9/1');
  const back = L.normalizeState(JSON.parse(L.backupJSON(s)));
  assert.equal(back.dropped, 0);
  assert.deepEqual(back.state.funds, s.funds);
  assert.deepEqual(back.state.members, s.members);
  assert.deepEqual(back.state.receipts, s.receipts);
  assert.deepEqual(back.state.payouts, s.payouts);

  const broken = JSON.parse(JSON.stringify(s));
  broken.receipts.push({ id: 'x', memberId: 'ghost', month: '2026-01', amount: 100, date: '2026-01-01' });
  broken.receipts.push({ ...s.receipts[0], id: 'dup' }); // duplicate person+month
  broken.payouts.push({ id: 'y', fundId: fund.id, month: '2026-01', date: '2026-01-01', amount: -5 });
  const res = L.normalizeState(broken);
  assert.equal(res.dropped, 3);
  assert.equal(res.state.receipts.length, 1);

  assert.throws(() => L.normalizeState({ hello: 1 }), /不是善款簿/);
});

test('CSV export has BOM, header, rows, totals', () => {
  const { s, fund, a } = setup();
  L.setReceipt(s, { memberId: a.id, month: '2026-01', amount: 1000, date: '2026-01-09' });
  L.addPayout(s, { fundId: fund.id, month: '2026-01', date: '2026-02-05', amount: 1000, note: '交给 "Bhante"' });
  const csv = L.yearCSV(s, fund.id, 2026);
  assert.ok(csv.startsWith('﻿'));
  const lines = csv.slice(1).split('\r\n');
  assert.equal(lines[1], '编号,名字,每月,1月,2月,3月,4月,5月,6月,7月,8月,9月,10月,11月,12月,合计');
  assert.equal(lines[2], '1,陈美玲,10,10,,,,,,,,,,,,10');
  assert.ok(lines[3].startsWith('2,Tan Ah Kow 合家,10,-,-,-,,'));
  assert.ok(csv.includes('交钱日期,,2026-02-05'));
});

test('share text summarises the month', () => {
  const { s, fund, a, b } = setup();
  L.setReceipt(s, { memberId: a.id, month: '2026-05', amount: 1000, date: '2026-05-01' });
  L.addPayout(s, { fundId: fund.id, month: '2026-05', date: '2026-05-07', amount: 1000, note: '交给 Bhante' });
  const t = L.monthShareText(s, fund.id, '2026-05');
  assert.match(t, /【Bhante 医疗费用】2026年5月/);
  assert.match(t, /已收 1\/3 人：RM 10/);
  assert.match(t, /未收：Tan Ah Kow 合家、王小华/);
  assert.match(t, /交出 7\/5：RM 10（交给 Bhante）/);
  assert.ok(b);
});

// ---------------------------------------------------------------- offerings (供养)
function lunch(s: State, over: Partial<OfferingInput> = {}) {
  return L.addOffering(s, {
    date: '2026-11-14',
    recipient: '法悦林僧团午餐',
    lines: [{ name: '吴晶晶', amount: 100 }, { name: '吴美璇', amount: 790 }, { name: '李伟铨', amount: 1000 }, { name: '没给的人', amount: null }],
    dedication: '吴门历代祖先\n十方法界一切众生',
    ...over,
  });
}

test('an offering keeps the people who gave, adds them up, and touches no fund', () => {
  const { s, fund } = setup();
  const before = L.cashOnHand(s, fund.id);
  const o = lunch(s);
  assert.deepEqual(o.lines.map((l) => l.name), ['吴晶晶', '吴美璇', '李伟铨'], 'a name with no amount is left out');
  assert.equal(L.offeringTotal(o), 1890);
  assert.equal(o.dedication, '吴门历代祖先\n十方法界一切众生', 'the dedication keeps its lines');
  assert.equal(L.cashOnHand(s, fund.id), before);
  assert.equal(s.receipts.length, 0);
});

test('an offering needs a date, who it is for, and at least one amount', () => {
  const { s } = setup();
  assert.throws(() => lunch(s, { date: '14/11/2026' }), /日期/);
  assert.throws(() => lunch(s, { recipient: '  ' }), /供养给谁/);
  assert.throws(() => lunch(s, { lines: [{ name: '吴晶晶', amount: null }] }), /至少/);
  assert.throws(() => lunch(s, { lines: [{ name: '', amount: 500 }] }), /名字/);
  assert.throws(() => lunch(s, { lines: [{ name: '吴晶晶', amount: -5 }] }), /金额/);
  assert.equal(s.offerings.length, 0, 'nothing was saved');
});

test('offerings list newest first, and can be changed, deleted and put back', () => {
  const { s } = setup();
  const a = lunch(s, { date: '2026-11-13' });
  const b = lunch(s, { date: '2026-11-15' });
  assert.deepEqual(L.offeringsSorted(s).map((o) => o.date), ['2026-11-15', '2026-11-13']);
  L.updateOffering(s, a.id, { date: '2026-11-17', recipient: 'General Fund', lines: [{ name: '吴晶晶', amount: 3000 }] });
  assert.equal(L.getOffering(s, a.id)!.recipient, 'General Fund');
  assert.equal(L.offeringsSorted(s)[0].id, a.id);
  const removed = L.removeOffering(s, b.id);
  assert.equal(s.offerings.length, 1);
  L.restoreOffering(s, removed);
  L.restoreOffering(s, removed);
  assert.equal(s.offerings.length, 2, 'putting it back twice adds it once');
});

test('offerings survive a backup, and a backup from before offerings still loads', () => {
  const { s } = setup();
  const o = lunch(s);
  const { state, dropped } = L.normalizeState(JSON.parse(L.backupJSON(s)));
  assert.equal(dropped, 0);
  assert.deepEqual(state.offerings, [{ id: o.id, date: o.date, recipient: o.recipient, lines: o.lines, dedication: o.dedication, note: '', createdAt: o.createdAt }]);

  const old = JSON.parse(L.backupJSON(s));
  delete old.data.offerings;
  assert.deepEqual(L.normalizeState(old).state.offerings, [], 'a 2.0.0 backup has no offerings');

  const bad = JSON.parse(L.backupJSON(s));
  bad.data.offerings.push({ id: 'x', date: 'nope', recipient: 'A', lines: [{ name: 'a', amount: 1 }] }, { id: o.id, date: o.date, recipient: 'copy', lines: o.lines }, { id: 'y', date: o.date, recipient: 'A', lines: [] });
  const cleaned = L.normalizeState(bad);
  assert.equal(cleaned.dropped, 3, 'bad date, repeated id and no lines are dropped');
  assert.equal(cleaned.state.offerings.length, 1);
});

test('offering share text lists everyone, the total and the dedication', () => {
  const { s } = setup();
  const t = L.offeringShareText(lunch(s));
  assert.match(t, /【供养 法悦林僧团午餐】14\/11\/2026/);
  assert.match(t, /吴美璇：7\.90/);
  assert.match(t, /合计：RM 18\.90/);
  assert.match(t, /回向功德给：\n吴门历代祖先/);
});
