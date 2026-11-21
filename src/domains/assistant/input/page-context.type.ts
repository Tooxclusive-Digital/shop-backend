/** Rows the merchant ticked in a table and asked about (at most 50). */
export type PageSelection = {
  kind: 'orders' | 'products' | 'customers';
  items: { id: string; label: string }[];
};

/**
 * Where in the admin the merchant was standing when they asked. Always a
 * hint, never a constraint — see buildPageContextMessage in
 * assistant-chat.service.ts.
 */
export type PageContext = {
  page: string;
  entityId?: string;
  /** Rows ticked in the page's table, attached from its Ask AI bar. */
  selection?: PageSelection;
};
