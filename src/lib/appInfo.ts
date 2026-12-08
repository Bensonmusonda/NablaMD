export interface AppExternalLink {
  id: string;
  label: string;
  subtitle: string;
  displayUrl: string;
  href: string;
}

export interface AppInfoConfig {
  name: string;
  version: string;
  tagline: string;
  description: string;
  creator: {
    name: string;
    role: string;
  };
  links: AppExternalLink[];
}

/**
 * Central metadata and creator links displayed in Settings -> About.
 * Update creator.name and links[].href / displayUrl with your personal URLs.
 */
export const APP_INFO: AppInfoConfig = {
  name: 'NablaMD',
  version: 'v1.0',
  tagline: 'STEM & Technical Markdown Workspace',
  description:
    'A fast, mobile-first Markdown and KaTeX workspace built for structured technical writing, real-time inline rendering, cloud-synced project directories, and extensible syntax plugins.',
  creator: {
    name: 'Benson Musonda',
    role: 'Design & Engineering',
  },
  links: [
    {
      id: 'portfolio',
      label: 'Portfolio',
      subtitle: 'Projects, case studies, and background',
      displayUrl: 'bennieslab.github.io',
      href: 'https://bennieslab.github.io/',
    },
    {
      id: 'github',
      label: 'GitHub',
      subtitle: 'Repositories and engineering work',
      displayUrl: 'github.com/Bensonmusonda',
      href: 'https://github.com/Bensonmusonda/',
    },
    {
      id: 'linkedin',
      label: 'LinkedIn',
      subtitle: 'Experience and professional profile',
      displayUrl: 'linkedin.com/in/bennieslab',
      href: 'https://www.linkedin.com/in/bennieslab/',
    },
    {
      id: 'x',
      label: 'X',
      subtitle: 'Product updates and notes',
      displayUrl: 'x.com/Bennieslab',
      href: 'https://x.com/Bennieslab',
    },
    {
      id: 'email',
      label: 'Email',
      subtitle: 'Feedback, questions, and collaboration',
      displayUrl: 'bennieslab@gmail.com',
      href: 'mailto:bennieslab@gmail.com',
    },
  ],
};
