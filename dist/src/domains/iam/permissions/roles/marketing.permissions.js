"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MarketingPermissions = void 0;
const constant_1 = require("./constant");
exports.MarketingPermissions = [
    ...constant_1.BASE,
    'products.read',
    'categories.read',
    'customers.read',
    'customers.update',
    'discounts.read',
    'promotions.manage',
    'mail.subscribers.read',
    'mail.subscribers.update',
    'mail.messages.read',
    'mail.messages.update',
    'blog.posts.read',
    'blog.posts.create',
    'blog.posts.update',
    'blog.posts.publish',
    'media.upload',
    'analytics.read',
    'users.read',
];
//# sourceMappingURL=marketing.permissions.js.map