import MealEntry from '../models/mealEntry.model.js';
import Member from '../models/member.model.js';
import '../models/room.model.js';
import Expense from '../models/expense.model.js';
import Payment from '../models/payment.model.js';
import WeeklyMealPlan from '../models/weeklyMealPlan.model.js';
import { sendSuccess, parsePagination, buildPagination } from '../utils/apiResponse.js';
import { notFoundError } from '../utils/AppError.js';
import { cacheInvalidator } from '../utils/cacheInvalidator.js';
import { resolveMonthYear, getDhakaMonthRange, parseCalendarDate, toUTCMidnight } from '../utils/date.js';
import { calculateMealRate, calculateCommonCostPerMember, roundTwo } from '../utils/calculations.js';

export const getMealEntries = async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req.query);
    const { memberId, month, year, date } = req.query;
    const filter = {};
    if (memberId) filter.memberId = memberId;
    if (month) filter.month = Number(month);
    if (year) filter.year = Number(year);
    if (date) {
      const { date: d } = parseCalendarDate(date);
      const nextDate = new Date(d.getTime() + 86400000);
      filter.date = { $gte: d, $lt: nextDate };
    }
    const [entries, total] = await Promise.all([
      MealEntry.find(filter)
        .populate({ path: 'memberId', populate: { path: 'userId', select: 'displayName' } })
        .sort({ date: -1 })
        .skip(skip)
        .limit(limit),
      MealEntry.countDocuments(filter),
    ]);
    sendSuccess(res, entries, 'Meal entries retrieved', 200, buildPagination(page, limit, total));
  } catch (err) {
    next(err);
  }
};

