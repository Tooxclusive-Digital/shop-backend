"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AllowSuspendedAccess = exports.ALLOW_SUSPENDED_ACCESS_KEY = void 0;
const common_1 = require("@nestjs/common");
exports.ALLOW_SUSPENDED_ACCESS_KEY = 'allowSuspendedAccess';
const AllowSuspendedAccess = () => (0, common_1.SetMetadata)(exports.ALLOW_SUSPENDED_ACCESS_KEY, true);
exports.AllowSuspendedAccess = AllowSuspendedAccess;
//# sourceMappingURL=allow-suspended-access.decorator.js.map