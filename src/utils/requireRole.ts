import { Customer, Tenant, User } from "../models";

// Use after verifyToken. The login token carries the user's Customer (or, for
// tenants, Tenant) record — its id, name and is_verified — but not the user id
// or role. So: token id → customers/tenants row → user_id → users.role.
const findUserId = async (tokenUser: any): Promise<string | null> => {
  if (tokenUser?.user_id) return tokenUser.user_id;
  if (!tokenUser?.id) return null;
  const customer: any = await Customer.findByPk(tokenUser.id, {
    attributes: ["user_id"],
  });
  if (customer?.user_id) return customer.user_id;
  const tenant: any = await Tenant.findByPk(tokenUser.id, {
    attributes: ["user_id"],
  });
  return tenant?.user_id ?? null;
};

// Same as requireRole, with a custom message for users without the role.
export const requireRoleWithMessage =
  (roles: string[], message: string) =>
  async (req: any, res: any, next: any) => {
    try {
      const userId = await findUserId(req.user);
      const user: any = userId
        ? await User.findByPk(userId, { attributes: ["id", "role"] })
        : null;
      if (!user || !roles.includes(user.role)) {
        return res.status(403).json({ statusCode: 403, message });
      }
      req.role = user.role;
      next();
    } catch (error: any) {
      return res.status(500).json({ statusCode: 500, message: error.message });
    }
  };

const requireRole = (...roles: string[]) =>
  requireRoleWithMessage(roles, "You don't have permission to do this.");

export default requireRole;
