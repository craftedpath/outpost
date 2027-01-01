import { Github } from 'lucide-react';
import DownloadButton from '@/components/download-button';
import { repositoryUrl } from '@/lib/site';

/** The right side of every header: the source on GitHub, then the download. */
export default function HeaderActions() {
    return (
        <div className="op-header-actions">
            <a className="op-source" href={repositoryUrl} aria-label="Outpost on GitHub">
                <Github aria-hidden="true" size={18} />
                <span>GitHub</span>
            </a>
            <DownloadButton />
        </div>
    );
}
