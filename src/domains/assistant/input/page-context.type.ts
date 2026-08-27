/**
 * Where in the admin the merchant was standing when they asked. Always a
 * hint, never a constraint — see buildPageContextMessage in
 * assistant-chat.service.ts.
 */
export type PageContext = {
  page: string;
  entityId?: string;
};
