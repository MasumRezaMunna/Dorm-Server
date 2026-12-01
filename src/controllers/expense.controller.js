import Expense from '../models/expense.model.js';
import { sendSuccess, parsePagination, buildPagination } from '../utils/apiResponse.js';
import { notFoundError } from '../utils/AppError.js';
import { calculateTotalGroceryCost, calculateTotalCommonCost, roundTwo } from '../utils/calculations.js';
import { cacheInvalidator } from '../utils/cacheInvalidator.js';
import { parseCalendarDate } from '../utils/date.js';

export const getExpenses = async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req.query);
    const { expenseType, month, year } = req.query;
    const filter = {};
    if (expenseType) filter.expenseType = expenseType;
    if (month) filter.month = Number(month);
    if (year) filter.year = Number(year);
    const [expenses, total] = await Promise.all([
      Expense.find(filter).populate('createdBy', 'displayName').sort({ date: -1 }).skip(skip).limit(limit),
      Expense.countDocuments(filter),
    ]);
    sendSuccess(res, expenses, 'Expenses retrieved', 200, buildPagination(page, limit, total));
  } catch (err) { next(err); }
};

// Read-only expense view for members (no auth restriction to manager)
export const getMemberExpenses = async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req.query);
    const { expenseType, month, year } = req.query;
    const filter = {};
    if (expenseType) filter.expenseType = expenseType;
    if (month) filter.month = Number(month);
    if (year) filter.year = Number(year);
    const [expenses, total] = await Promise.all([
      Expense.find(filter).populate('createdBy', 'displayName').sort({ date: -1 }).skip(skip).limit(limit),
      Expense.countDocuments(filter),
    ]);
    // Attach summary totals
    const allExpenses = await Expense.find(filter);
    const groceryCost = roundTwo(calculateTotalGroceryCost(allExpenses));
    const commonCost = roundTwo(calculateTotalCommonCost(allExpenses));
    sendSuccess(res, { expenses, groceryCost, commonCost, grandTotal: roundTwo(groceryCost + commonCost) }, 'Expenses retrieved', 200, buildPagination(page, limit, total));
  } catch (err) { next(err); }
};

export const getExpenseSummary = async (req, res, next) => {
  try {
    const { month, year } = req.query;
    const match = {};
    if (month) match.month = Number(month);
    if (year) match.year = Number(year);
    const summary = await Expense.aggregate([
      { $match: match },
      { $group: { _id: '$expenseType', total: { $sum: '$amount' }, count: { $sum: 1 } } },
      { $sort: { total: -1 } },
    ]);
    const grandTotal = summary.reduce((acc, s) => acc + s.total, 0);
    sendSuccess(res, { summary, grandTotal }, 'Expense summary retrieved');
  } catch (err) { next(err); }
};

export const createExpense = async (req, res, next) => {
  try {
    const { date, month, year } = parseCalendarDate(req.body.date);
    const expense = await Expense.create({ ...req.body, date, month, year, createdBy: req.user._id });

    // Invalidate expense & financial caches
    await cacheInvalidator.invalidateExpenses();

    sendSuccess(res, expense, 'Expense added', 201);
  } catch (err) { next(err); }
};

export const updateExpense = async (req, res, next) => {
  try {
    const updateData = { ...req.body };
    if (req.body.date !== undefined) {
      const { date, month, year } = parseCalendarDate(req.body.date);
      updateData.date = date;
      updateData.month = month;
      updateData.year = year;
    }

    const expense = await Expense.findByIdAndUpdate(req.params.id, updateData, { new: true, runValidators: true });
    if (!expense) return next(notFoundError('Expense'));

    // Invalidate expense & financial caches
    await cacheInvalidator.invalidateExpenses();

    sendSuccess(res, expense, 'Expense updated');
  } catch (err) { next(err); }
};

export const deleteExpense = async (req, res, next) => {
  try {
    const expense = await Expense.findByIdAndDelete(req.params.id);
    if (!expense) return next(notFoundError('Expense'));

    // Invalidate expense & financial caches
    await cacheInvalidator.invalidateExpenses();

    sendSuccess(res, null, 'Expense deleted');
  } catch (err) { next(err); }
};
