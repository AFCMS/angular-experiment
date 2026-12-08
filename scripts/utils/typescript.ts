import { format, resolveConfig } from 'prettier';
import ts from 'typescript';

export async function formatTypeScript(path: string, content: string): Promise<string> {
  return format(content, { ...(await resolveConfig(path)), parser: 'typescript' });
}

export function exportedVariables(path: string, content: string): ReadonlySet<string> {
  const source = ts.createSourceFile(path, content, ts.ScriptTarget.Latest);
  const variables = new Set<string>();
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    if (!statement.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword)) continue;
    for (const { name } of statement.declarationList.declarations) {
      if (ts.isIdentifier(name)) variables.add(name.text);
    }
  }
  return variables;
}

export function replaceVariableStatement(
  path: string,
  content: string,
  name: string,
  replacement: string,
): string {
  const source = ts.createSourceFile(path, content, ts.ScriptTarget.Latest);
  const matches = source.statements.filter(
    (statement): statement is ts.VariableStatement =>
      ts.isVariableStatement(statement) &&
      statement.declarationList.declarations.some(
        ({ name: identifier }) => ts.isIdentifier(identifier) && identifier.text === name,
      ),
  );
  const [statement] = matches;
  if (matches.length !== 1 || statement?.declarationList.declarations.length !== 1) {
    throw new Error(
      `${path}: expected a single ${name} variable declaration; refusing to overwrite hand-edited code.`,
    );
  }
  return (
    content.slice(0, statement.getStart(source)) +
    replacement.trimEnd() +
    content.slice(statement.getEnd())
  );
}
