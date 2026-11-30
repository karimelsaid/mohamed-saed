import { SetMetadata } from '@nestjs/common';
import { UserRole } from '../../generated/prisma/enums.js';

export const ROLES_KEY = 'roles';

/** Require at least one of the listed roles. Roles are hierarchical. */
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);
