import { auth } from '../config/firebase.js';
import User from '../models/user.model.js';
import jwt from 'jsonwebtoken';
import { sendSuccess, sendError } from '../utils/apiResponse.js';
import { AppError } from '../utils/AppError.js';
import Member from '../models/member.model.js';
import { cacheInvalidator } from '../utils/cacheInvalidator.js';

/**
 * POST /api/auth/google
 * Verifies Firebase ID token → creates/finds user → returns our JWT
 */
export const googleLogin = async (req, res, next) => {
  try {
    const { idToken } = req.body;
    if (!idToken) return next(new AppError('Firebase ID token is required', 400));

    // Verify with Firebase Admin
    const decoded = await auth.verifyIdToken(idToken);
    const { uid, email, name, picture } = decoded;

    // Find or create user
    let user = await User.findOne({ firebaseUid: uid });
    if (!user) {
      user = await User.create({
        firebaseUid: uid,
        email,
        displayName: name || email.split('@')[0],
        photoURL: picture || null,
        role: 'member', // default role — manager promotes manually
      });
      await cacheInvalidator.invalidateUsers({ id: user._id });
    }

    if (!user.isActive) {
      return next(new AppError('Your account has been deactivated. Contact the manager.', 403));
    }

    // Issue our own JWT with long-lived default (30 days)
    const token = jwt.sign(
      { id: user._id, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '30d' }
    );

    return sendSuccess(res, { token, user }, 'Login successful', 200);
  } catch (err) {
    // Firebase verification failure
    if (typeof err.code === 'string' && err.code.startsWith('auth/')) {
      return next(new AppError('Invalid or expired Firebase token', 401));
    }
    next(err);
  }
};

/**
 * POST /api/auth/refresh
 * Refreshes an authenticated session. Accepts either:
 * 1. Firebase ID token in body { idToken }
 * 2. Active backend JWT in Authorization header
 * Issues a fresh 30-day JWT without requiring the user to re-authenticate.
 */
export const refreshToken = async (req, res, next) => {
  try {
    const { idToken } = req.body || {};

    // Strategy 1: Firebase ID Token
    if (idToken) {
      const decoded = await auth.verifyIdToken(idToken);
      const user = await User.findOne({ firebaseUid: decoded.uid });
      if (!user) return next(new AppError('User not found', 404));
      if (!user.isActive) return next(new AppError('Your account has been deactivated. Contact the manager.', 403));

      const token = jwt.sign(
        { id: user._id, role: user.role },
        process.env.JWT_SECRET,
        { expiresIn: process.env.JWT_EXPIRES_IN || '30d' }
      );
      return sendSuccess(res, { token, user }, 'Token refreshed successfully');
    }

    // Strategy 2: Existing valid JWT in Authorization header
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer ')) {
      const oldToken = authHeader.split(' ')[1];
      const decoded = jwt.verify(oldToken, process.env.JWT_SECRET);
      const user = await User.findById(decoded.id);
      if (!user) return next(new AppError('User not found', 404));
      if (!user.isActive) return next(new AppError('Your account has been deactivated. Contact the manager.', 403));

      const token = jwt.sign(
        { id: user._id, role: user.role },
        process.env.JWT_SECRET,
        { expiresIn: process.env.JWT_EXPIRES_IN || '30d' }
      );
      return sendSuccess(res, { token, user }, 'Token refreshed successfully');
    }

    return next(new AppError('Firebase ID token or Authorization header is required to refresh', 400));
  } catch (err) {
    if (typeof err.code === 'string' && err.code.startsWith('auth/')) {
      return next(new AppError('Invalid or expired Firebase token', 401));
    }
    next(err);
  }
};

/**
 * GET /api/auth/me
 * Returns the current authenticated user (from req.user set by requireAuth middleware)
 * Also ensures managers have a Member profile created automatically.
 */
export const getMe = async (req, res, next) => {
  try {
    if (req.user.role === 'manager') {
      const existingMember = await Member.findOne({ userId: req.user._id });
      if (!existingMember) {
        const latest = await Member.findOne({ memberId: /^MEM-\d+$/ }).sort({ memberId: -1 }).select('memberId');
        const lastNum = latest ? parseInt(latest.memberId.replace('MEM-', ''), 10) : 0;
        const memberId = `MEM-${String((Number.isNaN(lastNum) ? 0 : lastNum) + 1).padStart(3, '0')}`;
        const created = await Member.create({
          userId: req.user._id,
          memberId,
          status: 'active'
        });
        await cacheInvalidator.invalidateMembers({ memberId: created._id, userId: req.user._id });
      }
    }
    sendSuccess(res, req.user, 'User retrieved');
  } catch (err) { next(err); }
};

/**
 * POST /api/auth/logout
 * For JWT, logout is handled client-side (drop the token).
 * This endpoint exists for completeness and future token blacklisting.
 */
export const logout = (_req, res) => {
  sendSuccess(res, null, 'Logged out successfully');
};
