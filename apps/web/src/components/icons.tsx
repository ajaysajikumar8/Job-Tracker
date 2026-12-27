import type { SVGProps } from "react";

function Icon({ children, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {children}
    </svg>
  );
}

type IconProps = SVGProps<SVGSVGElement>;

export const DashboardIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="3" y="3" width="6" height="7" rx="1" />
    <rect x="11" y="3" width="6" height="4" rx="1" />
    <rect x="11" y="9" width="6" height="8" rx="1" />
    <rect x="3" y="12" width="6" height="5" rx="1" />
  </Icon>
);

export const GovernmentIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M3 8l7-5 7 5M5 8v8M8.5 8v8M11.5 8v8M15 8v8M2 17h16" />
  </Icon>
);

export const PrivateIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="2.5" y="6" width="15" height="10.5" rx="1.5" />
    <path d="M7 6V4h6v2M2.5 11h15" />
  </Icon>
);

export const BacklogIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M3 11l2-7h10l2 7v5H3zM3 11h4l1 2h4l1-2h4" />
  </Icon>
);

export const LearningIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M3 4h5a2 2 0 0 1 2 2v10a2 2 0 0 0-2-2H3zM17 4h-5a2 2 0 0 0-2 2v10a2 2 0 0 1 2-2h5z" />
  </Icon>
);

export const SettingsIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M3 6h8M15 6h2M3 14h2M9 14h8" />
    <circle cx="13" cy="6" r="2" />
    <circle cx="7" cy="14" r="2" />
  </Icon>
);

export const CloseIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M5 5l10 10M15 5L5 15" />
  </Icon>
);

export const CheckIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 10.5l4 4 8-9" />
  </Icon>
);

export const ChevronIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M5 8l5 5 5-5" />
  </Icon>
);

export const SpinnerIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M10 3a7 7 0 1 0 7 7" className="origin-center motion-safe:animate-spin" />
  </Icon>
);

export const ProfileIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="10" cy="7" r="3" />
    <path d="M4 17c0-3.3 2.7-5 6-5s6 1.7 6 5" />
  </Icon>
);

export const AboutIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="10" cy="10" r="7" />
    <path d="M10 9v4.5M10 6.5v.01" />
  </Icon>
);

export const MoreIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="4.5" cy="10" r="1.25" fill="currentColor" stroke="none" />
    <circle cx="10" cy="10" r="1.25" fill="currentColor" stroke="none" />
    <circle cx="15.5" cy="10" r="1.25" fill="currentColor" stroke="none" />
  </Icon>
);
