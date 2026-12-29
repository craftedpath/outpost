import { forwardRef } from "react";

export const Button = forwardRef(function Button({
  as,
  variant = "secondary",
  size = "md",
  className = "",
  type,
  children,
  ...props
}, ref) {
  const Component = as || "button";
  const classes = [
    "ow-button",
    `ow-button--${variant}`,
    variant === "text" ? "" : `ow-button--${size}`,
    className,
  ].filter(Boolean).join(" ");

  return (
    <Component
      ref={ref}
      className={classes}
      {...(Component === "button" ? { type: type || "button" } : {})}
      {...props}
    >
      {children}
    </Component>
  );
});
