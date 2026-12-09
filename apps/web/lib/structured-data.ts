import type { Article, WithContext } from 'schema-dts';

// Article schema for blog posts
export const createArticleSchema = (
  title: string,
  description: string,
  datePublished: string,
  slug: string,
  locale = 'en',
): WithContext<Article> => ({
  '@context': 'https://schema.org',
  '@type': 'TechArticle',
  articleSection: 'Technology',
  author: {
    '@type': 'Organization',
    name: 'SexyVoice.ai',
    url: 'https://sexyvoice.ai',
  },
  dateModified: datePublished,
  datePublished,
  description,
  headline: title,
  inLanguage: locale,
  isAccessibleForFree: true,
  publisher: {
    '@type': 'Organization',
    logo: {
      '@type': 'ImageObject',
      url: 'https://sexyvoice.ai/sexyvoice.png',
    },
    name: 'SexyVoice.ai',
  },
  url: `https://sexyvoice.ai/${locale}/blog/${slug}`,
});

// Breadcrumb schema generator
export const createBreadcrumbSchema = (
  items: Array<{ name: string; url: string }>,
) => ({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: items.map((item, index) => ({
    '@type': 'ListItem',
    item: item.url,
    name: item.name,
    position: index + 1,
  })),
});
