import Member from '../models/member.model.js';
import Room from '../models/room.model.js';
import Payment from '../models/payment.model.js';
import Expense from '../models/expense.model.js';
import Complaint from '../models/complaint.model.js';
import Notice from '../models/notice.model.js';
import MealEntry from '../models/mealEntry.model.js';
import Notification from '../models/notification.model.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { notFoundError } from '../utils/AppError.js';
import { resolveMonthYear, getDhakaMonthRange } from '../utils/date.js';
import {
  calculateTotalGroceryCost,
  calculateTotalCommonCost,
  calculateTotalExpense,
  calculateMealRate,
  calculateCommonCostPerMember,
  roundTwo,
} from '../utils/calculations.js';

export const getManagerDashboard = async (req, res, next) => {
  try {
    const { month, year } = resolveMonthYear(req.query);
    const { start: monthStart, end: monthEnd } = getDhakaMonthRange(month, year);

    const [
      totalMembers,
      activeMembers,
      totalRooms,
      occupiedRooms,
      recentComplaints,
      paymentAgg,
      expenses,
      recentNotifications,
      totalMealsAgg,
    ] = await Promise.all([
      Member.countDocuments(),
      Member.countDocuments({ status: 'active' }),
      Room.countDocuments(),
      Room.countDocuments({ status: 'occupied' }),
      Complaint.find({ status: 'open' })
        .sort({ createdAt: -1 })
        .limit(5)
        .populate({ path: 'memberId', populate: { path: 'userId', select: 'displayName' } }),
      Payment.aggregate([
        { $match: { paidAt: { $gte: monthStart, $lt: monthEnd } } },
        { $group: { _id: '$memberId', total: { $sum: '$amount' } } },
      ]),
      Expense.find({ month, year }),
      Notification.find({ userId: req.user._id }).sort({ createdAt: -1 }).limit(5),
      MealEntry.aggregate([
        { $match: { month, year } },
        { $group: { _id: null, total: { $sum: '$mealCount' } } },
      ]),
    ]);

    const monthlyIncome = roundTwo(
      paymentAgg.reduce((sum, p) => sum + (p.total || 0), 0)
    );

    const groceryCost = roundTwo(calculateTotalGroceryCost(expenses));
    const commonCost = roundTwo(calculateTotalCommonCost(expenses));
    const totalExpenses = roundTwo(calculateTotalExpense(groceryCost, commonCost));
    const totalMeals = totalMealsAgg[0]?.total || 0;
    const mealRate = calculateMealRate(groceryCost, totalMeals);
    const commonCostPerMember = calculateCommonCostPerMember(commonCost, activeMembers);

    const overview = {
      totalMembers,
      activeMembers,
      totalRooms,
      occupiedRooms,
      availableRooms: Math.max(0, totalRooms - occupiedRooms),
      monthlyIncome,
      monthlyExpenses: totalExpenses,
      netBalance: roundTwo(monthlyIncome - totalExpenses),
      groceryCost,
      commonCost,
      totalMeals,
      mealRate,
      commonCostPerMember,
    };

    sendSuccess(res, { overview, recentComplaints, recentNotifications }, 'Manager dashboard data retrieved');
  } catch (err) {
    next(err);
  }
};

