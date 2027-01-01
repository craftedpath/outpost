import { comparisons } from '@/lib/comparisons';
import { repositoryUrl } from '@/lib/site';

export default function Footer() {
    return (
        <footer className="op-foot">
            <nav aria-label="Comparisons">
                {comparisons.map(({ slug, name }) => (
                    <a key={slug} href={`/${slug}`}>{name.replace(' Classic', '')} alternative</a>
                ))}
            </nav>
            <span>© {new Date().getFullYear()} Outpost</span>
            <a href={repositoryUrl}>GitHub</a>
            <a href="/terms">Terms</a>
            <a href="/privacy">Privacy</a>
        </footer>
    );
}
