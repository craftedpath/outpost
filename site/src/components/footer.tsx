export default function Footer() {
    return (
        <footer className="op-foot">
            <span>© {new Date().getFullYear()} Outpost</span>
            <a href="/terms">Terms</a>
            <a href="/privacy">Privacy</a>
        </footer>
    );
}
