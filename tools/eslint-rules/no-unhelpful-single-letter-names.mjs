const DEFAULT_IGNORED_NAMES = ["_"];
const DEFAULT_MATH_NAMES = "abcdefghijklmnopqrstuvwxyz".split("");
const DEFAULT_MATH_FILE_PATTERN = String.raw`(^|[/\\])(math|geometry|spatial|vector|vectors|matrix|matrices|ecs|scene|globe)([/\\.]|$)`;
const DEFAULT_MATH_FUNCTION_PATTERN = String.raw`^(normalize|dot|cross|distance|lerp|interpolate|project|rotate|rotation|scale|translate|transform|bounds|intersect|merge|pad|sdf|csg|mesh|raycast|clamp|length|magnitude|angle|axis)`;
const DEFAULT_MATH_TYPE_PATTERN = String.raw`\b(Vec[234]?|Vector[234]?|Mat[234]?|Matrix[234]?|Quat|Quaternion|Bounds|Box[23]?|Point[23]?|Position|Transform|Ray|Plane|Sphere|Line|Axis|Coord|Coordinate)\b`;
const DEFAULT_MATH_SOURCE_PATTERN = String.raw`(^|[^a-zA-Z])(vec|vector|point|position|pos|coord|coords|coordinate|normal|axis|bounds|bbox|box|min|max|size|dimension|dimensions|rotation|scale|translation|transform|quaternion|matrix|ray|plane|sphere|line)([^a-zA-Z]|$)`;

function makeRegExp(pattern) {
  return pattern instanceof RegExp ? pattern : new RegExp(pattern, "i");
}

function getOption(context) {
  const [option = {}] = context.options;

  return {
    ignoredNames: new Set(option.ignoredNames ?? DEFAULT_IGNORED_NAMES),
    mathNames: new Set(option.mathNames ?? DEFAULT_MATH_NAMES),
    mathFilePattern: makeRegExp(option.mathFilePattern ?? DEFAULT_MATH_FILE_PATTERN),
    mathFunctionPattern: makeRegExp(option.mathFunctionPattern ?? DEFAULT_MATH_FUNCTION_PATTERN),
    mathTypePattern: makeRegExp(option.mathTypePattern ?? DEFAULT_MATH_TYPE_PATTERN),
    mathSourcePattern: makeRegExp(option.mathSourcePattern ?? DEFAULT_MATH_SOURCE_PATTERN),
  };
}

function getFilename(context) {
  return context.filename ?? context.getFilename();
}

function getSourceCode(context) {
  return context.sourceCode ?? context.getSourceCode();
}

function isSingleLetterName(name) {
  return /^[a-z]$/.test(name);
}

function includesNode(nodes, target) {
  return nodes.some((node) => node === target);
}

function containsIdentifier(node, target) {
  if (!node) {
    return false;
  }

  if (node === target) {
    return true;
  }

  switch (node.type) {
    case "ArrayPattern":
      return node.elements.some((element) => containsIdentifier(element, target));
    case "AssignmentPattern":
      return containsIdentifier(node.left, target);
    case "ObjectPattern":
      return node.properties.some((property) => containsIdentifier(property, target));
    case "Property":
      return containsIdentifier(node.value, target);
    case "RestElement":
      return containsIdentifier(node.argument, target);
    case "TSParameterProperty":
      return containsIdentifier(node.parameter, target);
    default:
      return false;
  }
}

function findAncestor(node, predicate) {
  let current = node.parent;

  while (current) {
    if (predicate(current)) {
      return current;
    }

    current = current.parent;
  }

  return null;
}

function findBindingOwner(node) {
  const parent = node.parent;

  if (!parent) {
    return null;
  }

  if (parent.type === "VariableDeclarator" && parent.id === node) {
    return parent;
  }

  if (
    (parent.type === "FunctionDeclaration" || parent.type === "FunctionExpression") &&
    (parent.id === node || includesNode(parent.params, node))
  ) {
    return parent;
  }

  if (parent.type === "ArrowFunctionExpression" && includesNode(parent.params, node)) {
    return parent;
  }

  if (parent.type === "CatchClause" && parent.param === node) {
    return parent;
  }

  if (
    (parent.type === "ImportSpecifier" ||
      parent.type === "ImportDefaultSpecifier" ||
      parent.type === "ImportNamespaceSpecifier") &&
    parent.local === node
  ) {
    return parent;
  }

  if (parent.type === "RestElement" && parent.argument === node) {
    return findBindingOwner(parent);
  }

  if (parent.type === "AssignmentPattern" && parent.left === node) {
    return findBindingOwner(parent);
  }

  if (
    parent.type === "Property" &&
    parent.value === node &&
    parent.parent?.type === "ObjectPattern"
  ) {
    return findBindingOwner(parent.parent);
  }

  if (parent.type === "ArrayPattern" || parent.type === "ObjectPattern") {
    return findBindingOwner(parent);
  }

  if (parent.type === "TSParameterProperty" && parent.parameter === node) {
    return findBindingOwner(parent);
  }

  if (
    (parent.type === "FunctionDeclaration" ||
      parent.type === "FunctionExpression" ||
      parent.type === "ArrowFunctionExpression") &&
    parent.params.some((param) => containsIdentifier(param, node))
  ) {
    return parent;
  }

  if (parent.type === "VariableDeclarator" && containsIdentifier(parent.id, node)) {
    return parent;
  }

  return null;
}

