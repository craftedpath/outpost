import { useEffect, useRef } from "react";
import { Button } from "./Button";
import { openExternal } from "./canvasClient";
import { MotionBackdrop } from "./Motion";
import { PRIVACY_URL, TERMS_URL } from "./onboarding";
import { PopupSurface } from "./PopupSurface";

/**
 * Asks someone who already finished setup to agree to the current terms. It
 * closes only through Agree, and Agree is not focused on open, so a stray
 * Enter at launch does not count as an answer.
 */
export function TermsNotice({ onAgree }) {
  const dialogRef = useRef(null);
  useEffect(() => {
    dialogRef.current?.focus();
    // App shortcuts wait for the answer. Tab, Enter and Space still work, since only propagation stops.
    const hold = (event) => event.stopImmediatePropagation();
    window.addEventListener("keydown", hold, true);
    return () => window.removeEventListener("keydown", hold, true);
  }, []);

  return (
    <MotionBackdrop className="modal-backdrop teammate-delete-backdrop" role="presentation">
      <PopupSurface ref={dialogRef} tabIndex={-1} variant="modal" as="section" className="teammate-delete-dialog section-delete-dialog terms-notice" role="alertdialog" aria-modal="true" aria-labelledby="terms-notice-title" aria-describedby="terms-notice-body">
        <div id="terms-notice-body">
          <h2 id="terms-notice-title">The terms of use have changed</h2>
          <p>They now cover cloud threads and the iPhone app, spell out the limits on our liability, and put disputes under Kentucky law and courts.</p>
          <p>
            By choosing Agree, you agree to the{" "}
            <button type="button" className="terms-notice__link" onClick={() => openExternal(TERMS_URL)}>Terms of use</button>.
            {" "}See also the{" "}
            <button type="button" className="terms-notice__link" onClick={() => openExternal(PRIVACY_URL)}>Privacy notice</button>.
          </p>
        </div>
        <div className="teammate-delete-dialog__actions">
          <Button variant="primary" onClick={onAgree}>Agree</Button>
        </div>
      </PopupSurface>
    </MotionBackdrop>
  );
}
