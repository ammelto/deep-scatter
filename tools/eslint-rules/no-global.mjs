function getSourceCode(context) {
  return context.sourceCode ?? context.getSourceCode();
}

function isGlobalAugmentation(node) {
  // `declare global { ... }` parses to a TSModuleDeclaration whose module kind
  // is `global`. typescript-eslint v8 exposes this via `kind`; older shapes used
  // the boolean `global` flag, so accept either for forward/backward safety.
  return node.kind === "global" || node.global === true;
}

const noGlobal = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow the `global` keyword in TypeScript: no `declare global` scope augmentation and no use of the Node.js `global` object. Use module-scoped values, `globalThis` for runtime feature checks, or interface-scoped types instead.",
    },
    schema: [],
    messages: {
      declareGlobal:
        "Avoid `declare global` — it augments the global scope. Prefer module-scoped declarations or a narrowly typed interface. If genuinely unavoidable, suppress with an `eslint-disable-next-line local/no-global -- reason`.",
      globalObject:
        "Avoid the Node.js `global` object. Use module-scoped state, or `globalThis` for cross-runtime feature checks. If genuinely unavoidable, suppress with an `eslint-disable-next-line local/no-global -- reason`.",
    },
  },

  create(context) {
    const sourceCode = getSourceCode(context);

    return {
      TSModuleDeclaration(node) {
        if (isGlobalAugmentation(node)) {
          context.report({
            node: node.id ?? node,
            messageId: "declareGlobal",
          });
        }
      },
      "Program:exit"() {
        const globalScope = sourceCode.scopeManager?.globalScope;

        if (!globalScope) {
          return;
        }

        // Unresolved references (those not bound to any local/imported/declared
        // binding) bubble up to the global scope's `through` list. A reference to
        // `global` that lands here is the ambient Node.js global object — local
        // variables named `global` resolve to their definition and never appear.
        for (const reference of globalScope.through) {
          if (reference.identifier.name === "global" && !reference.resolved) {
            context.report({
              node: reference.identifier,
              messageId: "globalObject",
            });
          }
        }
      },
    };
  },
};

export default noGlobal;
