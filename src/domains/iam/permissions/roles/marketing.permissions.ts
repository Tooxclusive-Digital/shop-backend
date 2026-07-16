import { BASE } from './constant';

export const MarketingPermissions = [
  ...BASE,

  // Products — read only for campaign context
  'products.read',
  'categories.read',

  // Customers — view and manage opt-in status
  'customers.read',
  'customers.update',

  // Discounts / Promotions — view and run promo campaigns
  'discounts.read',
  'discounts.manage_view',
  'discounts.create',
  'discounts.update',
  'discounts.delete',
  'promotions.manage',

  // Campaigns / Newsletters
  'campaigns.read',
  'campaigns.manage',
  'mail.subscribers.read',
  'mail.subscribers.update',
  'mail.messages.read',
  'mail.messages.update',

  // Credits (needed to send campaigns, which consume credits)
  'credits.read',
  'credits.manage',

  // Loyalty program
  'loyalty.read',
  'loyalty.manage',

  // Content
  'blog.posts.read',
  'blog.posts.create',
  'blog.posts.update',
  'blog.posts.publish',

  // Media — upload images for campaigns and blog
  'media.upload',

  // Users — read only
  'users.read',
];
