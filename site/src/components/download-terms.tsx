import { downloadUrl } from '@/lib/download';

/** Goes beside every large download button. Renders nothing when there is no download. */
export default function DownloadTerms() {
    if (!downloadUrl) return null;
    return (
        <span className="op-agree">
            By downloading, you agree to the <a href="/terms">terms</a>.
        </span>
    );
}
