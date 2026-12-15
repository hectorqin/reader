import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';

/** Han ideographs, CJK punctuation and full-width forms: what a bare Chinese UI string is made of. */
export const CJK = /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/;

export interface CjkHits {
  /** Lines with CJK in a string, template or JSX text. */
  text: number[];
  /** Lines with CJK in a regular-expression literal (text-format parsing, not UI). */
  pattern: number[];
}

/**
 * Where a source file has CJK outside comments. Comments never reach the AST's
 * literal nodes, so they are excluded by construction rather than by a regex.
 */
export function scanCjk(fileName: string, source: string): CjkHits {
  const file = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const hits: CjkHits = { text: [], pattern: [] };
  const lineOf = (node: ts.Node) => file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
  const visit = (node: ts.Node): void => {
    switch (node.kind) {
      case ts.SyntaxKind.StringLiteral:
      case ts.SyntaxKind.NoSubstitutionTemplateLiteral:
      case ts.SyntaxKind.TemplateHead:
      case ts.SyntaxKind.TemplateMiddle:
      case ts.SyntaxKind.TemplateTail:
      case ts.SyntaxKind.JsxText:
        if (CJK.test(node.getText(file))) hits.text.push(lineOf(node));
        break;
      case ts.SyntaxKind.RegularExpressionLiteral:
        if (CJK.test(node.getText(file))) hits.pattern.push(lineOf(node));
        break;
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return hits;
}

/** Every `.ts`/`.tsx` file under `root`, as paths relative to it with `/` separators. */
export function sourceFiles(root: string, dir = root): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(root, path));
    else if (/\.tsx?$/.test(entry.name)) out.push(relative(root, path).split('\\').join('/'));
  }
  return out.sort();
}

export function scanFile(root: string, file: string): CjkHits {
  return scanCjk(file, readFileSync(join(root, file), 'utf8'));
}
