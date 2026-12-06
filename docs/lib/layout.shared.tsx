import type { BaseLayoutProps } from 'fumadocs-ui/layouts/shared';
import { Brand } from '@/components/brand';

export function baseOptions(): BaseLayoutProps {
  return {
    nav: {
      title: <Brand />,
      url: '/',
    },
    githubUrl: 'https://github.com/guangzan/westate',
    themeSwitch: { enabled: true },
    searchToggle: { enabled: true },
  };
}
