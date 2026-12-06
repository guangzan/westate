import type { ReactNode } from 'react';
import type * as PageTree from 'fumadocs-core/page-tree';
import { source } from '@/lib/source';
import { DocsLayout } from 'fumadocs-ui/layouts/docs';
import { baseOptions } from '@/lib/layout.shared';
import { BookOpen, Boxes, Code2, Ellipsis, Layers, Rocket } from 'lucide-react';

const separatorIcons: Record<string, ReactNode> = {
  开始: <Rocket aria-hidden="true" />,
  核心概念: <Boxes aria-hidden="true" />,
  'API 参考': <Code2 aria-hidden="true" />,
  指南: <BookOpen aria-hidden="true" />,
  深入: <Layers aria-hidden="true" />,
  更多: <Ellipsis aria-hidden="true" />,
};

function withSeparatorIcons(tree: PageTree.Root): PageTree.Root {
  return {
    ...tree,
    children: tree.children.map((node) => {
      if (node.type !== 'separator' || typeof node.name !== 'string') return node;
      const icon = separatorIcons[node.name.trim()];
      return icon ? { ...node, icon } : node;
    }),
  };
}

export default function Layout({ children }: LayoutProps<'/'>) {
  return (
    <DocsLayout
      tree={withSeparatorIcons(source.getPageTree())}
      {...baseOptions()}
      tabs={false}
      containerProps={{ className: 'docs-layout' }}
      sidebar={{ collapsible: true }}
    >
      {children}
    </DocsLayout>
  );
}
