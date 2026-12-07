import { User } from "../models";

// Use after verifyToken. The login token carries the user's Customer/Tenant
// record (with user_id) but not the role, so the role is read from the users
// table on each request.
const requireRole =
  (...roles: string[]) =>
  async (req: any, res: any, next: any) => {
    try {
      const userId = req.user?.user_id;
      const user: any = userId
        ? await User.findByPk(userId, { attributes: ["id", "role"] })
        : null;
      if (!user || !roles.includes(user.role)) {
        return res.status(403).json({
          statusCode: 403,
          message: "You don't have permission to do this.",
        });
      }
      req.role = user.role;
      next();
    } catch (error: any) {
      return res.status(500).json({ statusCode: 500, message: error.message });
    }
  };

export default requireRole;
