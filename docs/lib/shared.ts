import { createGetUrl } from 'fumadocs-core/source';

export const appName = 'westate';
export const docsRoute = '/';
export const docsImageRoute = '/og/docs';

export const gitConfig = {
  user: 'guangzan',
  repo: 'westate',
  branch: 'main',
};

const getImageUrl = createGetUrl(docsImageRoute);

export function getPageImageUrl(page: { slugs: string[]; locale?: string }) {
  const segments = [...page.slugs, 'image.png'];

  return { segments, url: getImageUrl(segments, page.locale) };
}