export const getMonthlySummary = async (req, res, next) => {
  try {
    const { month, year } = req.query;
    const match = {};
    if (month) match.month = Number(month);
    if (year) match.year = Number(year);
    const summary = await MealEntry.aggregate([
      { $match: match },
      {
        $group: {
          _id: '$memberId',
          totalMeals: { $sum: '$mealCount' },
        },
      },
      { $sort: { totalMeals: -1 } },
    ]);
    sendSuccess(res, summary, 'Monthly meal summary retrieved');
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/meals/monthly-detail?month=7&year=2026
 *
 * Returns per-member meal totals, expenses, meal rate, actual payments made
 * in that month, and net balance (paidAmount - totalCost).
 * Month boundaries are evaluated in the Asia/Dhaka timezone (UTC+6).
 */
export const getMonthlyDetail = async (req, res, next) => {
  try {
    const { month, year } = resolveMonthYear(req.query);
    const { start: monthStart, end: monthEnd } = getDhakaMonthRange(month, year);

    const [mealAgg, expenseAgg, paymentAgg, allMembers] = await Promise.all([
      MealEntry.aggregate([
        { $match: { month, year } },
        {
          $group: {
            _id: '$memberId',
            totalLunch: { $sum: '$lunch' },
            totalDinner: { $sum: '$dinner' },
            totalMeals: { $sum: '$mealCount' },
          },
        },
      ]),
      Expense.aggregate([
        { $match: { month, year } },
        {
          $group: {
            _id: null,
            totalExpense: { $sum: '$amount' },
            groceryTotal: {
              $sum: { $cond: [{ $eq: ['$expenseType', 'Grocery'] }, '$amount', 0] },
            },
            commonTotal: {
              $sum: { $cond: [{ $eq: ['$expenseType', 'Common'] }, '$amount', 0] },
            },
          },
        },
      ]),
      Payment.aggregate([
        { $match: { paidAt: { $gte: monthStart, $lt: monthEnd } } },
        { $group: { _id: '$memberId', totalPaid: { $sum: '$amount' } } },
      ]),
      Member.find({ status: 'active' })
        .populate('userId', 'displayName email photoURL')
        .populate('roomId', 'roomNumber'),
    ]);

    const totalExpense = roundTwo(expenseAgg[0]?.totalExpense || 0);
    const groceryTotal = roundTwo(expenseAgg[0]?.groceryTotal || 0);
    const commonTotal = roundTwo(expenseAgg[0]?.commonTotal || 0);

    const totalMeals = mealAgg.reduce((s, m) => s + m.totalMeals, 0);
    const mealRate = calculateMealRate(groceryTotal, totalMeals);
    const commonCostPerMember = calculateCommonCostPerMember(commonTotal, allMembers.length);

    const mealMap = {};
    mealAgg.forEach((m) => {
      mealMap[m._id.toString()] = m;
    });

    const paymentMap = {};
    paymentAgg.forEach((p) => {
      paymentMap[p._id.toString()] = p.totalPaid;
    });

    const members = allMembers.map((member) => {
      const mid = member._id.toString();
      const meals = mealMap[mid] || { totalLunch: 0, totalDinner: 0, totalMeals: 0 };

      const mealCost = roundTwo(meals.totalMeals * mealRate);
      const commonCost = commonCostPerMember;
      const totalCost = roundTwo(mealCost + commonCost);
      const paidAmount = roundTwo(paymentMap[mid] || 0);
      const afterMeal = roundTwo(paidAmount - totalCost);

      return {
        memberId: mid,
        name: member.userId?.displayName || 'Unknown',
        email: member.userId?.email,
        photoURL: member.userId?.photoURL,
        roomNumber: member.roomId?.roomNumber,
        totalLunch: meals.totalLunch,
        totalDinner: meals.totalDinner,
        totalMeals: meals.totalMeals,
        mealCost,
        commonCostPerMember: commonCost,
        totalCost,
        paidAmount,
        afterMeal,
      };
    });

    members.sort((a, b) => a.name.localeCompare(b.name));

    sendSuccess(
      res,
      {
        month,
        year,
        totalExpense,
        groceryTotal,
        commonTotal,
        commonCostPerMember,
        totalMeals,
        mealRate,
        members,
      },
      'Monthly meal detail retrieved'
    );
  } catch (err) {
    next(err);
  }
};

export const createMealEntry = async (req, res, next) => {
  try {
    const { date, month, year } = parseCalendarDate(req.body.date);
    const entry = await MealEntry.create({
      ...req.body,
      date,
      month,
      year,
      addedBy: req.user._id,
    });

    await cacheInvalidator.invalidateMeals({ memberId: req.body.memberId });

    sendSuccess(res, entry, 'Meal entry created', 201);
  } catch (err) {
    next(err);
  }
};

export const updateMealEntry = async (req, res, next) => {
  try {
    const entry = await MealEntry.findById(req.params.id);
    if (!entry) return next(notFoundError('Meal entry'));

    if (req.body.lunch !== undefined) entry.lunch = Number(req.body.lunch);
    if (req.body.dinner !== undefined) entry.dinner = Number(req.body.dinner);
    if (req.body.note !== undefined) entry.note = req.body.note;
    if (req.body.memberId !== undefined) entry.memberId = req.body.memberId;
    if (req.body.date !== undefined) {
      const { date, month, year } = parseCalendarDate(req.body.date);
      entry.date = date;
      entry.month = month;
      entry.year = year;
    }

    // Save triggers pre('save') to keep mealCount = lunch + dinner in sync
    await entry.save();

    await cacheInvalidator.invalidateMeals({ memberId: entry.memberId });

    sendSuccess(res, entry, 'Meal entry updated');
  } catch (err) {
    next(err);
  }
};

export const deleteMealEntry = async (req, res, next) => {
  try {
    const entry = await MealEntry.findByIdAndDelete(req.params.id);
    if (!entry) return next(notFoundError('Meal entry'));

    await cacheInvalidator.invalidateMeals({ memberId: entry.memberId });

    sendSuccess(res, null, 'Meal entry deleted');
  } catch (err) {
    next(err);
  }
};

export const createBulkMealEntries = async (req, res, next) => {
  try {
    const { entries } = req.body;
    if (!entries || !Array.isArray(entries)) {
      return res.status(400).json({ success: false, message: 'Invalid entries data' });
    }

    const operations = entries.map((entry) => {
      const { date, month, year } = parseCalendarDate(entry.date);
      const lunch = entry.lunch !== undefined ? Number(entry.lunch) : (entry.mealCount ?? 0);
      const dinner = entry.dinner !== undefined ? Number(entry.dinner) : 0;
      const memberId = entry.member || entry.memberId;

      return {
        updateOne: {
          filter: { memberId, date },
          update: {
            $set: {
              date,
              lunch,
              dinner,
              mealCount: lunch + dinner,
              month,
              year,
              addedBy: req.user._id,
            },
          },
          upsert: true,
        },
      };
    });

    if (operations.length > 0) {
      await MealEntry.bulkWrite(operations);
    }

    await cacheInvalidator.invalidateMeals();

    sendSuccess(res, null, 'Bulk meal entries saved successfully', 201);
  } catch (err) {
    next(err);
  }
};

export const getMyMeals = async (req, res, next) => {
  try {
    const member = await Member.findOne({ userId: req.user._id });
    if (!member) return next(notFoundError('Member profile'));

    const { month, year } = resolveMonthYear(req.query);

    const meals = await MealEntry.find({ memberId: member._id, month, year }).sort({ date: -1 });
    sendSuccess(res, meals, 'My meals retrieved');
  } catch (err) {
    next(err);
  }
};

const getMondayMidnightUTC = (dateString) => {
  const d = toUTCMidnight(dateString || new Date());
  const day = d.getUTCDay();
  const diff = d.getUTCDate() - day + (day === 0 ? -6 : 1);
  d.setUTCDate(diff);
  return d;
};

export const getWeeklyPlan = async (req, res, next) => {
  try {
    const weekStart = getMondayMidnightUTC(req.query.date);

    let plan = await WeeklyMealPlan.findOne({ weekStart });

    if (!plan) {
      const previousPlan = await WeeklyMealPlan.findOne({ weekStart: { $lt: weekStart } }).sort({ weekStart: -1 });

      const defaultDays = previousPlan
        ? previousPlan.days.map((d) => ({
            dayName: d.dayName,
            lunch: d.lunch,
            dinner: d.dinner,
            lunchNote: d.lunchNote || '',
            dinnerNote: d.dinnerNote || '',
          }))
        : ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map((dayName) => ({
            dayName,
            lunch: true,
            dinner: true,
            lunchNote: '',
            dinnerNote: '',
          }));

      plan = await WeeklyMealPlan.create({
        weekStart,
        days: defaultDays,
      });
    }

    sendSuccess(res, plan, 'Weekly meal plan retrieved');
  } catch (err) {
    next(err);
  }
};

export const upsertWeeklyPlan = async (req, res, next) => {
  try {
    const weekStart = getMondayMidnightUTC(req.body.weekStart || req.query.date);
    const { days } = req.body;

    if (!days || !Array.isArray(days)) {
      return res.status(400).json({ success: false, message: 'Invalid days data' });
    }

    let plan = await WeeklyMealPlan.findOne({ weekStart });

    if (plan) {
      plan.days = days;
      plan.updatedBy = req.user._id;
      await plan.save();
    } else {
      plan = await WeeklyMealPlan.create({
        weekStart,
        days,
        updatedBy: req.user._id,
      });
    }

    await cacheInvalidator.invalidateWeeklyPlan();

    sendSuccess(res, plan, 'Weekly meal plan updated');
  } catch (err) {
    next(err);
  }
};
