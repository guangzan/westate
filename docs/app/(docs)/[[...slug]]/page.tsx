import { source } from '@/lib/source';
import {
  DocsBody,
  DocsDescription,
  DocsPage,
  DocsTitle,
  MarkdownCopyButton,
} from 'fumadocs-ui/layouts/docs/page';
import { notFound } from 'next/navigation';
import { getMDXComponents } from '@/components/mdx';
import { PageActionsPopover } from '@/components/page-actions';
import type { Metadata } from 'next';
import { createRelativeLink } from 'fumadocs-ui/mdx';
import { getPageImageUrl, gitConfig } from '@/lib/shared';

const eyebrows: Record<string, string> = {
  concepts: '核心概念',
  api: 'API 参考',
  integration: '指引',
  guides: '指引',
  design: '深入',
};

function getEyebrow(slugs: string[]): string {
  return eyebrows[slugs[0] ?? ''] ?? '开始';
}

export default async function Page(props: PageProps<'/[[...slug]]'>) {
  const params = await props.params;
  const page = source.getPage(params.slug);
  if (!page) notFound();

  const MDX = page.data.body;
  // MarkdownCopyButton and ViewOptionsPopover apply the base path themselves.
  const markdownUrl = `/llms.mdx/${page.path.replace(/\.mdx?$/, '')}.md`;

  return (
    <DocsPage
      toc={page.data.toc}
      full={page.data.full}
      breadcrumb={{ enabled: false }}
    >
      <header className="docs-page-header">
        <p className="docs-eyebrow">{getEyebrow(page.slugs)}</p>
        <div className="docs-title-row">
          <DocsTitle>{page.data.title}</DocsTitle>
          <div className="docs-page-actions">
            <MarkdownCopyButton markdownUrl={markdownUrl} />
            <PageActionsPopover
              markdownUrl={markdownUrl}
              githubUrl={`https://github.com/${gitConfig.user}/${gitConfig.repo}/blob/${gitConfig.branch}/docs/content/docs/${encodeURI(page.path)}`}
            />
          </div>
        </div>
        <DocsDescription>{page.data.description}</DocsDescription>
      </header>
      <DocsBody className="docs-content">
        <MDX
          components={getMDXComponents({
            // this allows you to link to other pages with relative file paths
            a: createRelativeLink(source, page),
          })}
        />
      </DocsBody>
    </DocsPage>
  );
}

export async function generateStaticParams() {
  return source.generateParams();
}

export async function generateMetadata(props: PageProps<'/[[...slug]]'>): Promise<Metadata> {
  const params = await props.params;
  const page = source.getPage(params.slug);
  if (!page) notFound();

  return {
    title: page.data.title,
    description: page.data.description,
    openGraph: {
      images: getPageImageUrl(page).url,
    },
  };
}
