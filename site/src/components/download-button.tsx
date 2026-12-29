import { Download } from 'lucide-react';
import { downloadUrl } from '@/lib/download';

/** The Mac download link. Renders nothing when the build has no download address. */
export default function DownloadButton({ large = false }: { large?: boolean }) {
    if (!downloadUrl) return null;
    return (
        <a href={downloadUrl} className={`op-button ${large ? 'is-large' : ''}`}>
            <Download aria-hidden="true" size={large ? 17 : 14} strokeWidth={2.4} />
            {large ? 'Download for Mac' : 'Download'}
        </a>
    );
}
