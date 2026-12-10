import { format, resolveConfig } from 'prettier';
import ts from 'typescript';

export async function formatTypeScript(path: string, content: string): Promise<string> {
  return format(content, { ...(await resolveConfig(path)), parser: 'typescript' });
}

function topicParts(path: string, content: string, name: string) {
  const source = ts.createSourceFile(path, content, ts.ScriptTarget.Latest);
  const declarations = source.statements
    .filter(ts.isVariableStatement)
    .flatMap((statement) => statement.declarationList.declarations)
    .filter((declaration) => ts.isIdentifier(declaration.name) && declaration.name.text === name);
  const call = declarations[0]?.initializer;
  if (
    declarations.length !== 1 ||
    !call ||
    !ts.isCallExpression(call) ||
    !ts.isIdentifier(call.expression) ||
    call.expression.text !== 'defineTopic' ||
    call.arguments.length !== 2
  ) {
    throw new Error(
      `${path}: expected ${name} to call defineTopic with two arguments; refusing to overwrite hand-edited code.`,
    );
  }

  const [validator, options] = call.arguments;
  const factory = ts.isObjectLiteralExpression(options)
    ? options.properties.find(
        (property): property is ts.PropertyAssignment =>
          ts.isPropertyAssignment(property) &&
          (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) &&
          property.name.text === 'factory',
      )?.initializer
    : undefined;
  return {
    source,
    validator,
    factory: factory && ts.isObjectLiteralExpression(factory) ? factory : undefined,
  };
}

export function updateTopicModule(path: string, existing: string, generated: string, name: string) {
  const current = topicParts(path, existing, name);
  const next = topicParts(path, generated, name);

  function replace(content: string, before: ts.Expression, after: string) {
    return (
      content.slice(0, before.getStart(current.source)) + after + content.slice(before.getEnd())
    );
  }

  let content = existing;
  const factory = current.factory;
  const seed = next.factory?.properties[0];
  if (factory?.properties.length === 0 && seed) {
    const trivia = factory.getText(current.source).slice(1, -1);
    const entry = seed.getText(next.source);
    const seeded = trivia.trim() ? `{ ${entry},${trivia}}` : `{ ${entry} }`;
    content = replace(content, factory, seeded);
  }
  return replace(content, current.validator, next.validator.getText(next.source));
}
