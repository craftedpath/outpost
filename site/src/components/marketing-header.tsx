import Brand from '@/components/brand';
import DownloadButton from '@/components/download-button';

/** The header on public pages other than the homepage. */
export default function MarketingHeader() {
    return (
        <header className="op-header is-plain">
            <Brand />
            <DownloadButton />
        </header>
    );
}
