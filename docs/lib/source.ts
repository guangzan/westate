import { llms, loader } from 'fumadocs-core/source';
import { lucideIconsPlugin } from 'fumadocs-core/source/plugins/lucide-icons';
import { docsRoute } from './shared';
import { defineDocs } from 'fumadocs-mdx/macro';
import { metaSchema, pageSchema } from 'fumadocs-core/source/schema';

const docs = defineDocs({
  dir: 'content/docs',
  docs: {
    schema: pageSchema,
    postprocess: {
      includeProcessedMarkdown: true,
    },
  },
  meta: {
    schema: metaSchema,
  },
});

export const source = loader({
  baseUrl: docsRoute,
  source: docs.toFumadocsSource(),
  plugins: [lucideIconsPlugin()],
});

const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? '';

export const docsLlms = llms(source, {
  renderPage: async (page) => `# ${page.data.title} (${basePath}${page.url})

${await page.data.getText('processed')}`,
  renderUrl: (item) =>
    /^\/.*\.(md|txt)$/.test(item.url)
      ? `${basePath}/llms.mdx${item.url}`
      : item.url,
});
