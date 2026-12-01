/**
 * calculations.test.mjs
 *
 * Unit tests for dorm financial calculations and Asia/Dhaka date helpers.
 *
 * Run with:
 *   node server/src/utils/calculations.test.mjs
 */

import assert from 'node:assert/strict';
import {
  calculateTotalGroceryCost,
  calculateTotalCommonCost,
  calculateTotalExpense,
  calculateMealRate,
  calculateCommonCostPerMember,
  calculateMemberBill,
  roundTwo,
} from './calculations.js';
import {
  getDhakaNow,
  resolveMonthYear,
  getDhakaMonthRange,
  parseCalendarDate,
  toUTCMidnight,
} from './date.js';

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✅ ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ ${name}`);
    console.error(`     ${err.message}`);
    failed++;
  }
}

console.log('\n--- 1. Financial Calculations ---');

test('roundTwo handles undefined, null, NaN, and normal decimals safely', () => {
  assert.equal(roundTwo(undefined), 0);
  assert.equal(roundTwo(null), 0);
  assert.equal(roundTwo(Number.NaN), 0);
  assert.equal(roundTwo(12.345), 12.35);
  assert.equal(roundTwo(-56.054), -56.05);
});

test('calculateMealRate returns 0 when totalMeals is 0', () => {
  assert.equal(calculateMealRate(1500, 0), 0);
  assert.equal(calculateMealRate(1500, -2), 0);
});

test('calculateMealRate rounds groceryCost / totalMeals to 2 decimals', () => {
  assert.equal(calculateMealRate(1000, 30), 33.33);
  assert.equal(calculateMealRate(2400, 30), 80);
});

test('calculateCommonCostPerMember handles zero active members safely', () => {
  assert.equal(calculateCommonCostPerMember(600, 0), 0);
  assert.equal(calculateCommonCostPerMember(600, 6), 100);
  assert.equal(calculateCommonCostPerMember(500, 3), 166.67);
});

test('expense totals and member monthly accounting without carry-forward', () => {
  const expenses = [
    { expenseType: 'Grocery', amount: 1200 },
    { expenseType: 'Grocery', amount: 800 },
    { expenseType: 'Common', amount: 600 },
  ];
  const grocery = calculateTotalGroceryCost(expenses);
  const common = calculateTotalCommonCost(expenses);
  const totalExpense = calculateTotalExpense(grocery, common);

  assert.equal(grocery, 2000);
  assert.equal(common, 600);
  assert.equal(totalExpense, 2600);

  const mealRate = calculateMealRate(grocery, 25);
  const commonPerMember = calculateCommonCostPerMember(common, 4);
  const bill = calculateMemberBill(10, mealRate, commonPerMember);

  assert.equal(mealRate, 80);
  assert.equal(commonPerMember, 150);
  assert.equal(bill.foodCost, 800);
  assert.equal(bill.totalAmount, 950);

  // Per-month balance uses only current month payments (no carry-forward)
  const paidThisMonth = 1100;
  const afterMeal = roundTwo(paidThisMonth - bill.totalAmount);
  assert.equal(afterMeal, 150);
});

console.log('\n--- 2. Asia/Dhaka (UTC+6) Date & Month Boundaries ---');

test('getDhakaNow resolves Dhaka calendar date across midnight UTC boundary', () => {
  // 2026-11-30T19:30:00.000Z is 2026-12-01 01:30:00 +06:00
  const utcLateNov30 = new Date('2026-11-30T19:30:00.000Z');
  const dhaka = getDhakaNow(utcLateNov30);
  assert.equal(dhaka.year, 2026);
  assert.equal(dhaka.month, 12);
  assert.equal(dhaka.day, 1);
  assert.equal(dhaka.dateString, '2026-12-01');
});

test('resolveMonthYear respects explicit query params and falls back to Dhaka time', () => {
  const utcLateNov30 = new Date('2026-11-30T19:30:00.000Z');
  assert.deepEqual(resolveMonthYear({}, utcLateNov30), { month: 12, year: 2026 });
  assert.deepEqual(resolveMonthYear({ month: '10', year: '2026' }, utcLateNov30), { month: 10, year: 2026 });
});

test('getDhakaMonthRange spans midnight-to-midnight in UTC+6', () => {
  const { start, end } = getDhakaMonthRange(12, 2026);
  assert.equal(start.toISOString(), '2026-11-30T18:00:00.000Z');
  assert.equal(end.toISOString(), '2026-12-31T18:00:00.000Z');
});

test('parseCalendarDate preserves YYYY-MM-DD strings and converts Date objects in Dhaka', () => {
  const fromStr = parseCalendarDate('2026-12-01');
  assert.equal(fromStr.date.toISOString(), '2026-12-01T00:00:00.000Z');
  assert.equal(fromStr.month, 12);
  assert.equal(fromStr.year, 2026);

  const fromUtcMidnight = toUTCMidnight(new Date('2026-11-30T19:00:00.000Z'));
  assert.equal(fromUtcMidnight.toISOString(), '2026-12-01T00:00:00.000Z');
});

console.log(`\n${'─'.repeat(50)}`);
console.log(`Calculations & Date Tests: ${passed} passed, ${failed} failed`);
if (failed > 0) {
  process.exit(1);
}
