import { comparisons } from '@/lib/comparisons';

/** Always link to the public source repository, regardless of the build checkout. */
export const repositoryUrl = 'https://github.com/craftedpath/outpost';

/** Pages listed in sitemap.xml. */
export const publicPaths = ['/', ...comparisons.map(({ slug }) => `/${slug}`), '/terms', '/privacy'];
