import type { BaseLayoutProps } from 'fumadocs-ui/layouts/shared';
import { Brand } from '@/components/brand';

export function baseOptions(): BaseLayoutProps {
  return {
    nav: {
      title: <Brand />,
      url: '/',
    },
    githubUrl: 'https://github.com/guangzan/xinhao',
    themeSwitch: { enabled: true, mode: 'light-dark-system' },
    searchToggle: { enabled: true },
  };
}
