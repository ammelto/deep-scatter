function getSourceCode(context) {
  return context.sourceCode ?? context.getSourceCode();
}

function isTypeDecl(node) {
  return node.type === "TSInterfaceDeclaration" || node.type === "TSTypeAliasDeclaration";
}

const maxLogicLines = {
  meta: {
    type: "suggestion",
    docs: {
      description: "Limit logic lines per file (imports and top-level type declarations excluded).",
    },
    schema: [
      {
        type: "object",
        additionalProperties: false,
        properties: {
          max: { type: "number" },
          skipBlankLines: { type: "boolean" },
          skipComments: { type: "boolean" },
          countTypes: { type: "boolean" },
        },
      },
    ],
    messages: {
      tooManyLogicLines:
        "{{ logic }} logic lines (max {{ max }}). Excluded {{ excluded }} import/type/comment lines. If this file mixes concerns, split it by domain.",
    },
  },

  create(context) {
    const [opts = {}] = context.options;
    const max = opts.max ?? 600;
    const skipBlankLines = opts.skipBlankLines ?? true;
    const skipComments = opts.skipComments ?? true;
    const countTypes = opts.countTypes ?? false;
    const sourceCode = getSourceCode(context);

    return {
      "Program:exit"(program) {
        const excluded = new Set();
        const addRange = (node) => {
          for (let ln = node.loc.start.line; ln <= node.loc.end.line; ln++) {
            excluded.add(ln);
          }
        };

        for (const node of program.body) {
          const typeNode =
            isTypeDecl(node) ||
            (node.type === "ExportNamedDeclaration" &&
              node.declaration &&
              isTypeDecl(node.declaration));
          if (node.type === "ImportDeclaration" || (!countTypes && typeNode)) {
            addRange(node);
          }
        }

        if (skipComments) {
          for (const comment of sourceCode.getAllComments()) {
            addRange(comment);
          }
        }

        const lines = sourceCode.lines;
        let logic = 0;
        for (let i = 0; i < lines.length; i++) {
          const ln = i + 1;
          if (excluded.has(ln)) {
            continue;
          }
          if (skipBlankLines && lines[i].trim() === "") {
            continue;
          }
          logic += 1;
        }

        if (logic > max) {
          context.report({
            node: program,
            messageId: "tooManyLogicLines",
            data: { logic, max, excluded: lines.length - logic },
          });
        }
      },
    };
  },
};

export default maxLogicLines;
