import { SERVICE_ICON_PATHS, SITE_ICON_PATHS, type SiteIconName } from './service-icons';

export { SERVICE_ICON_PATHS, SITE_ICON_PATHS, type SiteIconName };

function Svg({ d, className, strokeWidth = 1.6 }: { d: string; className?: string; strokeWidth?: number }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={d} />
    </svg>
  );
}

/** The line icon for one service line (falls back to a cube). */
export function ServiceIcon({ slug, className = 'h-6 w-6', strokeWidth }: { slug: string; className?: string; strokeWidth?: number }) {
  return <Svg d={SERVICE_ICON_PATHS[slug] ?? SITE_ICON_PATHS.cube} className={className} strokeWidth={strokeWidth} />;
}

export function SiteIcon({ name, className = 'h-5 w-5', strokeWidth }: { name: SiteIconName; className?: string; strokeWidth?: number }) {
  return <Svg d={SITE_ICON_PATHS[name]} className={className} strokeWidth={strokeWidth} />;
}
