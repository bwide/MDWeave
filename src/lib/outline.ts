import GithubSlugger from 'github-slugger';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import type { OutlineItem } from './types';

interface AstNode {
  type: string;
  depth?: number;
  value?: string;
  alt?: string;
  children?: AstNode[];
  position?: { start?: { offset?: number } };
}

const processor = unified().use(remarkParse);

function collectText(node: AstNode): string {
  if (typeof node.value === 'string') return node.value;
  if (typeof node.alt === 'string') return node.alt;
  if (!node.children) return '';
  return node.children.map(collectText).join('');
}

export function extractMarkdownOutline(markdown: string): OutlineItem[] {
  let tree: AstNode;
  try {
    tree = processor.parse(markdown) as unknown as AstNode;
  } catch {
    return [];
  }

  const slugger = new GithubSlugger();
  const items: OutlineItem[] = [];

  const walk = (node: AstNode): void => {
    if (node.type === 'heading') {
      const text = collectText(node).replace(/\s+/g, ' ').trim();
      if (text) {
        items.push({
          id: slugger.slug(text),
          text,
          level: Math.min(6, Math.max(1, node.depth ?? 1)),
          offset: node.position?.start?.offset,
        });
      }
    }
    if (node.children) {
      for (const child of node.children) walk(child);
    }
  };

  walk(tree);
  return items;
}
