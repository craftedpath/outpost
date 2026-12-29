import { forwardRef } from "react";

export const ComposerToolbarButton = forwardRef(function ComposerToolbarButton({
  className = "",
  variant = "ghost",
  active = false,
  type = "button",
  children,
  ...props
}, ref) {
  const classes = [
    "composer-toolbar-button",
    `composer-toolbar-button--${variant}`,
    active ? "is-active" : "",
    className,
  ].filter(Boolean).join(" ");

  return <button ref={ref} type={type} className={classes} {...props}>{children}</button>;
});