function getFunctionName(node) {
  if (node.id?.name) {
    return node.id.name;
  }

  const parent = node.parent;

  if (parent?.type === "VariableDeclarator" && parent.id.type === "Identifier") {
    return parent.id.name;
  }

  if (parent?.type === "Property" && parent.key.type === "Identifier") {
    return parent.key.name;
  }

  if (parent?.type === "MethodDefinition" && parent.key.type === "Identifier") {
    return parent.key.name;
  }

  return "";
}

function hasMathFunctionAncestor(node, mathFunctionPattern) {
  return Boolean(
    findAncestor(
      node,
      (ancestor) =>
        (ancestor.type === "FunctionDeclaration" ||
          ancestor.type === "FunctionExpression" ||
          ancestor.type === "ArrowFunctionExpression") &&
        mathFunctionPattern.test(getFunctionName(ancestor)),
    ),
  );
}

function hasMathTypeContext(node, sourceCode, mathTypePattern) {
  const owner = findBindingOwner(node);

  if (!owner) {
    return false;
  }

  const texts = [];

  if (node.typeAnnotation) {
    texts.push(sourceCode.getText(node.typeAnnotation));
  }

  if (owner.type === "VariableDeclarator") {
    if (owner.id.typeAnnotation) {
      texts.push(sourceCode.getText(owner.id.typeAnnotation));
    }

    if (owner.init) {
      texts.push(sourceCode.getText(owner.init));
    }
  }

  if (
    (owner.type === "FunctionDeclaration" ||
      owner.type === "FunctionExpression" ||
      owner.type === "ArrowFunctionExpression") &&
    node.parent?.type === "AssignmentPattern" &&
    node.parent.right
  ) {
    texts.push(sourceCode.getText(node.parent.right));
  }

  return texts.some((text) => mathTypePattern.test(text));
}

function hasMathDestructuringSource(node, sourceCode, mathSourcePattern, mathTypePattern) {
  const declarator = findAncestor(node, (ancestor) => ancestor.type === "VariableDeclarator");

  if (declarator?.id && containsIdentifier(declarator.id, node) && declarator.init) {
    const initText = sourceCode.getText(declarator.init);
    return mathSourcePattern.test(initText) || mathTypePattern.test(initText);
  }

  return false;
}

function isAllowedMathName(node, context, option) {
  if (!option.mathNames.has(node.name)) {
    return false;
  }

  const sourceCode = getSourceCode(context);

  return (
    option.mathFilePattern.test(getFilename(context)) ||
    hasMathFunctionAncestor(node, option.mathFunctionPattern) ||
    hasMathTypeContext(node, sourceCode, option.mathTypePattern) ||
    hasMathDestructuringSource(node, sourceCode, option.mathSourcePattern, option.mathTypePattern)
  );
}

const noUnhelpfulSingleLetterNames = {
  meta: {
    type: "suggestion",
    docs: {
      description:
        "Disallow single-letter binding names except for explicitly mathematical contexts.",
    },
    schema: [
      {
        type: "object",
        additionalProperties: false,
        properties: {
          ignoredNames: {
            type: "array",
            items: { type: "string" },
          },
          mathNames: {
            type: "array",
            items: { type: "string" },
          },
          mathFilePattern: { type: "string" },
          mathFunctionPattern: { type: "string" },
          mathTypePattern: { type: "string" },
          mathSourcePattern: { type: "string" },
        },
      },
    ],
    messages: {
      unhelpfulName:
        "Use a descriptive name instead of `{{ name }}`. Single-letter names are only allowed in math-focused contexts.",
    },
  },

  create(context) {
    const option = getOption(context);

    return {
      Identifier(node) {
        if (!isSingleLetterName(node.name) || option.ignoredNames.has(node.name)) {
          return;
        }

        if (!findBindingOwner(node)) {
          return;
        }

        if (isAllowedMathName(node, context, option)) {
          return;
        }

        context.report({
          node,
          messageId: "unhelpfulName",
          data: { name: node.name },
        });
      },
    };
  },
};

export default noUnhelpfulSingleLetterNames;
