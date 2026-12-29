import { DomeMark } from '../../../desktop/src/DomeMark.jsx';

/** The logo and name. The logo is the desktop app's own drawing and pulse. */
export default function Brand() {
    return (
        <a className="op-brand" href="/" aria-label="Outpost home">
            <DomeMark small working />
            Outpost
        </a>
    );
}
