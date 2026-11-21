/** Public-site settings, from build-time environment variables (never secrets). */

/** This site's own address, for canonical links and the sitemap. */
export const SITE_URL = (import.meta.env.PUBLIC_SITE_URL || 'https://cadletemfg.com').replace(/\/+$/, '');

/** CADLETE Designs, the design and engineering site. Linked to, never loaded from. */
export const DESIGN_URL = (import.meta.env.PUBLIC_WEBSITE_URL || 'https://cadletedesigns.com').replace(/\/+$/, '');

export const CONTACT = {
  email: 'info@cadletedesigns.com',
};

export interface NavLink {
  href: string;
  label: string;
  external?: boolean;
}

export const TOOL_LINKS = [
  {
    href: '/tools/cad-viewer/',
    label: 'CAD viewer',
    icon: 'cube',
    text: 'Open STEP, IGES, STL, OBJ and 3MF in your browser. Measure, section by part, check size and volume.',
  },
  {
    href: '/tools/gerber-viewer/',
    label: 'Gerber viewer',
    icon: 'layers',
    text: 'See your board top and bottom from a Gerber ZIP, with layers and size, before you order.',
  },
];
