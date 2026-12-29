import Footer from '@/components/footer';
import MarketingHeader from '@/components/marketing-header';

/** The page for addresses the site does not have. */
export default function NotFound() {
    return (
        <div className="outpost-home op-lost">
            <div className="op-stars" aria-hidden="true" />
            <MarketingHeader />
            <main>
                <h1>Nobody’s out here.</h1>
                <p>There is no page at this address.</p>
                <a href="/" className="op-button is-large">Back to base</a>
            </main>
            <Footer />
        </div>
    );
}
