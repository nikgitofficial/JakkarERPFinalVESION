import clsx from "clsx";

/** Jakkar ERP mark: a check inside a framed box, in the brand red. Drawn as a vector so it stays sharp at any size. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 1003 1095" preserveAspectRatio="xMinYMid meet" style={{ aspectRatio: "1003 / 1095" }}
      className={clsx("h-9 shrink-0", className)} role="img" aria-label="Jakkar ERP logo">
      <rect width="1003" height="1095" fill="#FFFFFF" />
      <path fill="#FA0000" fillRule="evenodd" d="M137 133 L137 964 L866 964 L866 404 L497 919 L359 639 L252 407 L253 404 L472 493 L723 133Z M0 0 L0 1093 L1002 1093 L1002 0Z M91 88 L807 89 L760 161 L486 551 L371 501 L477 632 L490 618 L854 88 L913 90 L913 176 L502 752 L422 665 L505 824 L912 251 L912 1008 L89 1007Z" />
    </svg>
  );
}

export function Logo({ subtitle, className }: { subtitle?: string; className?: string }) {
  return (
    <div className={clsx("flex items-center gap-3", className)}>
      <LogoMark />
      <div className="leading-tight">
        <div className="font-serif text-2xl font-bold tracking-wide">Jakkar ERP</div>
        {subtitle && <div className="text-xs text-white/70">{subtitle}</div>}
      </div>
    </div>
  );
}
