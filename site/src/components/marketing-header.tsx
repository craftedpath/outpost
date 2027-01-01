import Brand from '@/components/brand';
import HeaderActions from '@/components/header-actions';

/** The header on public pages other than the homepage. */
export default function MarketingHeader() {
    return (
        <header className="op-header is-plain">
            <Brand />
            <HeaderActions />
        </header>
    );
}
