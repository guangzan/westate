import { source } from '@/lib/source';
import { DocsLayout } from 'fumadocs-ui/layouts/docs';
import { baseOptions } from '@/lib/layout.shared';

export default function Layout({ children }: LayoutProps<'/'>) {
  return (
    <DocsLayout
      tree={source.getPageTree()}
      {...baseOptions()}
      tabs={false}
      containerProps={{ className: 'docs-layout' }}
      sidebar={{ collapsible: true }}
    >
      {children}
    </DocsLayout>
  );
}
