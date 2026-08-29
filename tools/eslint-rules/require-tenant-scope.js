/**
 * require-tenant-scope
 *
 * Tenant isolation in this codebase is a convention: ~1,160 hand-written
 * `eq(table.companyId, ...)` predicates across 144 services, with no shared
 * repository layer and no Postgres row-level security. One forgotten
 * predicate is a cross-tenant data leak, and nothing fails when it happens.
 *
 * This rule flags Drizzle queries against tenant-scoped tables whose WHERE
 * clause never mentions a company/tenant column.
 *
 * What it deliberately does NOT flag:
 *  - Queries inside a function that already proved ownership (validate-then-act):
 *    if a companyId-scoped SELECT appears earlier in the same function, later
 *    id-only writes in that function are treated as guarded.
 *  - Tables with no company_id column (see tenantTables option).
 *  - Explicit opt-outs via `// eslint-disable-next-line local/require-tenant-scope`
 *    with a reason.
 */
'use strict';

const SCOPE_HINTS = ['companyid', 'company_id', 'tenantid', 'tenant_id'];

/** Does this AST subtree mention a tenant-scoping column anywhere? */
function mentionsScope(node, sourceCode) {
  if (!node) return false;
  const text = sourceCode.getText(node).toLowerCase();
  return SCOPE_HINTS.some((h) => text.includes(h));
}

/** Walk up to the enclosing function-ish node. */
function enclosingFunction(node) {
  let cur = node;
  while (cur) {
    if (
      cur.type === 'FunctionDeclaration' ||
      cur.type === 'FunctionExpression' ||
      cur.type === 'ArrowFunctionExpression' ||
      cur.type === 'MethodDefinition'
    ) {
      return cur;
    }
    cur = cur.parent;
  }
  return null;
}

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Require a tenant (company_id) predicate on Drizzle queries against tenant-scoped tables',
    },
    schema: [
      {
        type: 'object',
        properties: {
          tenantTables: { type: 'array', items: { type: 'string' } },
          verbs: { type: 'array', items: { type: 'string' } },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      missingScope:
        "Query on tenant-scoped table '{{table}}' has no company/tenant predicate. Add eq({{table}}.companyId, companyId) — or disable this line with a reason if ownership is already proven.",
    },
  },

  create(context) {
    const options = context.options[0] || {};
    const tenantTables = new Set(
      (options.tenantTables || []).map((t) => t.toLowerCase()),
    );
    const verbs = new Set(options.verbs || ['select', 'update', 'delete']);
    const sourceCode = context.getSourceCode();

    if (tenantTables.size === 0) return {};

    return {
      CallExpression(node) {
        const callee = node.callee;
        if (callee.type !== 'MemberExpression') return;
        if (callee.property.type !== 'Identifier') return;

        // Anchor on the terminal .where(...) of a chain.
        if (callee.property.name !== 'where') return;

        const chainText = sourceCode.getText(node);
        const chainLower = chainText.toLowerCase();

        // Only Drizzle-shaped chains.
        const verbUsed = [...verbs].find((v) =>
          new RegExp(`\\.${v}\\s*\\(`).test(chainLower),
        );
        if (!verbUsed) return;

        // Which tenant table does this chain touch?
        const table = [...tenantTables].find((t) =>
          new RegExp(`\\b${t}\\b`).test(chainLower),
        );
        if (!table) return;

        // Does the WHERE mention a tenant column?
        const whereArgs = node.arguments;
        if (whereArgs.some((a) => mentionsScope(a, sourceCode))) return;

        // validate-then-act: a scoped query earlier in the same function
        // already proved ownership of this row.
        const fn = enclosingFunction(node);
        if (fn) {
          const fnText = sourceCode.getText(fn);
          const upToHere = fnText.slice(
            0,
            node.range[0] - fn.range[0],
          );
          if (SCOPE_HINTS.some((h) => upToHere.toLowerCase().includes(h))) {
            return;
          }
        }

        context.report({
          node,
          messageId: 'missingScope',
          data: { table },
        });
      },
    };
  },
};
