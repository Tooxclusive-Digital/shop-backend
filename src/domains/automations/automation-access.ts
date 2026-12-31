import type { CompanyRoleName } from 'src/infrastructure/drizzle/schema/enum.schema';

/**
 * Who Automations is for (Tyler, 2026-12-31): it messages customers and
 * closes deals for the whole shop. By role rather than a permission,
 * because an accountant holds everything a manager does.
 */
export const AUTOMATION_ROLES: CompanyRoleName[] = ['owner', 'manager'];