export const getMemberDashboard = async (req, res, next) => {
  try {
    const member = await Member.findOne({ userId: req.user._id }).populate('roomId');
    if (!member) return next(notFoundError('Member profile'));

    const { month, year } = resolveMonthYear(req.query);
    const { start: monthStart, end: monthEnd } = getDhakaMonthRange(month, year);

    const [
      notices,
      mealStats,
      recentNotifications,
      monthlyIncomeAgg,
      expenses,
      activeMembersCount,
      totalMealsAgg,
      memberPaymentsAgg,
    ] = await Promise.all([
      Notice.find({ isPublished: true }).sort({ isPinned: -1, createdAt: -1 }).limit(5),
      MealEntry.aggregate([
        { $match: { memberId: member._id, month, year } },
        { $group: { _id: null, total: { $sum: '$mealCount' } } },
      ]),
      Notification.find({ userId: req.user._id }).sort({ createdAt: -1 }).limit(5),
      Payment.aggregate([
        { $match: { paidAt: { $gte: monthStart, $lt: monthEnd } } },
        { $group: { _id: '$memberId', totalPaid: { $sum: '$amount' } } },
      ]),
      Expense.find({ month, year }),
      Member.countDocuments({ status: 'active' }),
      MealEntry.aggregate([
        { $match: { month, year } },
        { $group: { _id: null, total: { $sum: '$mealCount' } } },
      ]),
      Payment.aggregate([
        { $match: { memberId: member._id, paidAt: { $gte: monthStart, $lt: monthEnd } } },
        { $group: { _id: null, total: { $sum: '$amount' } } },
      ]),
    ]);

    const dormIncome = roundTwo(
      monthlyIncomeAgg.reduce((sum, p) => sum + (p.totalPaid || 0), 0)
    );
    const memberPaidThisMonth = roundTwo(memberPaymentsAgg[0]?.total || 0);

    const mealThisMonth = mealStats[0]?.total || 0;
    const groceryCost = roundTwo(calculateTotalGroceryCost(expenses));
    const commonCost = roundTwo(calculateTotalCommonCost(expenses));
    const dormExpenses = roundTwo(calculateTotalExpense(groceryCost, commonCost));
    const dormRemaining = roundTwo(dormIncome - dormExpenses);

    const totalMeals = totalMealsAgg[0]?.total || 0;
    const mealRate = calculateMealRate(groceryCost, totalMeals);
    const commonCostPerMember = calculateCommonCostPerMember(commonCost, activeMembersCount);

    sendSuccess(
      res,
      {
        member,
        room: member.roomId,
        notices,
        mealThisMonth,
        recentNotifications,
        dormIncome,
        dormExpenses,
        dormRemaining,
        groceryCost,
        commonCost,
        totalMeals,
        mealRate,
        commonCostPerMember,
        memberPaidThisMonth,
      },
      'Member dashboard data retrieved'
    );
  } catch (err) {
    next(err);
  }
};

export const getCommunityStats = async (req, res, next) => {
  try {
    const { month, year } = resolveMonthYear(req.query);
    const { start: monthStart, end: monthEnd } = getDhakaMonthRange(month, year);

    const [members, mealStats, paymentStats] = await Promise.all([
      Member.find({ status: 'active' })
        .populate('userId', 'displayName photoURL email')
        .populate('roomId', 'roomNumber'),
      MealEntry.aggregate([
        { $match: { month, year } },
        { $group: { _id: '$memberId', totalMeals: { $sum: '$mealCount' } } },
      ]),
      Payment.aggregate([
        { $match: { paidAt: { $gte: monthStart, $lt: monthEnd } } },
        { $group: { _id: '$memberId', totalPaid: { $sum: '$amount' } } },
      ]),
    ]);

    const mealMap = mealStats.reduce((acc, stat) => ({ ...acc, [stat._id.toString()]: stat.totalMeals }), {});
    const paymentMap = paymentStats.reduce((acc, stat) => ({ ...acc, [stat._id.toString()]: stat.totalPaid }), {});

    const communityData = members.map((m) => {
      const mid = m._id.toString();
      return {
        memberId: m.memberId,
        name: m.userId?.displayName || 'Unknown',
        photoURL: m.userId?.photoURL || null,
        room: m.roomId,
        totalMeals: mealMap[mid] || 0,
        totalPaid: roundTwo(paymentMap[mid] || 0),
      };
    });

    communityData.sort((a, b) => a.name.localeCompare(b.name));

    sendSuccess(res, communityData, 'Community stats retrieved');
  } catch (err) {
    next(err);
  }
};
